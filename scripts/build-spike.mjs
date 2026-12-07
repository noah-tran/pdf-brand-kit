// Builds the throwaway mobile spike: dist-spike/{main.js,manifest.json,styles.css}.
// The spike keeps its own plugin id (pdf-brand-kit-spike), so it never collides with the real plugin.
import esbuild from 'esbuild';
import { builtinModules as builtins } from 'node:module';
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';

// The release license comment, taken from esbuild.config.mjs so it cannot drift.
const license = /js: '(\/\*[^']*\*\/)'/.exec(readFileSync('esbuild.config.mjs', 'utf8'))?.[1];
if (!license) throw new Error('build-spike: the license banner was not found in esbuild.config.mjs');

rmSync('dist-spike', { recursive: true, force: true });
mkdirSync('dist-spike', { recursive: true });

await esbuild.build({
  entryPoints: ['spike/main.ts'],
  bundle: true,
  external: ['obsidian', 'electron', '@codemirror/*', '@lezer/*', ...builtins],
  format: 'cjs',
  target: 'es2020',
  logLevel: 'info',
  sourcemap: false,
  treeShaking: true,
  minify: true, // the same as the real release build, so the bundle size and parse cost are realistic
  outfile: 'dist-spike/main.js',
  // The release license comment, then "use strict" (a directive must come before any other statement, so the bundle
  // stays strict mode), then the timing statement: the spike measures how long the module takes to evaluate.
  banner: { js: `${license}\n"use strict";globalThis.__pdbkSpikeT0=performance.now();` },
});

copyFileSync('spike/manifest.json', 'dist-spike/manifest.json');
copyFileSync('styles.css', 'dist-spike/styles.css');
const kb = (f) => `${(statSync(`dist-spike/${f}`).size / 1024).toFixed(0)} KB`;
console.log(`build:spike: dist-spike/main.js ${kb('main.js')}, manifest.json, styles.css ${kb('styles.css')}`);
