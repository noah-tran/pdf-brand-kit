// Runs ESLint with eslint-plugin-obsidianmd from the isolated tools/lint package.
//
// Why isolated: typescript-eslint needs the JavaScript TypeScript compiler API (5.x or 6.x), which
// the native TypeScript 7 compiler used by the build does not provide. tools/lint has its own
// package.json and lockfile pinning TypeScript 5, so the build keeps TypeScript 7 untouched.
// Install once with `npm ci --prefix tools/lint`. Extra arguments are passed through to ESLint.
// Warnings fail the run (`--max-warnings 0`).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const eslintBin = join(root, 'tools', 'lint', 'node_modules', 'eslint', 'bin', 'eslint.js');

if (!existsSync(eslintBin)) {
  console.error('ESLint is not installed. Run: npm ci --prefix tools/lint');
  process.exit(2);
}

const args = [
  eslintBin,
  '--config',
  join(root, 'tools', 'lint', 'eslint.config.mjs'),
  '--max-warnings',
  '0',
  ...process.argv.slice(2),
];
if (process.argv.slice(2).every((a) => a.startsWith('-'))) args.push('.');

const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
process.exit(result.status ?? 1);
