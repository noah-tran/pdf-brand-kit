// Flat config for the Obsidian community plugin review rules.
// Run from the repository root with `npm run lint` (see scripts/lint.mjs).
import { defineConfig, globalIgnores } from 'eslint/config';
import obsidianmd from 'eslint-plugin-obsidianmd';

export default defineConfig([
  // Build output, Node build scripts, the lint tooling itself and reference spikes are not plugin code.
  globalIgnores([
    'node_modules',
    'tools',
    'spikes',
    'scripts',
    'main.js',
    'esbuild.config.mjs',
    'vitest.config.ts',
  ]),
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ['eslint.config.*'],
        },
      },
    },
  },
]);
