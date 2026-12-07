// Release corpus generator (ADR-0009, enforcement tests 2 and 3). Run at release time, once per release:
//
//   npm run gen:compat -- <rev> [--version <x.y.z>] [--out <dir>]      (the options may come before or after <rev>)
//
// <rev> is a release tag or any git revision (for example the commit that is about to be tagged). --version names the
// release: the output folder and `writtenBy`; it is required when <rev> is not itself an x.y.z tag.
// It reads src/core of <rev> from git (no network, no checkout), bundles it with esbuild and writes
// <out>/<version>/ (default: test/fixtures/compat/<version>/) with what THAT release's own code writes for neutral sample data.
// Everything is built in a temporary folder; the target folder is replaced only after every step succeeded.
//   kit.json               serializeKit of a sample kit with every key away from its default
//   kit-handwritten.json   a hand-written frontmatter without a schema key (text, lists, upper case)
//   package.brandkit.json  packKit of the kit with an asset, a block and the body, files sorted by path as an export lists them
//   note.json              note properties with `brand` and `brand-*` overrides
//   expected.json          what the current code must read from them
//   golden.json            text and image positions of fixture PDFs stamped by the release's own stampPdf
//   assets/, blocks/       the files of the package
// Everything is deterministic (fixed dates, fixed sample data). Commit the folder; it is never edited afterwards.
// A schema key without a sample value below makes the script stop: add the sample values for the new schema first.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildSync } from 'esbuild';
import { extractTagSource, repoRoot } from './lib/tag-source.mjs';

const require = createRequire(import.meta.url);

// ------------------------------------------------------------------ sample data

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const BLOCK = '# Sample block\n\nA reusable text snippet for Client A.\n';
const BODY = '# Sample Kit\n\nBrand notes for people.\n';

/** Sample values per schema number: every key set away from its default. A schema includes the ones below it. */
const SAMPLE = {
  1: {
    name: 'Sample Kit',
    logo: 'assets/logo.png',
    'logo-position': 'footer-right',
    'logo-height-mm': 12,
    'color-primary': '#0A5C36',
    'color-secondary': '#444444',
    font: 'times',
    'header-left': 'Sample Kit',
    'header-center': '{date}',
    'header-right': '{file}',
    'header-size': 11,
    'header-rule': false,
    'footer-left': '{title}',
    'footer-center': 'Draft for review',
    'footer-right': 'p. {page}/{pages}',
    'footer-size': 7,
    'page-numbers': false,
    'date-format': 'DD.MM.YYYY',
    watermark: true,
    'watermark-text': 'SAMPLE',
    'watermark-opacity': 0.25,
    'watermark-angle': -30,
    'watermark-size': 60,
    'watermark-color': '#CC0000',
    'band-top-mm': 6,
    'band-bottom-mm': 7,
    'band-left-mm': 20,
    'band-right-mm': 22,
    'first-page-header': false,
    'first-page-footer': false,
    'first-page-number': false,
  },
  2: {
    'shrink-content': true,
    'shrink-top-mm': 15,
    'shrink-bottom-mm': 12,
    'watermark-image': 'assets/watermark.png',
    'watermark-image-width-pct': 40,
    'first-page-watermark': false,
    'mirror-even-pages': true,
    letterhead: 'assets/letterhead.pdf',
    'letterhead-first': 'assets/letterhead-first.pdf',
    'first-page-letterhead': false,
    'letterhead-fit': 'stretch',
    'letterhead-layer': 'over',
    cover: true,
    'cover-title': 'Report: {title}',
    'cover-subtitle': 'Prepared for Client A',
    'cover-date': 'Issued {date}',
  },
};

/** Hand-written frontmatter (no schema key) and what it must read as; later schemas add keys. */
const HANDWRITTEN = {
  1: {
    fm: { name: 'Hand Kit', 'color-primary': '#abc', font: 'Times', 'header-size': '10', 'page-numbers': 'false', 'header-left': ['Sample', 'Kit'], 'x-note': 'kept' },
    kit: { name: 'Hand Kit', 'color-primary': '#abc', font: 'times', 'header-size': 10, 'page-numbers': false, 'header-left': 'Sample, Kit' },
  },
  2: {
    fm: { cover: 'true', 'letterhead-fit': 'Stretch', 'watermark-image-width-pct': '75' },
    kit: { cover: true, 'letterhead-fit': 'stretch', 'watermark-image-width-pct': 75 },
  },
};

/** Note properties; `applied` and `values` are what the overrides of that schema's release do to the kit. */
const NOTE = {
  1: {
    properties: {
      title: 'Sample note',
      brand: 'Sample Kit',
      'brand-header-left': 'Client A',
      'brand-footer-right': '',
      'brand-watermark': 'true',
      'brand-page-numbers': true,
      'brand-first-page-header': 'true',
      'brand-header-size': 14,
      'brand-foo': 'x',
    },
    applied: ['header-left', 'footer-right', 'watermark', 'page-numbers', 'first-page-header'],
    values: { 'header-left': 'Client A', 'footer-right': '', watermark: true, 'page-numbers': true, 'first-page-header': true },
  },
  2: {
    properties: { 'brand-cover': true, 'brand-cover-title': ['Annual', 'Report'], 'brand-shrink-content': 'false' },
    applied: ['cover', 'cover-title', 'shrink-content'],
    values: { cover: true, 'cover-title': 'Annual, Report', 'shrink-content': false },
  },
};
const NOTE_IGNORED = ['brand-header-size', 'brand-foo'];

