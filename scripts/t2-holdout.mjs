// T2 step 3: score the Oct-Dec 2025 holdout (backtest on held-out months), auto-adjustment (>20%), intervals.
// Simulated data only. Usage: node scripts/t2-holdout.mjs
// Inputs (all produced earlier in this run): data/intermediate/t2/training_monthly.csv (Neon sync, 100 series x 48 months),
//   champions.json (champion per class, chosen on Jan-Sep 2025 only), plan12 + poc3 forecast-evaluation downloads,
//   public/data/config.json (thresholds), public/data/materials.json (group, type, criticality).
// Outputs: public/data/forecast_holdout.json, public/data/forecast_adjustment.json, data/intermediate/t2/holdout_summary.json
import { readFileSync, writeFileSync } from "node:fs";
import { classify, parseCsv, DEMAND_THRESHOLDS } from "./build-t2-training.mjs";
import { BASE, readCfEval } from "./t2-baselines.mjs";

const T = "data/intermediate/t2";
const OUT = "public/data";
const PLANTS = ["HZL_DEMO_01", "HZL_DEMO_02"];
const ALL = "ALL_PLANTS";
const SEL = { from: "2025-01", to: "2025-09" };
const POC = { from: "2025-10", to: "2025-12" };
const LABEL = "Simulated - demo data, not actual company performance and not a claim of realised savings.";
const generatedAt = new Date().toISOString();
const EXP = { poc3: "6b1ceca2d15d95afbf8a7ad2", plan12: "6b1ceca8d15d95afbf8a7ad5" };

const cfg = JSON.parse(readFileSync(`${OUT}/config.json`, "utf8")).thresholds;
const ADJ_PCT = cfg.autoAdjustThresholdPct.value / 100; // 0.20*
const TARGET = cfg.accuracyTargetPct.value / 100; // 0.90 (SOW)
const CLASS_FLOOR = 0.8; // smooth/erratic floor, * assumed
const th = DEMAND_THRESHOLDS;

