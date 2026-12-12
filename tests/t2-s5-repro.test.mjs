// S-5 characterization test: pins what classify() does TODAY at the 2025-09 cutoff (the cutoff of the Oct-Dec 2025 backtest).
// These four phase-out series are classified "smooth" although the latest months are far below the trailing-12-month average.
// That is the defect (see docs/s5-root-cause.md). When T2-FIX step 1 lands, flip the expectations to "declining".
import { test } from "./_runner.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { classify, parseCsv, DEMAND_THRESHOLDS } from "../scripts/build-t2-training.mjs";

const rows = parseCsv(readFileSync("data/intermediate/t2/training_monthly.csv", "utf8"));
const ser = (id) => rows.filter((r) => r.series_id === id).map((r) => ({ month: r.ds.slice(0, 7), qty: Number(r.net_consumption) }));
const sum = (a) => a.reduce((s, v) => s + v, 0);

for (const id of ["HZL1000305|HZL_DEMO_01", "HZL1000305|HZL_DEMO_02", "HZL1000258|HZL_DEMO_01", "HZL1000258|HZL_DEMO_02"]) {
  test(`S-5 today: ${id} is smooth at 2025-09 although the latest months are far below the trailing-12-month average`, () => {
    const s = ser(id).filter((r) => r.month <= "2025-09");
    const t12avg = sum(s.slice(-12).map((r) => r.qty)) / 12;
    const last1 = s.at(-1).qty, last3avg = sum(s.slice(-3).map((r) => r.qty)) / 3;
    assert.ok(last1 <= 0.5 * t12avg, `last month ${last1} should be at most half of the t12 average ${t12avg}`);
    assert.ok(last3avg <= 0.7 * t12avg, `last 3 months average ${last3avg} should be at most 70% of the t12 average ${t12avg}`);
    assert.equal(classify(s, "2025-09", DEMAND_THRESHOLDS).demandClass, "smooth");
  });
}

test("S-5 today: the declining test needs last 6 months < 50% of the same 6 months a year earlier, so it is only met later", () => {
  const first = (id) => ["2025-09", "2025-10", "2025-11", "2025-12"].find((c) => classify(ser(id), c, DEMAND_THRESHOLDS).demandClass === "declining");
  assert.equal(first("HZL1000305|HZL_DEMO_01"), "2025-12");
  assert.equal(first("HZL1000305|HZL_DEMO_02"), "2025-11");
  assert.equal(first("HZL1000258|HZL_DEMO_01"), "2025-11");
  assert.equal(first("HZL1000258|HZL_DEMO_02"), "2025-11");
});