// ------------------------------------------------------------------ helpers

const upTo = (table, schema) =>
  Object.entries(table)
    .filter(([n]) => Number(n) <= schema)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([, v]) => v);
const json = (v) => `${JSON.stringify(v, null, 2)}\n`;

async function letterheadPdf(text) {
  const { PDFDocument, StandardFonts } = require('@cantoo/pdf-lib');
  const doc = await PDFDocument.create({ updateMetadata: false });
  const page = doc.addPage([595.28, 841.89]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText(text, { x: 72, y: 400, size: 18, font });
  doc.setCreationDate(new Date('2026-01-01T00:00:00Z'));
  doc.setModificationDate(new Date('2026-01-01T00:00:00Z'));
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

// ------------------------------------------------------------------ main

const USAGE = [
  'usage: npm run gen:compat -- <rev> [--version <x.y.z>] [--out <dir>]',
  '  <rev>        a release tag or any git revision (the source of src/core)',
  '  --version    the release the corpus belongs to (folder name and writtenBy); required unless <rev> is an x.y.z tag',
  '  --out <dir>  the folder that holds the <version> folders (default: test/fixtures/compat)',
  'for example: npm run gen:compat -- 0.2.1   or   npm run gen:compat -- HEAD --version 0.2.1',
].join('\n');
const isVersion = (s) => /^\d+\.\d+\.\d+$/.test(s);
const fail = (message) => {
  console.error(`gen:compat: ${message}\n${USAGE}`);
  process.exit(1);
};

/** renameSync, retried a few times on Windows, where an antivirus scanner or the indexer can briefly hold a folder. */
function renameWithRetry(from, to) {
  for (let attempt = 1; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (e) {
      const busy = process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(e.code);
      if (!busy || attempt >= 5) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * attempt);
    }
  }
}

/** Order-independent: options and the one positional <rev> may come in any order. */
function parseArgs(argv) {
  const parsed = { rev: undefined, version: undefined, out: undefined };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--version' || a === '--out') {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) fail(`${a} needs a value.`);
      parsed[a.slice(2)] = value;
    } else if (a.startsWith('--')) {
      fail(`unknown option ${a}.`);
    } else if (parsed.rev === undefined) {
      parsed.rev = a;
    } else {
      fail(`more than one revision given (${parsed.rev}, ${a}).`);
    }
  }
  return parsed;
}

const parsed = parseArgs(process.argv.slice(2));
if (!parsed.rev) fail('a revision is required.');
const rev = parsed.rev;
if (parsed.version !== undefined && !isVersion(parsed.version)) fail(`--version must look like x.y.z, got "${parsed.version}".`);
if (parsed.version !== undefined && isVersion(rev) && parsed.version !== rev) fail(`--version ${parsed.version} differs from the tag ${rev}; drop --version or give another revision.`);
if (parsed.version === undefined && !isVersion(rev)) fail(`"${rev}" is not an x.y.z tag, so --version <x.y.z> is required.`);
const tag = parsed.version ?? rev; // the release the corpus belongs to: folder name and writtenBy
const finalBase = resolve(parsed.out ?? join(repoRoot, 'test', 'fixtures', 'compat'));

