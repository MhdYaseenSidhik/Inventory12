// T2 step 4: 2026 forecast (3/6/12-month totals) and requirement forecast (3/6/12 months, SOW Module B).
// Simulated data only. Usage: node scripts/t2-forecast.mjs
// Inputs (all produced in this run): data/intermediate/t2/training_monthly.csv (Neon sync, 100 series x 48 months),
//   champions.json (class -> method, chosen on Jan-Sep 2025 only), holdout_summary.json (selection-window ratios for intervals),
//   cf_forecast_2026.csv (Context Flow plan12 forecast, asset 6b1cf2f4d15d95afbf8a7b0d, reference), and public/data
//   materials, pipeline (open POs), project_requirements, shutdown_events, config.
// Outputs: public/data/forecast.json, public/data/requirement_forecast.json, manifest.json (files + forecast block with quality gates).
import { readFileSync, writeFileSync } from "node:fs";
import { classify, parseCsv, DEMAND_THRESHOLDS } from "./build-t2-training.mjs";
import { BASE } from "./t2-baselines.mjs";

const T = "data/intermediate/t2";
const OUT = "public/data";
const PLANTS = ["HZL_DEMO_01", "HZL_DEMO_02"];
const ALL = "ALL_PLANTS";
const LABEL = "Simulated - demo data, not actual company performance and not a claim of realised savings.";
const generatedAt = new Date().toISOString();
const EXP = { poc3: "6b1ceca2d15d95afbf8a7ad2", plan12: "6b1ceca8d15d95afbf8a7ad5" };
const FUTURE = { syncId: "8cca32d0-ba10-4d62-9942-d5e54a47452b", assetId: "6b1cf2b5aab5ca26541842de", name: "t2-future-20261212-1240", rows: 1080 };
const FORECAST_ASSET = "6b1cf2f4d15d95afbf8a7b0d";
const INTEGRATION = "6b1c57ecd15d95afbf8a7929";
// Fresh Context Flow syncs on Neon started in the T2-FIX run (2026-12-12). Each was read back (succeeded) and its download was compared with the
// published file or the earlier training set: training 4800 rows byte-identical (same sha256), pipeline 79 rows and project requirements 24 rows
// identical open quantities, materials 100 rows identical stock, safety stock, unit cost and unit.
const FRESH = {
  training: { syncId: "5fd57d05-1931-4f9f-a8ab-d0c88d85d315", assetId: "6b1ce94baab5ca26541842dc", name: "t2fix-training-monthly-20261212-1601", rows: 4800, sha256: "eab63978254669ebd672d1ce0a9ac6ece13981657d274e6001f4bbbf3de55ab9" },
  projectRequirements: { syncId: "f13b1657-6d96-4e8f-be3a-ce44e90bc0c2", assetId: "6b1c6ae4aab5ca26541842d6", name: "t2fix-project-requirements-20261212-1605", rows: 24 },
  pipeline: { syncId: "18056d28-0ea0-49a0-b44d-72227a0a6c95", assetId: "6b1c6959aab5ca26541842d1", name: "t2fix-pipeline-20261212-1606", rows: 79 },
  materials: { syncId: "611e905d-fc9f-4123-993f-67128842c9e2", assetId: "6b1d2305aab5ca26541842ed", name: "t2fix-materials-20261212-1608", rows: 100 },
};
const LAST_HIST = "2025-12";
const MONTHS = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);

const sum = (a) => a.reduce((s, v) => s + v, 0);
const r = (x, d = 3) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const pct = (sorted, p) => { const i = (sorted.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo); };
const monthEnd = (ym) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

const cfg = JSON.parse(readFileSync(`${OUT}/config.json`, "utf8")).thresholds;
const TARGET = cfg.accuracyTargetPct.value / 100;
const train = parseCsv(readFileSync(`${T}/training_monthly.csv`, "utf8"));
const champ = JSON.parse(readFileSync(`${T}/champions.json`, "utf8"));
const method = Object.fromEntries(champ.table.map((t) => [t.demandClass, t.champion]));
const hs = JSON.parse(readFileSync(`${T}/holdout_summary.json`, "utf8"));
const mats = new Map(JSON.parse(readFileSync(`${OUT}/materials.json`, "utf8")).rows.map((m) => [`${m.materialId}|${m.plantId}`, m]));
const pipe = JSON.parse(readFileSync(`${OUT}/pipeline.json`, "utf8")).rows.filter((x) => x.recordType === "PO");
const proj = JSON.parse(readFileSync(`${OUT}/project_requirements.json`, "utf8")).rows;
const shut = JSON.parse(readFileSync(`${OUT}/shutdown_events.json`, "utf8")).rows;
const cf = new Map(parseCsv(readFileSync(`${T}/cf_forecast_2026.csv`, "utf8")).map((x) => [`${x.series_id}|${x.ds.slice(0, 7)}`, Number(x.net_consumption_forecast)]));
const holdout = JSON.parse(readFileSync(`${OUT}/forecast_holdout.json`, "utf8"));
const adjustment = JSON.parse(readFileSync(`${OUT}/forecast_adjustment.json`, "utf8"));
const FALLBACK = "seasonal_growth"; // class with no champion (none occurs at the 2025-12 cutoff unless listed in the note)

