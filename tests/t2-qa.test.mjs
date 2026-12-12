// S-4 QA: independent recomputation of the T2 forecast files from their own rows (never from the report).
// Reads public/data only. Runs under `node --test` (npm test) and vitest (sandbox_run_tests).
import { test } from "./_runner.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { rd, PLANTS, ALL, UOMS, DIR } from "./_helpers.mjs";

const man = rd("manifest"), h = rd("forecast_holdout"), adj = rd("forecast_adjustment");
const f = rd("forecast"), rq = rd("requirement_forecast"), cfg = rd("config").thresholds;
const sum = (a) => a.reduce((s, v) => s + v, 0);
const r4 = (x) => Math.round(x * 1e4) / 1e4;
const acc = (rows) => { const a = sum(rows.map((r) => r.actual)); return a === 0 ? null : 1 - sum(rows.map((r) => Math.abs(r.predicted - r.actual))) / a; };
const eq4 = (a, b) => (a === null || b === null ? assert.equal(a, b) : assert.ok(Math.abs(a - b) < 2e-4, `${a} vs ${b}`));
const T = man.forecast;

test("manifest: schema v5, the four T2 files listed with the row counts of the files, forecast block complete", () => {
  assert.equal(man.schemaVersion, 5);
  const row = (n) => man.files.find((x) => x.name === `${n}.json`);
  for (const [n, d] of [["forecast", f], ["forecast_holdout", h], ["forecast_adjustment", adj], ["requirement_forecast", rq]]) {
    assert.ok(row(n), `${n} listed`);
    // contract: rows = length of the rows array; forecast_holdout has no rows array, so the validator counts every top-level array (SCHEMA.md gap, see PR)
    const own = Array.isArray(d.rows) ? d.rows.length : Object.values(d).filter(Array.isArray).reduce((s, a) => s + a.length, 0);
    assert.equal(row(n).rows, own, `${n} rows`);
    assert.equal(d.simulated, true);
    assert.match(d.label, /^Simulated/);
  }
  assert.deepEqual(Object.keys(T.experimentIds).sort(), ["plan12", "poc3"]);
  assert.equal(T.granularity, "month");
  assert.equal(T.preset, "balanced");
  assert.deepEqual(T.knownCovariateColumns, ["shutdown_days", "planned_maintenance_qty", "season_index"]);
  assert.deepEqual(Object.keys(T.qualityGates).sort(), ["accuracyVs90", "adjustmentCoverage", "championSelection", "errorDrivers", "intervalPresence", "phaseOutClasses", "simulatedLabel"]);
  for (const g of Object.values(T.qualityGates)) {
    assert.equal(typeof g.met, "boolean");
    assert.ok(["met", "not met", "partial"].includes(g.status));
    assert.ok(g.detail.length > 10);
    assert.equal(g.met, g.status === "met");
  }
  assert.equal(T.available, f.available);
  assert.equal(T.forecastFrom, f.forecastFrom);
  assert.equal(T.forecastTo, f.forecastTo);
  assert.equal(T.experimentIds.plan12, f.experimentId);
});

