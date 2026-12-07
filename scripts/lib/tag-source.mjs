// Reads the source of a release tag straight from git, without a shell and without tar, so it behaves the same under
// PowerShell, Git Bash and CI. Used by scripts/check-skew.mjs and scripts/gen-compat-corpus.mjs.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Writes the files of `tag` under `paths` (default `src/core`) into `dir`, keeping their repository paths. */
export function extractTagSource(tag, dir, paths = ['src/core']) {
  const names = execFileSync('git', ['ls-tree', '-r', '--name-only', tag, '--', ...paths], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
    .split(/\r?\n/)
    .filter((n) => n !== '');
  if (names.length === 0) throw new Error(`tag ${tag} has no files under ${paths.join(', ')}`);
  for (const name of names) {
    const bytes = execFileSync('git', ['show', `${tag}:${name}`], { cwd: repoRoot, maxBuffer: 1 << 28 });
    const target = join(dir, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
}