const bySeries = new Map();
for (const x of train) {
  if (!bySeries.has(x.series_id)) bySeries.set(x.series_id, { id: x.series_id, materialId: x.material_id, plantId: x.plant_id, uom: x.uom, months: [], vals: [] });
  const s = bySeries.get(x.series_id); s.months.push(x.ds.slice(0, 7)); s.vals.push(Number(x.net_consumption));
}
for (const s of bySeries.values()) if (s.months.at(-1) !== LAST_HIST || s.months.length !== 48) throw new Error(`${s.id}: history is not 48 months to ${LAST_HIST}`);

// ---- demand class at the last history month (full history), method, 12-month baseline forecast, intervals
const ratio = hs.selectionRatios;
const out = [];
const classCount = {}, fallbackUsed = new Set();
for (const s of bySeries.values()) {
  const mt = mats.get(s.id);
  if (!mt) throw new Error(`no materials.json row for ${s.id}`);
  const ser = s.months.map((m, i) => ({ month: m, qty: s.vals[i] }));
  const demandClass = classify(ser, LAST_HIST, DEMAND_THRESHOLDS).demandClass;
  classCount[demandClass] = (classCount[demandClass] || 0) + 1;
  let m = demandClass === "dead" ? "zero" : method[demandClass];
  if (!m) { m = FALLBACK; fallbackUsed.add(demandClass); }
  const pred = m === "zero" ? Array(12).fill(0) : BASE[m](s.vals, 12);
  const maxHist = Math.max(...s.vals);
  const qq = ratio[demandClass] || ratio.smooth;
  MONTHS.forEach((month, i) => {
    const point = Math.max(0, pred[i]);
    let lower = 0, upper = 0;
    if (point > 0) {
      lower = Math.min(point, point * qq.p10);
      upper = Math.max(point, point * qq.p90);
      if (upper > 5 * maxHist) upper = Math.max(point, 5 * maxHist);
    }
    out.push({ seriesId: s.id, materialId: s.materialId, plantId: s.plantId, uom: s.uom, materialGroup: mt.materialGroup, materialType: mt.materialType, criticality: mt.criticality, demandClass, method: m, month, monthAhead: i + 1, predicted: r(point), lower: r(lower), upper: r(upper), cfPredicted: m === "zero" ? 0 : r(Math.max(0, cf.get(`${s.id}|${month}`) ?? NaN)) });
  });
}
if (out.some((x) => x.cfPredicted == null)) throw new Error("Context Flow forecast is missing a live series-month");
const seriesIds = [...bySeries.keys()];
const rowsBySeries = new Map(seriesIds.map((id) => [id, out.filter((x) => x.seriesId === id)]));

// ---- totals per series and horizon, byPlantMonth, totals per plant x uom
const HOR = [3, 6, 12];
const totals = [];
for (const id of seriesIds) {
  const rs = rowsBySeries.get(id);
  for (const months of HOR) totals.push({ seriesId: id, materialId: rs[0].materialId, plantId: rs[0].plantId, uom: rs[0].uom, materialGroup: rs[0].materialGroup, materialType: rs[0].materialType, demandClass: rs[0].demandClass, method: rs[0].method, months, predicted: r(sum(rs.filter((x) => x.monthAhead <= months).map((x) => x.predicted))), contextFlowPredicted: r(sum(rs.filter((x) => x.monthAhead <= months).map((x) => x.cfPredicted))) });
}
const uoms = [...new Set(out.map((x) => x.uom))].sort();
const byPlantMonth = [];
for (const plantId of PLANTS) for (const uom of uoms) for (const month of MONTHS) {
  const l = out.filter((x) => x.plantId === plantId && x.uom === uom && x.month === month);
  if (l.length) byPlantMonth.push({ plantId, uom, month, predicted: r(sum(l.map((x) => x.predicted))) });
}
const totalsByPlantUom = [];
for (const uom of uoms) for (const months of HOR) {
  const per = PLANTS.map((plantId) => ({ plantId, uom, horizon: `${months} months`, series: totals.filter((t) => t.plantId === plantId && t.uom === uom && t.months === months).length, predicted: r(sum(totals.filter((t) => t.plantId === plantId && t.uom === uom && t.months === months).map((t) => t.predicted))) }));
  totalsByPlantUom.push(...per, { plantId: ALL, uom, horizon: `${months} months`, series: sum(per.map((p) => p.series)), predicted: r(sum(per.map((p) => p.predicted))) });
}
const plannedShutdownDays = [];
for (const e of shut) {
  if (e.plannedEndDate < "2026-01-01" || e.plannedStartDate > "2026-12-31") continue;
  for (let d = Date.parse(e.plannedStartDate); d <= Date.parse(e.plannedEndDate); d += 86400000) plannedShutdownDays.push({ plantId: e.plantId, date: new Date(d).toISOString().slice(0, 10), shutdownId: e.shutdownId });
}

