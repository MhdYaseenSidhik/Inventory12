// One import for both runners: `node --test` (npm test) and vitest (sandbox_run_tests, recorded run).
const underVitest = Boolean(process.env.VITEST);
const m = underVitest ? await import("vitest") : await import("node:test");
export const test = m.test;
