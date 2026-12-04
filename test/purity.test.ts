// src/core and src/importers must stay pure: no 'obsidian', Node built-ins or
// Electron, so the code runs in a browser or mobile WebView.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const FORBIDDEN = new Set(['obsidian', 'electron', ...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

function listTs(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listTs(p));
    else if (/\.(ts|tsx|mts|js|mjs)$/.test(name)) out.push(p);
  }
  return out;
}

/** Module specifiers from import/export-from/require/dynamic import. */
export function importsOf(rawSource: string): string[] {
  const source = rawSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  const specs: string[] = [];
  const patterns = [
    /\bimport\s+(?:type\s+)?[^'"()]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bexport\s+(?:type\s+)?[^'"()]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of patterns) for (const m of source.matchAll(re)) specs.push(m[1] as string);
  return specs;
}

export function violations(source: string): string[] {
  return importsOf(source).filter((spec) => {
    const base = spec.startsWith('node:') ? spec : spec.split('/')[0] as string;
    return FORBIDDEN.has(spec) || FORBIDDEN.has(base) || spec.startsWith('node:');
  });
}

describe('purity of src/core and src/importers', () => {
  const files = [...listTs(join(root, 'src', 'core')), ...listTs(join(root, 'src', 'importers'))];

  it('finds the source files', () => {
    expect(files.length).toBeGreaterThan(8);
  });

  it.each(files.map((f) => [f.slice(root.length + 1).replace(/\\/g, '/'), f]))('%s has no forbidden imports', (_name, file) => {
    expect(violations(readFileSync(file as string, 'utf8'))).toEqual([]);
  });

  it('does not use Buffer or process in core code', () => {
    for (const f of files) {
      const code = readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
      expect(code, f).not.toMatch(/\bBuffer\b/);
      expect(code, f).not.toMatch(/\bprocess\./);
    }
  });

  it('the checker itself catches violations', () => {
    expect(violations(`import { App } from 'obsidian';`)).toEqual(['obsidian']);
    expect(violations(`import fs from 'node:fs';`)).toEqual(['node:fs']);
    expect(violations(`import { join } from 'path';`)).toEqual(['path']);
    expect(violations(`import { readFile } from 'fs/promises';`)).toEqual(['fs/promises']);
    expect(violations(`const x = require('electron');`)).toEqual(['electron']);
    expect(violations(`export * from 'obsidian';`)).toEqual(['obsidian']);
    expect(violations(`const m = await import('node:crypto');`)).toEqual(['node:crypto']);
    expect(violations(`import { PDFDocument } from '@cantoo/pdf-lib';\nimport { x } from './local';`)).toEqual([]);
  });
});
