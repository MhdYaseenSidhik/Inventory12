// One import for both runners: `node --test` (npm test) and vitest (sandbox_run_tests, recorded run).
const underVitest = Boolean(process.env.VITEST);
const m = underVitest ? await import(/* @vite-ignore */ "vitest".toString()) : await import("node:test");
/** @type {typeof import("node:test").test} */
export const test = m.test;
export const before = underVitest ? m.beforeAll : m.before;
export const after = underVitest ? m.afterAll : m.after;
