// The syntax guard for older iOS (task 12.9, TRD §6.4): the script fails on a bundle with a regex lookbehind and
// passes on one without. The real bundle is checked by `npm run build`.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const dir = mkdtempSync(join(tmpdir(), 'brand-kit-syntax-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function run(content: string | null) {
  const file = join(dir, 'main.js');
  if (content !== null) writeFileSync(file, content);
  return spawnSync(process.execPath, ['scripts/check-mobile-syntax.mjs', content === null ? join(dir, 'missing.js') : file], {
    encoding: 'utf8',
  });
}

describe('check-mobile-syntax', () => {
  it('passes on a bundle with no lookbehind, including lookahead and named groups', () => {
    const result = run('const a = /(?=x)(?!y)(?<name>z)/; const b = "(?<";');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('check:mobile-syntax: ok');
  });

  it('fails on a positive lookbehind and names the line', () => {
    const result = run('const ok = 1;\nconst a = /(?<=a)b/;\n');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('(?<=');
    expect(result.stderr).toContain('line 2');
  });

  it('fails on a negative lookbehind', () => {
    const result = run('const a = new RegExp("(?<!a)b");');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('(?<!');
  });

  it('fails when the bundle is missing', () => {
    const result = run(null);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('not found');
  });
});
