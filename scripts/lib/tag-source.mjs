// Reads the source of a release tag (or any git revision) straight from git, without a shell and without tar, so it
// behaves the same under PowerShell, Git Bash and CI. Used by scripts/check-skew.mjs and scripts/gen-compat-corpus.mjs.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Writes the files of `tag` (any git revision) under `paths` (default `src/core`) into `dir`, keeping their repository
 * paths. File names come NUL-separated from `git ls-tree -z` (no quoting of odd names), and each file is read with
 * `git cat-file blob`, which returns the stored bytes (no text conversion filter).
 */
export function extractTagSource(tag, dir, paths = ['src/core']) {
  const names = execFileSync('git', ['ls-tree', '-r', '-z', '--name-only', tag, '--', ...paths], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  })
    .split('\0')
    .filter((n) => n !== '');
  if (names.length === 0) throw new Error(`tag ${tag} has no files under ${paths.join(', ')}`);
  for (const name of names) {
    const bytes = execFileSync('git', ['cat-file', 'blob', `${tag}:${name}`], { cwd: repoRoot, maxBuffer: 1 << 28 });
    const target = join(dir, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
}