const scratch = mkdtempSync(join(tmpdir(), 'brand-kit-corpus-'));
const outBase = join(scratch, 'out'); // everything is built here; finalBase/<tag> is replaced at the very end
const genDir = join(repoRoot, 'node_modules', '.compat-gen'); // inside the repo so the bundle finds @cantoo/pdf-lib
try {
  const src = join(scratch, 'src');
  extractTagSource(rev, src);

  // The release's own schema and package code.
  const schemaBundle = join(scratch, 'schema.cjs');
  buildSync({
    stdin: { contents: "export * from './kit-schema'; export * from './kit-package';", resolveDir: join(src, 'src', 'core'), loader: 'ts' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: schemaBundle,
    logLevel: 'error',
  });
  const core = require(schemaBundle);
  const schema = core.DEFAULT_KIT['brand-kit-schema'];

  const sample = Object.assign({}, ...upTo(SAMPLE, schema));
  const missing = Object.keys(core.DEFAULT_KIT).filter((k) => k !== 'brand-kit-schema' && !(k in sample));
  const stale = Object.keys(sample).filter((k) => !(k in core.DEFAULT_KIT));
  if (missing.length > 0 || stale.length > 0) {
    throw new Error(`SAMPLE does not match the keys of ${rev} (schema ${schema}); missing: ${missing.join(', ') || '-'}; unknown: ${stale.join(', ') || '-'}`);
  }
  for (const [k, v] of Object.entries(sample)) {
    if (JSON.stringify(v) === JSON.stringify(core.DEFAULT_KIT[k])) throw new Error(`sample value of ${k} equals its default; pick another`);
  }

  // What the release's create + save + export write: serializeKit(kit, { tags }).
  const fm = core.serializeKit({ ...core.DEFAULT_KIT, ...sample }, { tags: ['brand-kit'] });

  const dir = join(outBase, tag);
  const put = (rel, data) => {
    const path = join(dir, rel);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, data);
  };

  // The files of the package. An export lists them sorted by path (VaultKitStore.listFiles).
  const png = Buffer.from(PNG_B64, 'base64');
  const binary = { 'assets/logo.png': png };
  if (schema >= 2) {
    binary['assets/watermark.png'] = png;
    binary['assets/letterhead.pdf'] = await letterheadPdf('Sample letterhead');
    binary['assets/letterhead-first.pdf'] = await letterheadPdf('Sample first-page letterhead');
  }
  const entries = [
    ...Object.entries(binary).map(([path, data]) => ({ path, base64: data.toString('base64') })),
    { path: 'blocks/intro.md', text: BLOCK },
  ].sort((a, b) => a.path.localeCompare(b.path));
  for (const [path, data] of Object.entries(binary)) put(path, data);
  put('blocks/intro.md', BLOCK);

  const hand = upTo(HANDWRITTEN, schema);
  const notes = upTo(NOTE, schema);
  put('kit.json', json(fm));
  put('kit-handwritten.json', json(Object.assign({}, ...hand.map((h) => h.fm))));
  put('package.brandkit.json', core.packKit(fm, BODY, entries));
  put('note.json', json(Object.assign({}, ...notes.map((n) => n.properties))));
  put(
    'expected.json',
    json({
      writtenBy: tag,
      kitSchema: schema,
      // Every key away from its default; the current code must read exactly these values (the schema key becomes the current one).
      kit: sample,
      extra: { tags: ['brand-kit'] },
      body: BODY,
      files: entries.map((e) => e.path),
      handwritten: { kit: Object.assign({}, ...hand.map((h) => h.kit)), extra: { 'x-note': 'kept' } },
      note: {
        applied: notes.flatMap((n) => n.applied),
        ignored: NOTE_IGNORED,
        values: Object.assign({}, ...notes.map((n) => n.values)),
      },
    }),
  );

  // Golden output from the release's own stamping code: bundle the whole core, then run the golden step in vitest
  // (it needs the TypeScript test helpers and pdf.js).
  mkdirSync(genDir, { recursive: true });
  const coreBundle = join(genDir, `core-${tag}-${process.pid}.mjs`);
  try {
    buildSync({
      entryPoints: [join(src, 'src', 'core', 'index.ts')],
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
      outfile: coreBundle,
      logLevel: 'error',
    });
    const run = spawnSync(process.execPath, [join(repoRoot, 'node_modules', 'vitest', 'vitest.mjs'), 'run', 'test/gen-compat-golden.test.ts'], {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 1 << 26,
      env: { ...process.env, GEN_COMPAT_TAG: tag, GEN_COMPAT_CORE: coreBundle, GEN_COMPAT_OUT: outBase },
    });
    if (run.error || run.status !== 0) {
      // Show everything vitest said: the reason is usually in stdout (the failed assertion), not in stderr.
      if (run.stdout) process.stderr.write(run.stdout);
      if (run.stderr) process.stderr.write(run.stderr);
      throw new Error(`the golden step failed (${run.error ? run.error.message : `vitest exit code ${run.status}`}); ${join(finalBase, tag)} was not changed`);
    }
  } finally {
    rmSync(coreBundle, { force: true });
  }

  // The golden step exits 0 when vitest skips it, so check that it wrote its file.
  if (!existsSync(join(dir, 'golden.json'))) throw new Error(`the golden step wrote no golden.json; ${join(finalBase, tag)} was not changed`);

  // Every step succeeded: put the folder in place. The old folder is never deleted before the new one is in place:
  // copy next to the target, move the old one aside, rename the new one in, and only then delete the old one. If the
  // rename fails the old folder is moved back; if that fails too, the old folder stays at `backup`, named in the error.
  const target = join(finalBase, tag);
  const staged = join(finalBase, `.${tag}.new-${process.pid}`);
  const backup = join(finalBase, `.${tag}.old-${process.pid}`);
  mkdirSync(finalBase, { recursive: true });
  try {
    cpSync(dir, staged, { recursive: true });
    const hadTarget = existsSync(target);
    if (hadTarget) renameWithRetry(target, backup);
    try {
      renameWithRetry(staged, target);
    } catch (e) {
      if (hadTarget && !existsSync(target)) {
        try {
          renameWithRetry(backup, target);
        } catch {
          throw new Error(`could not put the new ${tag} folder in place (${e.message}), and could not restore the old one; it is kept at ${backup}`);
        }
      }
      throw e;
    }
    rmSync(backup, { recursive: true, force: true, maxRetries: 5 });
  } finally {
    rmSync(staged, { recursive: true, force: true });
  }
  console.log(`gen:compat: wrote ${target} (schema ${schema}, ${entries.length} package files, source ${rev})`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
  try {
    rmdirSync(genDir);
  } catch {
    // not empty or already gone: another run may be using it
  }
}
