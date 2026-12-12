// T2 step 4 acceptance: 2026 forecast (3/6/12-month totals), requirement forecast, manifest quality gates (simulated data).
import { test } from "./_runner.mjs";
import assert from "node:assert/strict";
import { rd, PLANTS, ALL } from "./_helpers.mjs";

const f = rd("forecast"), q = rd("requirement_forecast"), m = rd("manifest"), mat = rd("materials");
const near = (a, b) => Math.abs(a - b) < 0.02 + 1e-9 * Math.abs(b);
const sum = (a) => a.reduce((s, v) => s + v, 0);

test("forecast is available, monthly, 2026-01..2026-12, 12 months per series, real plants only", () => {
  assert.equal(f.available, true);
  assert.equal(f.reason, null);
  assert.equal(f.granularity, "month");
  assert.equal(f.forecastFrom, "2026-01");
  assert.equal(f.forecastTo, "2026-12");
  assert.deepEqual(f.horizons.map((h) => h.months), [3, 6, 12]);
  const ids = new Set(f.rows.map((r) => r.seriesId));
  assert.equal(f.rows.length, ids.size * 12);
  assert.ok(f.rows.every((r) => PLANTS.includes(r.plantId)));
  assert.ok(f.rows.every((r) => r.predicted >= 0 && r.lower >= 0 && r.lower <= r.predicted && r.predicted <= r.upper));
});

test("3, 6 and 12-month totals equal the sum of the first N months, per unit of measure", () => {
  for (const t of f.totals) {
    const rows = f.rows.filter((r) => r.seriesId === t.seriesId && r.monthAhead <= t.months);
    assert.equal(rows.length, t.months);
    assert.ok(near(sum(rows.map((r) => r.predicted)), t.predicted));
  }
  for (const t of f.totalsByPlantUom) {
    const want = sum(f.totals.filter((x) => `${x.months} months` === t.horizon && x.uom === t.uom && (t.plantId === ALL || x.plantId === t.plantId)).map((x) => x.predicted));
    assert.ok(near(want, t.predicted));
  }
  assert.deepEqual([...new Set(f.totalsByPlantUom.map((t) => t.uom))].sort(), ["EA", "L", "SET"]);
});

test("dead series are forecast 0 and every other series uses its class champion", () => {
  const champ = Object.fromEntries(m.forecast.champions.map((c) => [c.demandClass, c.method]));
  for (const r of f.rows) {
    if (r.demandClass === "dead") { assert.equal(r.method, "zero"); assert.equal(r.predicted, 0); } else assert.equal(r.method, champ[r.demandClass]);
  }
});

test("requirement forecast: gross = forecast + project, net = max(0, gross + safety - available - open PO due), INR = qty x unit cost", () => {
  assert.deepEqual([...new Set(q.rows.map((r) => r.months))], [3, 6, 12]);
  for (const r of q.rows) {
    assert.ok(near(r.grossQty, r.forecastQty + r.projectQty));
    assert.ok(near(r.netQty, Math.max(0, r.grossQty + r.safetyStockQty - r.availableQty - r.openPoDueQty)));
    assert.ok(near(r.netValueInr, r.netQty * r.unitCostInr));
    const mt = mat.rows.find((x) => x.materialId === r.materialId && x.plantId === r.plantId);
    assert.equal(r.uom, mt.uom);
  }
  for (const t of q.totals.filter((x) => x.plantId === ALL)) {
    const l = q.rows.filter((x) => x.uom === t.uom && `${x.months} months` === t.horizon);
    assert.ok(near(sum(l.map((x) => x.netQty)), t.netQty));
  }
});

test("requirement forecast ties to the forecast totals", () => {
  for (const r of q.rows) {
    const t = f.totals.find((x) => x.materialId === r.materialId && x.plantId === r.plantId && x.months === r.months);
    assert.ok(near(t.predicted, r.forecastQty));
  }
});

test("manifest registers the four forecast files and the quality gates", () => {
  const names = m.files.map((e) => e.name);
  for (const n of ["forecast.json", "forecast_holdout.json", "forecast_adjustment.json", "requirement_forecast.json"]) assert.ok(names.includes(n), n);
  const fc = m.forecast;
  assert.equal(fc.available, true);
  assert.equal(fc.forecastAssetId, f.assetId);
  assert.equal(fc.futureAssetId, f.futureAssetId);
  const g = fc.qualityGates;
  assert.equal(g.accuracyVs90.met, false);
  assert.equal(fc.verdict, "not met");
  assert.equal(g.intervalPresence.status, "met");
  assert.equal(g.simulatedLabel.status, "met");
  assert.ok(["met", "partial"].includes(g.adjustmentCoverage.status));
});
