import esbuild from 'esbuild';
import { builtinModules as builtins } from 'node:module';

const production = process.argv[2] === 'production';

const context = await esbuild.context({
  entryPoints: ['src/obsidian/main.ts'],
  bundle: true,
  external: ['obsidian', 'electron', '@codemirror/*', '@lezer/*', ...builtins],
  format: 'cjs',
  target: 'es2020',
  logLevel: 'info',
  sourcemap: production ? false : 'inline',
  treeShaking: true,
  minify: production,
  outfile: 'main.js',
  banner: {
    js: '/* PDF Brand Kit - Copyright (C) 2026 Noah Tran - GPL-3.0-or-later, see LICENSE: https://github.com/noah-tran/pdf-brand-kit/blob/main/LICENSE. Bundles @cantoo/pdf-lib (MIT; includes code from pdf.js, Copyright 2012 Mozilla Foundation, and XPDF, Copyright 1996-2003 Glyph & Cog, LLC, under the Apache License 2.0, http://www.apache.org/licenses/LICENSE-2.0), culori, fflate, node-html-better-parser and html-entities (MIT) and tslib (0BSD). Notices: https://github.com/noah-tran/pdf-brand-kit/blob/main/THIRD-PARTY-NOTICES.md */',
  },
});

if (production) {
  await context.rebuild();
  await context.dispose();
} else {
  await context.watch();
}
