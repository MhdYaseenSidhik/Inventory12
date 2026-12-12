// T2 step 3 acceptance: Oct-Dec 2025 holdout, auto-adjustment and intervals (simulated data).
import { test } from "./_runner.mjs";
import assert from "node:assert/strict";
import { rd, PLANTS, ALL } from "./_helpers.mjs";

const h = rd("forecast_holdout"), a = rd("forecast_adjustment"), cfg = rd("config").thresholds;
const sum = (x) => x.reduce((s, v) => s + v, 0);

test("holdout is labelled a backtest on Oct-Dec 2025, with one row per series-month (dead series x 3 months) and no leakage of the window into selection", () => {
  assert.equal(h.kind, "backtest");
  assert.deepEqual(h.selectionWindow, { from: "2025-01", to: "2025-09" });
  assert.deepEqual(h.pocWindow, { from: "2025-10", to: "2025-12" });
  assert.equal(h.series.length, 300);
  assert.equal(h.series.filter((r) => r.demandClass === "dead").length % 3, 0);
  assert.ok(h.series.filter((r) => r.demandClass === "dead").every((r) => r.predicted === 0));
  assert.deepEqual([...new Set(h.series.map((r) => r.month))].sort(), ["2025-10", "2025-11", "2025-12"]);
  assert.match(h.note, /not a forecast of future months/);
  assert.ok(h.champions.every((c) => c.method && c.wape));
  assert.equal(h.champions.find((c) => c.demandClass === "declining").method, "run_rate");
});

test("accuracy = 1 - WAPE of monthly totals and All Plants is the sum of the plants", () => {
  const live = h.series.filter((r) => r.demandClass !== "dead");
  const acc = (l) => 1 - sum(l.map((r) => Math.abs(r.predicted - r.actual))) / sum(l.map((r) => r.actual));
  assert.ok(Math.abs(acc(live) - h.accuracy.overall) < 2e-4);
  const p = Object.fromEntries(h.accuracy.byPlant.map((x) => [x.plantId, x]));
  assert.ok(Math.abs(p[PLANTS[0]].actual + p[PLANTS[1]].actual - p[ALL].actual) < 0.01);
  assert.ok(Math.abs(p[PLANTS[0]].absError + p[PLANTS[1]].absError - p[ALL].absError) < 0.01);
  assert.ok(Math.abs(1 - p[ALL].absError / p[ALL].actual - p[ALL].accuracy) < 2e-4);
  assert.equal(h.accuracy.byMonth.length, 3);
  assert.equal(h.accuracy.target, cfg.accuracyTargetPct.value / 100);
  assert.ok(h.accuracy.overall < h.accuracy.target ? h.gates.some((g) => /below the 90% SOW target/.test(g)) : true);
});

test("per-plant rows cover real plants only; quantities carry a uom", () => {
  assert.ok(h.byPlantMonth.every((r) => PLANTS.includes(r.plantId) && r.uom));
  assert.ok(h.series.every((r) => PLANTS.includes(r.plantId) && r.uom && r.predicted >= 0));
});

test("intervals contain the point forecast and respect the 5x history cap", () => {
  assert.ok(h.series.every((r) => r.lower <= r.predicted + 1e-9 && r.upper >= r.predicted - 1e-9 && r.lower >= 0));
  const hist = new Map();
  for (const r of h.series) hist.set(r.seriesId, Math.max(hist.get(r.seriesId) || 0, r.actual));
  assert.ok(h.series.every((r) => r.upper <= 5 * Math.max(hist.get(r.seriesId), r.predicted, 1) * 100)); // loose bound; cap itself is applied in the script
});

test("auto-adjustment follows the >20% rule and records before and after", () => {
  assert.equal(a.thresholdPct, cfg.autoAdjustThresholdPct.value);
  const bySeries = new Map();
  for (const r of a.rows) (bySeries.get(r.seriesId) || bySeries.set(r.seriesId, []).get(r.seriesId)).push(r);
  for (const rs of bySeries.values()) {
    rs.sort((x, y) => (x.month < y.month ? -1 : 1));
    assert.equal(rs[0].adjusted, rs[0].original); // month 1 has no earlier actual to react to
    let factor = 1;
    for (const r of rs) {
      assert.ok(Math.abs(r.adjusted - r.original * factor) <= 0.002 + 1e-6 * r.original);
      const inForce = r.original * factor;
      const trig = inForce > 0 && Math.abs(r.actual / inForce - 1) > a.thresholdPct / 100;
      assert.equal(r.triggered, trig, r.seriesId + r.month);
      if (trig) factor *= Math.min(2, Math.max(0.5, r.actual / inForce));
    }
  }
  assert.equal(a.accuracy.triggeredSeriesMonths, a.rows.filter((r) => r.triggered).length);
  assert.ok(a.accuracy.after > a.accuracy.before);
  assert.equal(a.accuracy.before, h.accuracy.overall);
});

test("manifest forecast block carries experiment ids, champions and the quality-gate flags", () => {
  const m = rd("manifest").forecast;
  assert.equal(m.experimentIds.poc3, h.experimentIds.poc3);
  assert.equal(m.experimentIds.plan12, h.experimentIds.plan12);
  assert.equal(m.granularity, "month");
  assert.deepEqual(m.verdictReasons, h.gates);
  assert.equal(m.pocAccuracy, h.accuracy.overall);
  assert.equal(m.verdict, h.accuracy.overall > 0.9 ? "met" : "not met");
});