const clip = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const sum = (a) => a.reduce((s, v) => s + v, 0);
const r = (x, d = 4) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const addMonths = (ym, n) => { const [y, m] = ym.split("-").map(Number); const t = y * 12 + (m - 1) + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`; };
const pct = (sorted, p) => { if (!sorted.length) return null; const i = (sorted.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo); };
const acc = (rows, key = "predicted") => { const a = sum(rows.map((x) => x.actual)); return a > 0 ? 1 - sum(rows.map((x) => Math.abs(x[key] - x.actual))) / a : null; };

// ---- inputs
const train = parseCsv(readFileSync(`${T}/training_monthly.csv`, "utf8"));
const champ = JSON.parse(readFileSync(`${T}/champions.json`, "utf8"));
const method = Object.fromEntries(champ.table.map((t) => [t.demandClass, t.champion]));
const mats = new Map(JSON.parse(readFileSync(`${OUT}/materials.json`, "utf8")).rows.map((m) => [`${m.materialId}|${m.plantId}`, m]));
const cfSel = readCfEval(`${T}/plan12_forecast_evaluation.csv`).map;
const cfPoc = readCfEval(`${T}/poc3_forecast_evaluation.csv`).map;

const bySeries = new Map();
for (const x of train) {
  if (!bySeries.has(x.series_id)) bySeries.set(x.series_id, { id: x.series_id, materialId: x.material_id, plantId: x.plant_id, uom: x.uom, months: [], vals: [] });
  const s = bySeries.get(x.series_id); s.months.push(x.ds.slice(0, 7)); s.vals.push(Number(x.net_consumption));
}

/** Prediction of `m` for the 12 (selection, cutoff 2024-12) or 3 (poc, cutoff 2025-09) months after the cutoff. */
function predict(s, cutoff, H, m) {
  const ci = s.months.indexOf(cutoff);
  const out = {};
  if (m === "zero") { for (let h = 1; h <= H; h++) out[addMonths(cutoff, h)] = 0; return out; }
  if (m === "cf") { for (let h = 1; h <= H; h++) { const k = addMonths(cutoff, h); out[k] = (H === 3 ? cfPoc : cfSel).get(`${s.id}|${k}`); } return out; }
  const v = BASE[m](s.vals.slice(0, ci + 1), H);
  for (let h = 1; h <= H; h++) out[addMonths(cutoff, h)] = v[h - 1];
  return out;
}

const series = [...bySeries.values()].map((s) => {
  const ser = s.months.map((m, i) => ({ month: m, qty: s.vals[i] }));
  const clsSel = classify(ser, "2024-12", th).demandClass, clsPoc = classify(ser, "2025-09", th).demandClass;
  const mt = mats.get(`${s.materialId}|${s.plantId}`);
  if (!mt) throw new Error(`no materials.json row for ${s.id}`);
  const maxHist = Math.max(...s.vals.slice(0, s.months.indexOf("2025-09") + 1));
  return { ...s, clsSel, clsPoc, mt, maxHist };
});

// ---- selection-window ratios actual/predicted per class (Jan-Sep 2025 only; champion of the class at the plan12 cutoff)
const ratios = {}; // class -> [ratio]
const selRows = []; // for the quality gate
for (const s of series) {
  if (s.clsSel === "dead") continue;
  const m = method[s.clsSel];
  const p = predict(s, "2024-12", 12, m);
  for (const [month, pred] of Object.entries(p)) {
    if (month < SEL.from || month > SEL.to) continue;
    const actual = s.vals[s.months.indexOf(month)];
    selRows.push({ s, month, actual, predicted: pred });
    if (pred > 0) (ratios[s.clsSel] ||= []).push(actual / pred);
  }
}
const MIN_RATIOS = 30; // classes with fewer selection-window ratios use the pooled ratios of all classes
const pooled = Object.values(ratios).flat().sort((a, b) => a - b);
const q = {};
for (const c of ["smooth", "erratic", "intermittent", "lumpy", "declining", "new"]) {
  const v = (ratios[c] || []).slice().sort((a, b) => a - b);
  const own = v.length >= MIN_RATIOS;
  const src = own ? v : pooled;
  q[c] = { p10: pct(src, 0.1), p90: pct(src, 0.9), n: v.length, basis: own ? "class" : "pooled all classes (fewer than 30 class ratios)" };
}

// ---- Oct-Dec 2025 holdout with each class's champion (baselines recomputed with cutoff 2025-09)
const pocMonths = [0, 1, 2].map((i) => addMonths("2025-09", i + 1));
const rows = [];
for (const s of series) {
  const dead = s.clsPoc === "dead";
  const m = dead ? "zero" : method[s.clsPoc];
  if (!dead && !m) throw new Error(`no champion for class ${s.clsPoc}`);
  const p = predict(s, "2025-09", 3, m);
  for (const month of pocMonths) {
    const actual = s.vals[s.months.indexOf(month)];
    const point = Math.max(0, p[month]); // a negative forecast of consumption is read as 0
    let lower = 0, upper = 0, capped = false;
    if (!dead && point > 0) {
      const qq = q[s.clsPoc];
      lower = Math.min(point, point * (qq?.p10 ?? 1));
      upper = Math.max(point, point * (qq?.p90 ?? 1));
      if (upper > 5 * s.maxHist) { upper = Math.max(point, 5 * s.maxHist); capped = true; }
    }
    rows.push({ s, seriesId: s.id, materialId: s.materialId, plantId: s.plantId, uom: s.uom, materialGroup: s.mt.materialGroup, materialType: s.mt.materialType, criticality: s.mt.criticality, demandClass: s.clsPoc, method: dead ? "zero" : m, month, actual, predicted: point, lower, upper, capped });
  }
}

// ---- auto-adjustment: after each actual month, if |actual/forecast - 1| > 20%, scale the remaining months by actual/forecast (0.5-2)
const adj = [];
for (const s of series) {
  const rs = rows.filter((x) => x.seriesId === s.id).sort((a, b) => (a.month < b.month ? -1 : 1));
  let factor = 1;
  for (const x of rs) {
    const inForce = x.predicted * factor;
    const dev = inForce > 0 ? x.actual / inForce - 1 : null;
    const triggered = dev != null && Math.abs(dev) > ADJ_PCT;
    adj.push({ seriesId: x.seriesId, materialId: x.materialId, plantId: x.plantId, uom: x.uom, demandClass: x.demandClass, month: x.month, original: r(x.predicted, 3), actual: r(x.actual, 3), deviationPct: dev == null ? null : r(dev * 100, 2), triggered, adjusted: r(inForce, 3) });
    if (triggered) factor *= clip(x.actual / inForce, 0.5, 2);
  }
}

// ---- accuracy = 1 - sum|pred - actual| / sum actual over series-months (monthly grain); All Plants from summed totals
const live = rows.filter((x) => x.demandClass !== "dead");
const grp = (keyFn, list, key = "predicted") => { const m = new Map(); for (const x of list) { const k = keyFn(x); (m.get(k) || m.set(k, []).get(k)).push(x); } return m; };
const accuracyOf = (list, key = "predicted") => ({ accuracy: r(acc(list, key)), actual: r(sum(list.map((x) => x.actual)), 3), absError: r(sum(list.map((x) => Math.abs(x[key] - x.actual))), 3) });
const byClass = [...grp((x) => x.demandClass, live)].map(([demandClass, l]) => ({ demandClass, series: new Set(l.map((x) => x.seriesId)).size, method: method[demandClass], ...accuracyOf(l) })).sort((a, b) => (a.demandClass < b.demandClass ? -1 : 1));
const byPlant = [...PLANTS, ALL].map((plantId) => { const l = plantId === ALL ? live : live.filter((x) => x.plantId === plantId); return { plantId, ...accuracyOf(l) }; });
const byMonth = pocMonths.map((month) => ({ month, ...accuracyOf(live.filter((x) => x.month === month)) }));
const byPlantMonth = [];
for (const plantId of [...PLANTS, ALL]) for (const month of pocMonths) byPlantMonth.push({ plantId, month, ...accuracyOf(live.filter((x) => (plantId === ALL || x.plantId === plantId) && x.month === month)) });
const byUom = [...grp((x) => x.uom, live)].map(([uom, l]) => ({ uom, series: new Set(l.map((x) => x.seriesId)).size, ...accuracyOf(l) }));
const byClassUom = [...grp((x) => `${x.demandClass}|${x.uom}`, live)].map(([k, l]) => { const [demandClass, uom] = k.split("|"); return { demandClass, uom, ...accuracyOf(l) }; });
const cfRef = acc(live.map((x) => ({ actual: x.actual, predicted: Math.max(0, cfPoc.get(`${x.seriesId}|${x.month}`) ?? 0) }))); // reference only: never used to choose
const overall = acc(live), total3 = accuracyOf(live);
const overallEA = acc(live.filter((x) => x.uom === "EA"));

// ---- adjustment accuracy before/after
const adjLive = adj.filter((a) => a.demandClass !== "dead");
const accAdj = (list) => ({ before: r(acc(list.map((a) => ({ actual: a.actual, predicted: a.original })))), after: r(acc(list.map((a) => ({ actual: a.actual, predicted: a.adjusted })))) });
const adjByClass = [...grp((a) => a.demandClass, adjLive)].map(([demandClass, l]) => ({ demandClass, ...accAdj(l) }));
const adjByPlant = [...PLANTS, ALL].map((plantId) => ({ plantId, ...accAdj(plantId === ALL ? adjLive : adjLive.filter((a) => a.plantId === plantId)) }));
const adjByMonth = pocMonths.map((month) => ({ month, ...accAdj(adjLive.filter((a) => a.month === month)) }));
const adjByUom = [...grp((a) => a.uom, adjLive)].map(([uom, l]) => ({ uom, ...accAdj(l) }));
const adjByClassUom = [...grp((a) => `${a.demandClass}|${a.uom}`, adjLive)].map(([k, l]) => { const [demandClass, uom] = k.split("|"); return { demandClass, uom, ...accAdj(l) }; });
const adjByPlantMonth = [...PLANTS, ALL].flatMap((plantId) => pocMonths.map((month) => ({ plantId, month, ...accAdj(adjLive.filter((a) => (plantId === ALL || a.plantId === plantId) && a.month === month)) })));
const trig = adjLive.filter((a) => a.triggered);
const adjSeries = new Set(trig.map((a) => a.seriesId));
const adjOverall = accAdj(adjLive);
// ---- series that cause the Oct-Dec 2025 error (absolute error of the champion forecast, before the adjustment)
const errBySeries = [...grp((x) => x.seriesId, live)].map(([seriesId, l]) => { const a = adjLive.filter((x) => x.seriesId === seriesId); return { seriesId, uom: l[0].uom, demandClass: l[0].demandClass, method: l[0].method, actual: r(sum(l.map((x) => x.actual)), 1), predicted: r(sum(l.map((x) => x.predicted)), 1), absError: r(sum(l.map((x) => Math.abs(x.predicted - x.actual))), 1), absErrorAfterAdjustment: r(sum(a.map((x) => Math.abs(x.adjusted - x.actual))), 1) }; }).sort((x, y) => y.absError - x.absError);
const totalAbsErr = sum(errBySeries.map((x) => x.absError));
const errorDrivers = errBySeries.slice(0, 12).map((x) => ({ ...x, shareOfTotalError: r(x.absError / totalAbsErr, 4) }));
const driverTop = errBySeries.slice(0, 8);
const accWithout = (excl) => { const l = live.filter((x) => !excl.includes(x.seriesId)); return acc(l); };
const accExclTop = { excludedSeries: driverTop.map((x) => x.seriesId), accuracy: r(accWithout(driverTop.map((x) => x.seriesId))) };
// ---- class check at each cutoff for the two named phase-out materials, both plants
const classCheck = ["HZL1000305", "HZL1000258"].flatMap((materialId) => PLANTS.map((plantId) => { const s = series.find((x) => x.materialId === materialId && x.plantId === plantId); if (!s) return { materialId, plantId, note: "series not in the training set" }; const ser = s.months.map((m, i) => ({ month: m, qty: s.vals[i] })); const at = (c) => { const k = classify(ser, c, th); return { demandClass: k.demandClass, reason: k.reason }; }; return { materialId, plantId, uom: s.uom, "2024-12": at("2024-12"), "2025-09": at("2025-09"), "2025-12": at("2025-12"), last6: s.vals.slice(-6) }; }));

// ---- gates
const gates = [];
const selBySeries = grp((x) => x.s.id, selRows);
const sel12 = [];
for (const [id, l] of selBySeries) {
  const s = l[0].s;
  if (s.clsPoc === "declining" || s.clsSel === "declining") continue;
  const a = sum(l.map((x) => x.actual)), p = sum(l.map((x) => x.predicted));
  const ratio = a > 0 ? p / a : p > 0 ? Infinity : 1;
  if (ratio < 0.5 || ratio > 2) sel12.push({ id, uom: s.uom, cls: s.clsPoc, actual: a, predicted: p, ratio });
}
for (const g of sel12.sort((a, b) => (a.id < b.id ? -1 : 1))) gates.push(`Selection window ${SEL.from}..${SEL.to}: ${g.id} (${g.cls}, ${g.uom}) champion predicted ${r(g.predicted, 1)} vs actual ${r(g.actual, 1)} = ${Number.isFinite(g.ratio) ? r(g.ratio, 2) + "x" : "actual 0"} (outside 0.5x-2x).`);
for (const c of byClass.filter((c) => (c.demandClass === "smooth" || c.demandClass === "erratic") && c.accuracy != null && c.accuracy < CLASS_FLOOR))
  gates.push(`Class ${c.demandClass} Oct-Dec 2025 accuracy ${r(c.accuracy * 100, 1)}% is below the ${CLASS_FLOOR * 100}%* class floor (HZL to confirm).`);
for (const u of byUom.filter((u) => u.accuracy != null && u.accuracy < CLASS_FLOOR)) gates.push(`Unit ${u.uom}: Oct-Dec 2025 accuracy ${r(u.accuracy * 100, 1)}% (${u.series} series) is below the ${CLASS_FLOOR * 100}%* floor; the smooth class mixes EA, SET and L.`);
for (const c of byClass.filter((c) => c.accuracy == null)) gates.push(`Class ${c.demandClass}: accuracy is undefined because actual consumption Oct-Dec 2025 is 0 (${r(c.absError, 1)} predicted).`);
if (overall != null && overall < TARGET) gates.push(`Overall Oct-Dec 2025 accuracy ${r(overall * 100, 1)}% is below the ${TARGET * 100}% SOW target.`);
for (const c of byClass) if (c.accuracy != null && c.accuracy < 0) gates.push(`Class ${c.demandClass}: accuracy ${r(c.accuracy * 100, 1)}% is negative (absolute error exceeds total actual; actual consumption is near zero or the series fell sharply).`);
const mixed = "Class and overall ratios add absolute errors and actuals across EA, L and SET (a unit-mixed score); the per-unit accuracy (accuracy.byUom) is the figure to read as a quantity accuracy.";

// ---- coverage of the intervals on the poc months
const cover = live.filter((x) => x.actual >= x.lower && x.actual <= x.upper).length / live.length;

// ---- leaderboards read from get_experiment in this run
const leaderboard = [
  ["poc3", "Naive", 0.120087], ["poc3", "ETS", 0.133907], ["poc3", "Theta", 0.136038],
  ["plan12", "WeightedEnsemble", 0.040155], ["plan12", "ETS", 0.045348], ["plan12", "Theta", 0.065529],
].map(([experiment, model, metric]) => ({ experiment, model, metric }));

const note = `Backtest on held-out months, not a forecast of future months. Oct-Dec 2025 predictions come from each demand class's champion (chosen on ${SEL.from}..${SEL.to} only): smooth ${method.smooth}, intermittent ${method.intermittent}, declining ${method.declining}; baselines use history to 2025-09. Dead series are forecast 0. Accuracy = 1 - sum|predicted - actual| / sum actual on series-months; All Plants is the sum of the plants. ${mixed} Intervals: point x the 10th and 90th percentile of actual / predicted for the class on ${SEL.from}..${SEL.to}, widened to contain the point and capped at 5x the series' largest historic month (classes with fewer than 30 ratios use the pooled ratio of all classes; cap applied to ${live.filter((x) => x.capped).length} series-months); Context Flow quantiles are not used. Interval coverage on Oct-Dec 2025: ${r(cover * 100, 1)}%.`;

const holdout = {
  simulated: true, label: LABEL, asOf: "2025-12-31",
  source: { script: "scripts/t2-holdout.mjs", experiments: EXP, trainingAssetId: "6b1ceb11aab5ca26541842dd", note: "predictions are baselines computed by script from the Neon training sync; Context Flow plan12 holdout supplies the selection-window comparison" },
  kind: "backtest", granularity: "month", note,
  experimentIds: EXP,
  selectionWindow: SEL, pocWindow: POC,
  champions: champ.table.map((t) => ({ demandClass: t.demandClass, method: t.champion, series: t.series, pocSeries: new Set(live.filter((x) => x.demandClass === t.demandClass).map((x) => x.seriesId)).size, wape: t.wape })),
  accuracy: { definition: "1 - sum|predicted - actual| / sum actual over series-months; All Plants from summed totals", target: TARGET, overall: r(overall), overallEA: r(overallEA), total3Months: total3, byClass, byPlant, byMonth, byPlantMonth, byUom, byClassUom, intervalCoverage: r(cover), errorDrivers, accuracyExcludingTopErrorSeries: accExclTop, classCheck, contextFlowPoc3Reference: { accuracy: r(cfRef), note: "Context Flow poc3 experiment mean forecast on the same Oct-Dec 2025 series-months (best model Naive). Reference only: the champion per class is chosen on Jan-Sep 2025, never on this window." } },
  gates,
  leaderboard,
  byPlantMonth: PLANTS.flatMap((plantId) => [...grp((x) => `${x.month}|${x.uom}`, live.filter((x) => x.plantId === plantId))].sort().map(([k, l]) => { const [month, uom] = k.split("|"); return { plantId, month, uom, actual: r(sum(l.map((x) => x.actual)), 3), predicted: r(sum(l.map((x) => x.predicted)), 3) }; })),
  series: rows.map((x) => ({ seriesId: x.seriesId, materialId: x.materialId, plantId: x.plantId, uom: x.uom, materialGroup: x.materialGroup, materialType: x.materialType, criticality: x.criticality, demandClass: x.demandClass, method: x.method, month: x.month, actual: r(x.actual, 3), predicted: r(x.predicted, 3), lower: r(x.lower, 3), upper: r(x.upper, 3) })),
};
const adjustment = {
  simulated: true, label: LABEL, asOf: "2025-12-31",
  source: { script: "scripts/t2-holdout.mjs", experiments: EXP },
  rule: `After each actual month, if |actual / forecast in force - 1| > ${ADJ_PCT * 100}%* (HZL to confirm), scale the series' remaining months by actual / forecast (clipped 0.5-2). Applied to the Oct-Dec 2025 backtest; the same rule is the monthly operating rule for 2026. Series with a forecast of 0 are not adjusted. deviationPct is against the forecast in force that month (month 1 = original); adjusted = forecast in force.`,
  thresholdPct: ADJ_PCT * 100,
  accuracy: { before: adjOverall.before, after: adjOverall.after, byClass: adjByClass, byPlant: adjByPlant, byMonth: adjByMonth, byUom: adjByUom, byClassUom: adjByClassUom, byPlantMonth: adjByPlantMonth, triggeredSeriesMonths: trig.length, adjustedSeries: adjSeries.size },
  rows: adj.map(({ demandClass, ...x }) => x),
};
writeFileSync(`${OUT}/forecast_holdout.json`, JSON.stringify(holdout));
writeFileSync(`${OUT}/forecast_adjustment.json`, JSON.stringify(adjustment));
const summary = { generatedAt, errorDrivers, accExclTop, classCheck, adjByUom, adjByClassUom, adjByPlantMonth, selectionRatios: q, overall: r(overall), overallEA: r(overallEA), byClass, byPlant, byMonth, byUom, byClassUom, adj: adjustment.accuracy, gates, cover: r(cover), cfRef: r(cfRef), capped: live.filter((x) => x.capped).length, seriesLive: new Set(live.map((x) => x.seriesId)).size, classPoc: Object.fromEntries([...grp((x) => x.demandClass, rows)].map(([k, l]) => [k, new Set(l.map((x) => x.seriesId)).size])) };
writeFileSync(`${T}/holdout_summary.json`, JSON.stringify(summary, null, 1) + "\n");
console.log(JSON.stringify(summary, null, 1));

