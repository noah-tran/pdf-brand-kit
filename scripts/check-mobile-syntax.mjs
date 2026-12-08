// Syntax guard for older iOS (task 12.9, TRD §6.4): fails when the built bundle contains a regex lookbehind,
// `(?<=` or `(?<!`. Safari before 16.4 (iOS before 16.4) cannot parse one, and a syntax error stops the whole
// plugin from loading. Neither `src/` nor the dependencies use one today; this keeps it that way.
// Run after the production build: `npm run check:mobile-syntax` (or with a file path as the only argument).
import { readFileSync } from 'node:fs';

const DEFAULT_BUNDLE = 'main.js';
const FORBIDDEN = ['(?<=', '(?<!'];

const bundle = process.argv[2] ?? DEFAULT_BUNDLE;

let source;
try {
  source = readFileSync(bundle, 'utf8');
} catch {
  console.error(`check:mobile-syntax: ${bundle} not found. Run the build first.`);
  process.exit(1);
}

const hits = [];
for (const token of FORBIDDEN) {
  let at = source.indexOf(token);
  while (at !== -1) {
    const line = source.slice(0, at).split('\n').length;
    const from = Math.max(0, at - 20);
    const context = source.slice(from, at + 30).replace(/\s+/g, ' ');
    hits.push(`  ${token} at line ${line}: ...${context}...`);
    at = source.indexOf(token, at + token.length);
  }
}

if (hits.length > 0) {
  console.error(
    `check:mobile-syntax: ${bundle} contains regex lookbehind, a syntax error on iOS before 16.4:\n${hits.slice(0, 10).join('\n')}` +
      (hits.length > 10 ? `\n  ...and ${hits.length - 10} more` : ''),
  );
  process.exit(1);
}
console.log(`check:mobile-syntax: ok (${bundle} has none of ${FORBIDDEN.join(', ')})`);
