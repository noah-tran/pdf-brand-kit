import { configDefaults, defineConfig } from 'vitest/config';

// Two projects in one `vitest run`, so `npm test` and `npm test -- <filter>` stay a single command.
// The performance tests (task 8.17, TRD §5.7, D21) time wall-clock work, so they run alone: the
// `perf` project has a later `groupOrder`, which makes vitest start it only after every `unit` test
// has finished, and its files run one after another. Otherwise the perf file competes with the other
// test files for CPU, which slows them down and makes the timings noisy.
export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['test/**/*.test.ts'],
          exclude: [...configDefaults.exclude, 'test/perf.test.ts'],
          environment: 'node',
          sequence: { groupOrder: 1 },
        },
      },
      {
        extends: true,
        test: {
          name: 'perf',
          include: ['test/perf.test.ts'],
          environment: 'node',
          fileParallelism: false,
          sequence: { groupOrder: 2 },
        },
      },
    ],
  },
});