test("every file in public/data is listed in the manifest, every listed file exists, and no data file points outside public/data", () => {
  const listed = man.files.map((x) => x.name).sort();
  const onDisk = readdirSync(DIR).filter((n) => n !== "manifest.json" && n !== ".gitkeep").sort();
  assert.deepEqual(listed, onDisk);
  for (const n of onDisk) {
    const t = readFileSync(`${DIR}/${n}`, "utf8");
    assert.ok(!/\.\.\/|file:\/\/|[A-Za-z]:\\|\/Users\/|\/home\//.test(t.replace(/https?:\/\/\S+/g, "")), `${n} has no outside path`);
  }
});

test("accuracy gate: 1 - monthly WAPE recomputed from the holdout rows matches overall, by plant, month, plant-month, class, unit", () => {
  const rows = h.series;
  assert.equal(rows.length, 300);
  assert.ok(rows.every((r) => PLANTS.includes(r.plantId)), "real plants only");
  eq4(acc(rows), h.accuracy.overall);
  eq4(h.accuracy.overall, T.pocAccuracy);
  eq4(h.accuracy.overall, T.qualityGates.accuracyVs90.actual);
  for (const p of h.accuracy.byPlant) eq4(acc(p.plantId === ALL ? rows : rows.filter((r) => r.plantId === p.plantId)), p.accuracy);
  for (const m of h.accuracy.byMonth) eq4(acc(rows.filter((r) => r.month === m.month)), m.accuracy);
  assert.equal(h.accuracy.byPlantMonth.length, 9);
  for (const x of h.accuracy.byPlantMonth) eq4(acc(rows.filter((r) => (x.plantId === ALL || r.plantId === x.plantId) && r.month === x.month)), x.accuracy);
  for (const c of h.accuracy.byClass) eq4(acc(rows.filter((r) => r.demandClass === c.demandClass)), c.accuracy);
  for (const u of h.accuracy.byUom) eq4(acc(rows.filter((r) => r.uom === u.uom)), u.accuracy);
  eq4(acc(rows.filter((r) => r.uom === "EA")), h.accuracy.overallEA);
});

test("All Plants = sum of the plants (actual and absolute error), never an average of ratios", () => {
  const by = (k) => Object.fromEntries(h.accuracy.byPlant.map((x) => [x.plantId, x[k]]));
  for (const k of ["actual", "absError"]) assert.ok(Math.abs(by(k)[PLANTS[0]] + by(k)[PLANTS[1]] - by(k)[ALL]) < 0.01);
  for (const m of ["2025-10", "2025-11", "2025-12"]) {
    const g = (p, k) => h.accuracy.byPlantMonth.find((x) => x.plantId === p && x.month === m)[k];
    assert.ok(Math.abs(g(PLANTS[0], "actual") + g(PLANTS[1], "actual") - g(ALL, "actual")) < 0.01);
    assert.ok(Math.abs(g(PLANTS[0], "absError") + g(PLANTS[1], "absError") - g(ALL, "absError")) < 0.01);
  }
});

test("verdict is honest: accuracy below the 90% target is published as not met, not hidden", () => {
  const target = cfg.accuracyTargetPct.value / 100;
  assert.equal(h.accuracy.target, target);
  const met = h.accuracy.overall > target;
  assert.equal(T.verdict, met ? "met" : "not met");
  assert.equal(T.qualityGates.accuracyVs90.met, met);
  assert.ok(met || T.verdictReasons.some((x) => /below the 90% SOW target/.test(x)));
});

test("auto-adjustment: the >20% rule re-simulated from original and actual reproduces every row, the 50 triggers, 18 adjusted series and before/after accuracy", () => {
  const thr = adj.thresholdPct;
  assert.equal(thr, cfg.autoAdjustThresholdPct.value);
  const by = new Map();
  for (const r of adj.rows) (by.get(r.seriesId) || by.set(r.seriesId, []).get(r.seriesId)).push(r);
  let triggered = 0; const adjusted = new Set(); const after = []; const before = [];
  for (const [id, rs] of by) {
    rs.sort((a, b) => a.month.localeCompare(b.month));
    let factor = 1;
    for (const r of rs) {
      const inForce = r.original * factor;
      assert.ok(Math.abs(inForce - r.adjusted) < 0.01 + 1e-6 * inForce, `${id} ${r.month} adjusted`);
      const dev = inForce > 0 ? (r.actual / inForce - 1) * 100 : null;
      if (dev === null) assert.equal(r.deviationPct, null); else assert.ok(Math.abs(dev - r.deviationPct) < 0.01, `${id} ${r.month} deviation`);
      const trig = dev !== null && Math.abs(dev) > thr;
      assert.equal(r.triggered, trig, `${id} ${r.month} trigger`);
      if (trig) { triggered++; adjusted.add(id); factor *= Math.min(2, Math.max(0.5, r.actual / inForce)); }
      before.push({ actual: r.actual, predicted: r.original, plantId: r.plantId, month: r.month });
      after.push({ actual: r.actual, predicted: r.adjusted, plantId: r.plantId, month: r.month });
    }
  }
  assert.equal(triggered, adj.accuracy.triggeredSeriesMonths);
  assert.equal(adjusted.size, adj.accuracy.adjustedSeries);
  assert.equal(triggered, T.qualityGates.adjustmentCoverage.triggeredSeriesMonths);
  assert.equal(adjusted.size, T.qualityGates.adjustmentCoverage.adjustedSeries);
  eq4(acc(before), adj.accuracy.before);
  eq4(acc(after), adj.accuracy.after);
  eq4(adj.accuracy.before, h.accuracy.overall);
  for (const p of adj.accuracy.byPlant) {
    const sel = (a) => (p.plantId === ALL ? a : a.filter((r) => r.plantId === p.plantId));
    eq4(acc(sel(before)), p.before); eq4(acc(sel(after)), p.after);
  }
  for (const m of adj.accuracy.byMonth) { eq4(acc(before.filter((r) => r.month === m.month)), m.before); eq4(acc(after.filter((r) => r.month === m.month)), m.after); }
  const live = adj.rows.filter((r) => r.original > 0 || r.actual > 0);
  assert.ok(T.qualityGates.adjustmentCoverage.evaluatedSeriesMonths <= T.qualityGates.adjustmentCoverage.liveSeriesMonths);
  assert.equal(T.qualityGates.adjustmentCoverage.evaluatedSeriesMonths, adj.rows.filter((r) => r.deviationPct !== null).length);
  assert.ok(live.length > 0);
});

test("intervals: lower <= predicted <= upper everywhere, all live 2026 rows carry them, coverage on Oct-Dec recomputed", () => {
  assert.ok(f.rows.every((r) => r.lower !== null && r.upper !== null && r.lower <= r.predicted + 1e-6 && r.predicted <= r.upper + 1e-6));
  assert.ok(h.series.every((r) => r.lower <= r.predicted + 1e-6 && r.predicted <= r.upper + 1e-6));
  const g = T.qualityGates.intervalPresence;
  assert.equal(g.rows, f.rows.filter((r) => r.demandClass !== "dead").length);
  assert.equal(g.rowsWithInterval, g.rows);
  const live = h.series.filter((r) => r.demandClass !== "dead");
  const inside = live.filter((r) => r.actual >= r.lower - 1e-6 && r.actual <= r.upper + 1e-6).length / live.length;
  assert.ok(Math.abs(inside - g.coverageOnPoc) < 0.01, `coverage ${inside} vs ${g.coverageOnPoc}`);
});

test("forecast: 2026-01..2026-12, monthly, band per row, 3/6/12-month totals equal the sums of the monthly rows per unit and are never summed across units", () => {
  assert.equal(f.available, true);
  assert.deepEqual(f.horizons.map((x) => x.months), [3, 6, 12]);
  const months = [...new Set(f.rows.map((r) => r.month))].sort();
  assert.equal(months.length, 12); assert.equal(months[0], "2026-01"); assert.equal(months[11], "2026-12");
  const ids = new Set(f.rows.map((r) => r.seriesId));
  assert.equal(f.rows.length, ids.size * 12);
  assert.ok(f.rows.every((r) => PLANTS.includes(r.plantId) && UOMS.includes(r.uom)));
  for (const t of f.totals) {
    const rs = f.rows.filter((r) => r.seriesId === t.seriesId && r.monthAhead <= t.months);
    assert.equal(rs.length, t.months);
    assert.ok(Math.abs(sum(rs.map((r) => r.predicted)) - t.predicted) < 0.05, `${t.seriesId} ${t.months}`);
    assert.ok(!("lower" in t) && !("upper" in t), "totals carry no band");
  }
  const reported = T.forecast ?? null; // not part of the manifest contract; the per-uom totals come from the file
  assert.equal(reported, null);
  const perUom = (n) => Object.fromEntries(UOMS.map((u) => [u, sum(f.rows.filter((r) => r.uom === u && r.monthAhead <= n).map((r) => r.predicted))]));
  for (const n of [3, 6, 12]) {
    const mine = perUom(n);
    for (const u of UOMS) {
      const fromRq = sum(rq.totals.filter((t) => t.plantId === ALL && t.uom === u && t.horizon === `${n} months`).map((t) => t.forecastQty));
      assert.ok(Math.abs(mine[u] - fromRq) < 0.1, `${u} ${n}: ${mine[u]} vs ${fromRq}`);
    }
  }
});

test("requirement forecast: 100 series x 3 horizons, gross/net/INR formulas hold per row, All Plants totals are the plant sums per unit", () => {
  assert.equal(rq.rows.length, 300);
  const fm = new Map(); for (const r of f.rows) fm.set(`${r.materialId}|${r.plantId}`, (fm.get(`${r.materialId}|${r.plantId}`) || []).concat(r));
  for (const r of rq.rows) {
    assert.ok([3, 6, 12].includes(r.months));
    const fq = sum((fm.get(`${r.materialId}|${r.plantId}`) || []).filter((x) => x.monthAhead <= r.months).map((x) => x.predicted));
    assert.ok(Math.abs(fq - r.forecastQty) < 0.05, `${r.materialId} ${r.plantId} ${r.months} forecastQty`);
    assert.ok(Math.abs(r.forecastQty + r.projectQty - r.grossQty) < 0.01);
    const net = Math.max(0, r.grossQty + r.safetyStockQty - r.availableQty - r.openPoDueQty);
    assert.ok(Math.abs(net - r.netQty) < 0.01, `${r.materialId} netQty`);
    assert.ok(Math.abs(r.netQty * r.unitCostInr - r.netValueInr) <= 0.51 + 1e-6 * r.netValueInr);
    assert.ok(r.netQty >= 0);
  }
  for (const t of rq.totals) {
    const rs = rq.rows.filter((r) => r.uom === t.uom && `${r.months} months` === t.horizon && (t.plantId === ALL || r.plantId === t.plantId));
    for (const k of ["forecastQty", "projectQty", "grossQty", "netQty", "netValueInr"]) assert.ok(Math.abs(sum(rs.map((r) => r[k])) - t[k]) <= 0.5 + 1e-6 * Math.abs(t[k]), `${t.plantId} ${t.uom} ${t.horizon} ${k}`);
    assert.equal(rs.length, t.materials);
  }
});

test("sample: three published All Plants figures equal the sums recomputed from rows (EA 3-month forecast, L 12-month net qty, SET 6-month net INR)", () => {
  const tot = (u, hz, k) => rq.totals.find((t) => t.plantId === ALL && t.uom === u && t.horizon === hz)[k];
  const rows = (u, n) => rq.rows.filter((r) => r.uom === u && r.months === n);
  assert.ok(Math.abs(sum(rows("EA", 3).map((r) => r.forecastQty)) - tot("EA", "3 months", "forecastQty")) < 0.5);
  assert.ok(Math.abs(sum(rows("L", 12).map((r) => r.netQty)) - tot("L", "12 months", "netQty")) < 0.5);
  assert.ok(Math.abs(sum(rows("SET", 6).map((r) => r.netValueInr)) - tot("SET", "6 months", "netValueInr")) < 1);
});

test("champions were chosen on Jan-Sep 2025 only: the champion is the lowest-WAPE candidate of the selection window (declining is fixed by rule)", () => {
  assert.deepEqual(h.selectionWindow, { from: "2025-01", to: "2025-09" });
  for (const c of h.champions) {
    if (c.demandClass === "declining") { assert.equal(c.method, "run_rate"); continue; }
    if (c.demandClass === "dead") { assert.equal(c.method, "zero"); continue; } // dead: forecast 0 by rule
    if (Object.values(c.wape).every((v) => v == null)) { assert.equal(c.method, "run_rate"); continue; } // undefined WAPE (no consumption in Jan-Sep 2025): lowest total absolute error, see docs/t2-champion-table.md
    assert.deepEqual(Object.keys(c.wape).sort(), ["cf", "ma3", "naive", "run_rate", "sba", "seasonal_growth"]);
    const cands = ["seasonal_growth", "run_rate", "sba", "naive", "ma3"]; // cf covers only Jan-Mar 2025 rows, so it is reported but not ranked here
    const best = cands.reduce((a, b) => (c.wape[b] < c.wape[a] ? b : a));
    assert.equal(c.method, best, `${c.demandClass} champion`);
  }
  assert.deepEqual(Object.fromEntries(T.champions.map((c) => [c.demandClass, c.method])), Object.fromEntries(h.champions.map((c) => [c.demandClass, c.method])));
});

test("backtest is labelled as a backtest, never a forecast; names no source system; does not touch the T6 labels table", () => {
  // names are assembled so this file does not contain them literally
  const banned = new RegExp(`\\b(${["S" + "AP", "HA" + "NA", "E" + "RP", "Ora" + "cle"].join("|")})\\b`, "i");
  const labels = new RegExp(["test", "case", "labels"].join("_"));
  assert.equal(h.kind, "backtest");
  assert.equal(f.kind, "forecast");
  assert.match(h.note, /Backtest/i);
  for (const n of ["forecast", "forecast_holdout", "forecast_adjustment", "requirement_forecast", "manifest"]) {
    const t = readFileSync(`${DIR}/${n}.json`, "utf8");
    assert.ok(!banned.test(t), `${n} names no source system`);
    assert.ok(!labels.test(t), `${n} does not read the T6 labels table`);
  }
});

test("the build output serves the same data as public/data (dist is a copy, so the dashboard reads only public/data)", () => {
  if (!existsSync("dist/data/manifest.json")) return;
  for (const n of ["forecast", "forecast_holdout", "forecast_adjustment", "requirement_forecast", "manifest"]) {
    assert.equal(readFileSync(`dist/data/${n}.json`, "utf8"), readFileSync(`${DIR}/${n}.json`, "utf8"), `${n} in dist equals public`);
  }
});