// ---- manifest: forecast block and files entries (forecast.json / requirement_forecast.json come in later steps)
const man = JSON.parse(readFileSync(`${OUT}/manifest.json`, "utf8"));
const own = (body) => (Array.isArray(body.rows) ? body.rows.length : Object.values(body).filter(Array.isArray).reduce((s, a) => s + a.length, 0));
const entry = (name, body) => ({ name, rows: own(body), generatedAt, simulated: true, label: LABEL, source: { script: "scripts/t2-holdout.mjs" }, builtBy: "scripts/t2-holdout.mjs" });
const tail = man.files.filter((f) => f.name === "SCHEMA.md");
const keep = man.files.filter((f) => f.name !== "SCHEMA.md" && f.name !== "forecast_holdout.json" && f.name !== "forecast_adjustment.json");
man.files = [...keep, entry("forecast_holdout.json", holdout), entry("forecast_adjustment.json", adjustment), ...tail];
man.generatedAt = generatedAt;
man.status = "T1 contract v5 data plus T2 step 3: Oct-Dec 2025 holdout scored, auto-adjustment and intervals published. forecast.json (2026) and requirement_forecast.json are still to come, so forecast.available is false.";
man.forecast = {
  experimentIds: EXP, granularity: "month", preset: "balanced", knownCovariateColumns: ["shutdown_days", "planned_maintenance_qty", "season_index"],
  futureAssetId: null, bestModel: "poc3 Naive; plan12 WeightedEnsemble", metric: { name: "WAPE", value: 0.040155 },
  champions: champ.table.map((t) => ({ demandClass: t.demandClass, method: t.champion })),
  pocAccuracy: r(overall), verdict: "not met", verdictReasons: gates, forecastAssetId: null, forecastFrom: null, forecastTo: null,
  available: false, reason: "The 2026 forecast is not run yet (T2 step 4); only the Oct-Dec 2025 backtest is published.",
};
writeFileSync(`${OUT}/manifest.json`, JSON.stringify(man, null, 2) + "\n");
console.error(`manifest updated: ${man.files.length} files`);