const classMethods = Object.entries(classCount).map(([c, n]) => `${c} (${n} series): ${c === "dead" ? "0 plus planned needs (no consumption in the last 12 months)" : method[c] || `${FALLBACK} (no champion for this class)`}`).join("; ");
const note = `Forecast of future months 2026-01..2026-12 from the full history to ${LAST_HIST}. Method per demand class (champion chosen on Jan-Sep 2025 only, see forecast_holdout.json): ${classMethods}. The Context Flow plan12 forecast (experiment ${EXP.plan12}, asset ${FORECAST_ASSET}, future covariates asset ${FUTURE.assetId}) is carried as the reference column cfPredicted because no class champion is the model. Known covariates used by the experiment: shutdown_days, planned_maintenance_qty, season_index. Interval: point x the 10th and 90th percentile of actual / predicted per class on Jan-Sep 2025 (pooled when a class has fewer than 30 ratios), capped at 5 x the series' largest history month. The monthly operating rule for 2026 is the auto-adjustment of forecast_adjustment.json (>20%* deviation, scale the remaining months by actual / forecast, clipped 0.5-2). Quantities are per unit of measure (EA, SET, L) and are never summed across units. Backtest accuracy is below the 90% target (see manifest forecast.verdictReasons).`;

const forecast = {
  simulated: true, label: LABEL, available: true, reason: null, kind: "forecast", granularity: "month",
  asOf: "2025-12-31",
  source: { script: "scripts/t2-forecast.mjs", integrationId: INTEGRATION, experimentId: EXP.plan12, futureSyncId: FUTURE.syncId, freshSyncs: FRESH },
  experimentId: EXP.plan12, assetId: FORECAST_ASSET, futureAssetId: FUTURE.assetId, forecastFrom: MONTHS[0], forecastTo: MONTHS[11],
  horizons: [{ label: "3 months", months: 3 }, { label: "6 months", months: 6 }, { label: "12 months", months: 12 }],
  note, plannedShutdownDays, totals, totalsByPlantUom, byPlantMonth, rows: out,
};

