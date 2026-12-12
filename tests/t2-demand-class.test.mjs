// S-7 regression test: phase-out / declining / dead check at each cutoff. Simulated data only.
// Data: data/intermediate/t2/training_monthly.csv (monthly training set, 100 series x 48 months), the same data as the
// S-5 reproduction (docs/s5-root-cause.md). Before the fix classify() called these four series "smooth" at 2025-09,
// the cutoff of the Oct-Dec 2025 backtest, although the latest months were far below the trailing-12-month average.
import { test } from "./_runner.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { classify, parseCsv, DEMAND_THRESHOLDS } from "../scripts/build-t2-training.mjs";

const rows = parseCsv(readFileSync("data/intermediate/t2/training_monthly.csv", "utf8"));
const ser = (id) => rows.filter((r) => r.series_id === id).map((r) => ({ month: r.ds.slice(0, 7), qty: Number(r.net_consumption) }));
const cls = (id, cutoff) => classify(ser(id), cutoff, DEMAND_THRESHOLDS).demandClass;
const sum = (a) => a.reduce((s, v) => s + v, 0);
const TH = DEMAND_THRESHOLDS;
const mk = (vals, start = "2022-01") => {
  const [y0, m0] = start.split("-").map(Number);
  return vals.map((qty, i) => { const t = y0 * 12 + (m0 - 1) + i; return { month: `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`, qty }; });
};
const last = (s) => s.at(-1).month;

const PHASE_OUT = ["HZL1000305|HZL_DEMO_01", "HZL1000305|HZL_DEMO_02", "HZL1000258|HZL_DEMO_01", "HZL1000258|HZL_DEMO_02"];
for (const id of PHASE_OUT) {
  test(`S-7: ${id} is not smooth at 2025-09 (the poc3 cutoff) and is declining`, () => {
    const s = ser(id).filter((r) => r.month <= "2025-09");
    const t12avg = sum(s.slice(-12).map((r) => r.qty)) / 12;
    assert.ok(s.at(-1).qty <= 0.5 * t12avg, "fixture: the latest month is at most half of the trailing-12 average");
    assert.notEqual(cls(id, "2025-09"), "smooth");
    assert.equal(cls(id, "2025-09"), "declining");
  });
}

for (const id of ["HZL1000305|HZL_DEMO_01", "HZL1000305|HZL_DEMO_02"]) {
  test(`S-7: ${id} stays smooth while it is still healthy (2024-12, 2025-06)`, () => {
    assert.equal(cls(id, "2024-12"), "smooth");
    assert.equal(cls(id, "2025-06"), "smooth");
  });
}

for (const id of ["HZL1000155|HZL_DEMO_01", "HZL1000155|HZL_DEMO_02"]) {
  test(`S-7: normal smooth series ${id} stays smooth at every 2025 cutoff`, () => {
    for (const c of ["2024-12", "2025-03", "2025-06", "2025-09", "2025-12"]) assert.equal(cls(id, c), "smooth", c);
  });
}

test("S-7: the bulk of the series (healthy at every 2025 cutoff) stay smooth: the phase-out check does not sweep them up", () => {
  const ids = [...new Set(rows.map((r) => r.series_id))];
  let n = 0;
  for (const id of ids) {
    const cl = ["2024-12", "2025-03", "2025-06", "2025-09", "2025-12"].map((c) => cls(id, c));
    if (cl.every((c) => c === "smooth")) { n += 1; }
  }
  assert.ok(n >= 50, `expected the bulk of the 100 series to stay smooth, got ${n}`);
});

test("S-7: latest month at or below 30% of the trailing-12 average is declining (boundary)", () => {
  const base = Array(36).fill(100);
  assert.equal(classify(mk([...base, ...Array(11).fill(100), 25]), "2025-12", TH).demandClass, "declining"); // 25 <= 0.3 * ~94
  assert.equal(classify(mk([...base, ...Array(11).fill(100), 60]), "2025-12", TH).demandClass, "smooth"); // 60% is a normal dip
});

test("S-7: latest 2 and latest 3 months are checked as a mean against 30% of the trailing-12 average", () => {
  const base = Array(36).fill(100);
  const two = classify(mk([...base, ...Array(10).fill(100), 20, 30]), "2025-12", TH); // latest 30 is above 26, the 2-month mean 25 is below 0.3 x 87.5
  assert.equal(two.demandClass, "declining");
  const three = classify(mk([...base, ...Array(9).fill(100), 5, 15, 50]), "2025-12", TH); // 1- and 2-month means are above 0.3 x 81, the 3-month mean 23.3 is below 24.4
  assert.equal(three.demandClass, "declining");
});

test("S-7: three months at 0 after real consumption is dead; one or two zero months is declining, not dead", () => {
  const base = Array(36).fill(100);
  assert.equal(classify(mk([...base, ...Array(9).fill(100), 0, 0, 0]), "2025-12", TH).demandClass, "dead");
  assert.equal(classify(mk([...base, ...Array(11).fill(100), 0]), "2025-12", TH).demandClass, "declining");
  assert.equal(classify(mk([...base, ...Array(10).fill(100), 0, 0]), "2025-12", TH).demandClass, "declining");
  // the original 12-month rule still holds
  assert.equal(classify(mk([...base, ...Array(12).fill(0)]), "2025-12", TH).demandClass, "dead");
});

test("S-7: the check uses only months up to the cutoff (no Oct-Dec data leaks into the 2025-09 class)", () => {
  const id = "HZL1000305|HZL_DEMO_01";
  const full = ser(id);
  const trunc = full.filter((r) => r.month <= "2025-09");
  assert.equal(classify(full, "2025-09", TH).demandClass, classify(trunc, "2025-09", TH).demandClass);
});

test("S-7: new series are still new, even when the latest month is low", () => {
  const s = mk([0, 0, 0, 0, 0, 0, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 5]);
  assert.equal(classify(s, last(s), TH).demandClass, "new");
});

test("S-7: thresholds for the phase-out check are in the config as assumed values", () => {
  assert.equal(TH.phaseOutRatio.value, 0.3);
  assert.match(TH.phaseOutRatio.status, /\*/);
  assert.equal(TH.phaseOutRecentMonths.value, 3);
  assert.ok(TH.sustainedDeclineRatio.value > TH.phaseOutRatio.value && TH.sustainedDeclineRatio.value < 1);
  assert.match(TH.sustainedDeclineRatio.status, /\*/);
});
