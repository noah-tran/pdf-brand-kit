// Startup timing. `t0` is set by the first statement of the bundle (see scripts/build-spike.mjs).
export const TIMING = {
  t0: (globalThis as unknown as { __pdbkSpikeT0?: number }).__pdbkSpikeT0,
  /** Set at the top of spike/main.ts: every import has been evaluated by then. */
  evalEnd: 0,
  onloadStart: 0,
  onloadEnd: 0,
};