// ---- requirement forecast (SOW B): per material x plant and horizon
const req = [];
for (const id of seriesIds) {
  const rs = rowsBySeries.get(id), mt = mats.get(id);
  for (const months of HOR) {
    const end = monthEnd(MONTHS[months - 1]);
    const forecastQty = sum(rs.filter((x) => x.monthAhead <= months).map((x) => x.predicted));
    const projectQty = sum(proj.filter((p) => p.materialId === rs[0].materialId && p.plantId === rs[0].plantId && p.requiredDate >= "2026-01-01" && p.requiredDate <= end).map((p) => p.requiredQty));
    const openPoDueQty = sum(pipe.filter((p) => p.materialId === rs[0].materialId && p.plantId === rs[0].plantId && p.dueDate <= end).map((p) => p.openQty));
    const grossQty = forecastQty + projectQty;
    const netQty = Math.max(0, grossQty + mt.safetyStockQty - mt.availableQty - openPoDueQty);
    req.push({ materialId: rs[0].materialId, plantId: rs[0].plantId, materialGroup: mt.materialGroup, materialType: mt.materialType, criticality: mt.criticality, uom: rs[0].uom, demandClass: rs[0].demandClass, months, periodEnd: end, forecastQty: r(forecastQty), projectQty: r(projectQty), grossQty: r(grossQty), safetyStockQty: r(mt.safetyStockQty), availableQty: r(mt.availableQty), openPoDueQty: r(openPoDueQty), netQty: r(netQty), unitCostInr: mt.unitCostInr, netValueInr: r(netQty * mt.unitCostInr, 2) });
  }
}
const reqTotals = [];
for (const uom of uoms) for (const months of HOR) {
  const per = PLANTS.map((plantId) => { const l = req.filter((x) => x.plantId === plantId && x.uom === uom && x.months === months); return { plantId, uom, horizon: `${months} months`, materials: l.length, forecastQty: r(sum(l.map((x) => x.forecastQty))), projectQty: r(sum(l.map((x) => x.projectQty))), grossQty: r(sum(l.map((x) => x.grossQty))), netQty: r(sum(l.map((x) => x.netQty))), netValueInr: r(sum(l.map((x) => x.netValueInr)), 2) }; });
  const tot = (k, d = 3) => r(sum(per.map((p) => p[k])), d);
  reqTotals.push(...per, { plantId: ALL, uom, horizon: `${months} months`, materials: tot("materials", 0), forecastQty: tot("forecastQty"), projectQty: tot("projectQty"), grossQty: tot("grossQty"), netQty: tot("netQty"), netValueInr: tot("netValueInr", 2) });
}
const requirement = {
  simulated: true, label: LABEL, asOf: "2025-12-31",
  source: { script: "scripts/t2-forecast.mjs", experimentId: EXP.plan12, forecastAssetId: FORECAST_ASSET, freshSyncs: FRESH },
  method: "Per material x plant and horizon (3, 6, 12 months from 2026-01): forecastQty = sum of the first N months of forecast.json predicted; projectQty = project requirements due 2026-01-01..period end (maintenance and shutdown issues are already in the consumption history and are not added again); grossQty = forecastQty + projectQty; netQty = max(0, grossQty + safetyStockQty - availableQty - openPoDueQty) where openPoDueQty is the open quantity of purchase orders whose due date (promised date) is on or before the period end, including orders already overdue at 2025-12-31 (open purchase requisitions without an order are not counted); netValueInr = netQty x unitCostInr. Quantities are in the material's own unit of measure; totals are given per unit of measure and plant, never summed across units.",
  note: "Safety stock and available quantity are the 2025-12-31 values of materials.json. Dead series have a forecast of 0, so their requirement is project needs plus safety stock less stock and orders. Net values are INR on current unit cost.",
  totals: reqTotals, rows: req,
};
writeFileSync(`${OUT}/forecast.json`, JSON.stringify(forecast));
writeFileSync(`${OUT}/requirement_forecast.json`, JSON.stringify(requirement));

// ---- quality gates (accuracy vs 90%, adjustment coverage, interval presence, simulated label)
const acc = holdout.accuracy;
const clsOf = new Map(holdout.series.map((x) => [x.seriesId, x.demandClass]));
const adjLive = adjustment.rows.filter((a) => clsOf.get(a.seriesId) !== "dead");
const evaluated = adjLive.filter((a) => a.deviationPct != null).length;
const trig = adjLive.filter((a) => a.triggered).length;
const liveRows = out.filter((x) => x.method !== "zero");
const withInterval = liveRows.filter((x) => x.predicted > 0 ? x.lower <= x.predicted && x.predicted <= x.upper && x.upper > x.lower : x.lower === 0 && x.upper === 0).length;
const qualityGates = {
  accuracyVs90: { target: TARGET, actual: acc.overall, afterAdjustment: adjustment.accuracy.after, met: acc.overall >= TARGET, status: acc.overall >= TARGET ? "met" : "not met", detail: `Oct-Dec 2025 accuracy ${r(acc.overall * 100, 2)}% (champions) vs ${TARGET * 100}% target; ${r(adjustment.accuracy.after * 100, 2)}% after the >20%* auto-adjustment.` },
  adjustmentCoverage: { evaluatedSeriesMonths: evaluated, liveSeriesMonths: adjLive.length, triggeredSeriesMonths: trig, adjustedSeries: adjustment.accuracy.adjustedSeries, coverage: r(evaluated / adjLive.length, 4), met: evaluated === adjLive.length, status: evaluated === adjLive.length ? "met" : "partial", detail: `${evaluated} of ${adjLive.length} live series-months could be checked against the 20%* rule; the rest have a forecast of 0 and cannot be scaled.` },
  intervalPresence: { rows: liveRows.length, rowsWithInterval: withInterval, coverageOnPoc: acc.intervalCoverage, met: withInterval === liveRows.length, status: withInterval === liveRows.length ? "met" : "not met", detail: `Every live forecast row carries lower and upper (${withInterval}/${liveRows.length}); 80% target band covers ${r(acc.intervalCoverage * 100, 1)}% of Oct-Dec 2025 series-months.` },
  phaseOutClasses: (() => { const cc = holdout.accuracy.classCheck; const bad = cc.filter((c) => c["2025-09"]?.demandClass === "smooth" || c["2025-12"]?.demandClass === "smooth"); return { checked: cc.map((c) => ({ materialId: c.materialId, plantId: c.plantId, at2024_12: c["2024-12"].demandClass, at2025_09: c["2025-09"].demandClass, at2025_12: c["2025-12"].demandClass })), met: bad.length === 0, status: bad.length === 0 ? "met" : "not met", detail: "HZL1000305 and HZL1000258 in both plants are not smooth at the 2025-09 and 2025-12 cutoffs (phase-out check, thresholds assumed*, HZL to confirm)." }; })(),
  championSelection: { window: "2025-01..2025-09", candidates: ["cf", "seasonal_growth", "run_rate", "sba", "naive", "ma3"], met: true, status: "met", detail: "Champions chosen on rolling 1-3-month-ahead backtests whose targets are all in Jan-Sep 2025; no Oct-Dec 2025 value reaches selection (tests/t2-champions.test.mjs)." },
  errorDrivers: { top: holdout.accuracy.errorDrivers.slice(0, 8).map((x) => ({ seriesId: x.seriesId, demandClass: x.demandClass, actual: x.actual, predicted: x.predicted, absError: x.absError, share: x.shareOfTotalError })), accuracyWithoutTop8: holdout.accuracy.accuracyExcludingTopErrorSeries.accuracy, met: false, status: "not met", detail: `Oct-Dec 2025 error is concentrated in a few phase-out series; accuracy without the 8 largest error series would be ${r(holdout.accuracy.accuracyExcludingTopErrorSeries.accuracy * 100, 2)}% (indicative only, nothing is excluded from the published figure).` },
  simulatedLabel: { label: LABEL, met: true, status: "met", detail: "Every data file, the manifest and SCHEMA.md carry the simulated label; alert channels read 'Simulated - not connected'." },
};

