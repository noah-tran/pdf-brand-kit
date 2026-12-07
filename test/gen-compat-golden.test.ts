// Not a test: the golden step of `npm run gen:compat -- <tag>` (scripts/gen-compat-corpus.mjs). The script bundles the
// release tag's own src/core, then runs this file with the three variables below set; without them it is skipped.
// It stamps the fixture PDFs with that release's stampPdf and writes <out>/<tag>/golden.json.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { it } from 'vitest';
import { collectGolden, type GoldenEngine } from './helpers/golden';

const tag = process.env.GEN_COMPAT_TAG;
const core = process.env.GEN_COMPAT_CORE;
const out = process.env.GEN_COMPAT_OUT;

it.skipIf(!tag || !core || !out)('records golden.json from the release code', async () => {
  if (!tag || !core || !out) return;
  // eslint-disable-next-line no-unsanitized/method -- a developer tool: the path is the bundle the generator script just built
  const engine = (await import(/* @vite-ignore */ pathToFileURL(core).href)) as GoldenEngine;
  const snapshot = await collectGolden(engine, tag, out);
  writeFileSync(join(out, tag, 'golden.json'), `${JSON.stringify(snapshot, null, 1)}\n`, 'utf8');
}, 120_000);
