// Skew check (ADR-0009, enforcement test 5). Run before tagging a release (RELEASE.md): `npm run check:skew`.
//
// Version skew is normal: a vault synced between devices holds kits that a newer plugin saved and an older plugin
// opens. For every earlier release tag, this runs that tag's own `parseKit` on the newest corpus kit
// (test/fixtures/compat/<newest version>/kit.json) and requires:
//   - a kit with a newer schema than the tag's opens read-only (the older plugin must not offer to save it);
//   - any other kit opens without a single FieldError.
// Usage: node scripts/check-skew.mjs [tag ...]   (default: every tag that looks like 1.2.3)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const compat = join(root, 'test', 'fixtures', 'compat');

const byVersion = (a, b) => {
  const [a0, a1, a2] = a.split('.').map(Number);
  const [b0, b1, b2] = b.split('.').map(Number);
  return a0 - b0 || a1 - b1 || a2 - b2;
};
const isVersion = (s) => /^\d+\.\d+\.\d+$/.test(s);

const tags = (process.argv.length > 2
  ? process.argv.slice(2)
  : execFileSync('git', ['tag', '--list'], { cwd: root, encoding: 'utf8' }).split(/\r?\n/).filter(isVersion)
).sort(byVersion);

const corpus = readdirSync(compat, { withFileTypes: true })
  .filter((d) => d.isDirectory() && isVersion(d.name))
  .map((d) => d.name)
  .sort(byVersion);
const newest = corpus.at(-1);
if (!newest) {
  console.error('check:skew: no release folder in test/fixtures/compat/.');
  process.exit(1);
}
const kitPath = join(compat, newest, 'kit.json');
if (!existsSync(kitPath)) {
  console.error(`check:skew: ${kitPath} is missing.`);
  process.exit(1);
}
const frontmatter = JSON.parse(readFileSync(kitPath, 'utf8'));
const kitSchema = Number(frontmatter['brand-kit-schema']);

/** Loads `parseKit` and the schema number of a release tag, from the tag's own source. */
function loadTag(tag, scratch) {
  const dir = join(scratch, tag);
  execFileSync('tar', ['-x', '-C', dir], {
    input: execFileSync('git', ['archive', '--format=tar', tag, 'src/core'], { cwd: root, maxBuffer: 1 << 28 }),
  });
  const outfile = join(scratch, `${tag}.cjs`);
  buildSync({
    stdin: { contents: "export * from './kit-schema';", resolveDir: join(dir, 'src', 'core'), loader: 'ts' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile,
    logLevel: 'error',
  });
  const mod = require(outfile);
  return { parseKit: mod.parseKit, schema: mod.DEFAULT_KIT['brand-kit-schema'] };
}

const scratch = mkdtempSync(join(tmpdir(), 'brand-kit-skew-'));
let failed = 0;
try {
  console.log(`check:skew: the ${newest} corpus kit (schema ${kitSchema}) against ${tags.filter((t) => t !== newest).length} earlier release(s)`);
  for (const tag of tags) {
    if (tag === newest) continue; // a release is not "earlier" than its own corpus
    mkdirSync(join(scratch, tag), { recursive: true });
    let result;
    let schema;
    try {
      const loaded = loadTag(tag, scratch);
      schema = loaded.schema;
      result = loaded.parseKit(structuredClone(frontmatter));
    } catch (e) {
      failed++;
      console.log(`  FAIL ${tag}: could not load its parseKit (${e instanceof Error ? e.message : String(e)})`);
      continue;
    }
    const wantReadOnly = kitSchema > schema;
    const problems = [];
    if (result.readOnly !== wantReadOnly) {
      problems.push(wantReadOnly ? 'opened a newer kit for editing (it must be read-only)' : 'opened a kit of its own or an older schema read-only');
    }
    if (!wantReadOnly && result.errors.length > 0) {
      problems.push(`reported errors: ${result.errors.map((e) => `${e.key}: ${e.message}`).join('; ')}`);
    }
    if (problems.length > 0) {
      failed++;
      console.log(`  FAIL ${tag} (schema ${schema}): ${problems.join('; ')}`);
    } else {
      console.log(`  ok   ${tag} (schema ${schema}): ${wantReadOnly ? 'read-only, as it must be' : 'no errors'}`);
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
if (failed > 0) {
  console.error(`check:skew: ${failed} release(s) read the newest corpus kit wrongly.`);
  process.exit(1);
}
console.log('check:skew: ok');