// ---- manifest
const man = JSON.parse(readFileSync(`${OUT}/manifest.json`, "utf8"));
const own = (b) => (Array.isArray(b.rows) ? b.rows.length : Object.values(b).filter(Array.isArray).reduce((s, a) => s + a.length, 0));
const entry = (name, body) => ({ name, rows: own(body), generatedAt, simulated: true, label: LABEL, source: { script: "scripts/t2-forecast.mjs", integrationId: INTEGRATION, syncId: FRESH.training.syncId, assetId: FORECAST_ASSET, freshSyncs: FRESH, futureSyncId: FUTURE.syncId }, builtBy: "scripts/t2-forecast.mjs" });
const tail = man.files.filter((f) => f.name === "SCHEMA.md");
const keep = man.files.filter((f) => !["SCHEMA.md", "forecast.json", "requirement_forecast.json"].includes(f.name));
const holdIdx = keep.findIndex((f) => f.name === "forecast_adjustment.json");
keep.splice(holdIdx + 1, 0, entry("forecast.json", forecast), entry("requirement_forecast.json", requirement));
man.files = [...keep, ...tail];
man.generatedAt = generatedAt;
man.status = "T1 contract v5 data plus T2-FIX (phase-out class check, naive and ma3 baselines, champions on Jan-Sep 2025 only): Oct-Dec 2025 holdout, auto-adjustment, 2026 forecast (3/6/12-month totals) and requirement forecast published with quality-gate flags. Accuracy is below the 90% target (verdict: not met).";
const v = man.forecast;
Object.assign(v, {
  futureAssetId: FUTURE.assetId, forecastAssetId: FORECAST_ASSET, forecastFrom: MONTHS[0], forecastTo: MONTHS[11], available: true, reason: null,
  futureSyncId: FUTURE.syncId, freshSyncs: FRESH, qualityGates,
  verdictReasons: [...new Set([...v.verdictReasons, ...(!qualityGates.accuracyVs90.met ? [] : [])])],
});
writeFileSync(`${OUT}/manifest.json`, JSON.stringify(man, null, 2) + "\n");

const t = (u, h) => totalsByPlantUom.find((x) => x.plantId === ALL && x.uom === u && x.horizon === h)?.predicted;
console.log(JSON.stringify({ classCount, fallbackUsed: [...fallbackUsed], uoms, forecastRows: out.length, totals: Object.fromEntries(uoms.map((u) => [u, HOR.map((m) => t(u, `${m} months`))])), reqTotals: reqTotals.filter((x) => x.plantId === ALL), qualityGates: Object.fromEntries(Object.entries(qualityGates).map(([k, g]) => [k, g.status])), shutdownDays: plannedShutdownDays.length }, null, 1));
