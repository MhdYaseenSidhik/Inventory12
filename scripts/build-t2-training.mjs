// T2 step 1: monthly training set checks, demand classes and config thresholds. Simulated data only.
// Usage: node scripts/build-t2-training.mjs <training.csv from the sync> <reconcile.json>
// Reads the CSV of the Context Flow sync (see SYNC below), checks it like a spine (series x months, no gaps),
// reconciles it with an independent query over the raw movement partitions, assigns a demand class per series
// at three cutoffs (poc3, plan12 and full history) with thresholds from public/data/config.json, and writes
// data/intermediate/t2/. Quantities stay per unit of measure (EA, L, SET) and are never summed across units.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { join } from "node:path";

const INP = process.argv[2] || "/tmp/t2/training.csv";
const REC = process.argv[3] || "/tmp/t2/reconcile.json";
const OUT = process.env.OUT_DIR || "data/intermediate/t2";
const CONFIG = process.env.CONFIG || "public/data/config.json";

export const SYNC = {
  integrationId: "6b1c57ecd15d95afbf8a7929",
  syncId: "fa4fc674-13b6-4f13-b819-870ad1840890",
  assetId: "6b1ce94baab5ca26541842dc",
  name: "t2-training-monthly-20261212-1157",
  sqlFile: "scripts/sql/t2_training_monthly.sql",
};
const CUTOFFS = { poc3: "2025-09", plan12: "2024-12", full: "2025-12" };

// ---------- pure helpers (exported for tests) ----------
export const monthsBetween = (a, b) => {
  const [ya, ma] = a.split("-").map(Number), [yb, mb] = b.split("-").map(Number);
  return (yb - ya) * 12 + (mb - ma);
};
const mean = (x) => x.reduce((s, v) => s + v, 0) / x.length;
const round = (x, d = 4) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);

/**
 * Demand class from monthly values up to and including `cutoff` (YYYY-MM). `series` = [{month, qty}] sorted.
 * Order: dead, new, declining, then smooth / erratic / intermittent / lumpy by ADI and CV2.
 */
export function classify(series, cutoff, th) {
  const s = series.filter((r) => r.month <= cutoff);
  const vals = s.map((r) => r.qty);
  const n = vals.length;
  const last12 = vals.slice(-12).reduce((a, b) => a + b, 0);
  const firstIdx = vals.findIndex((v) => v !== 0);
  const historyMonths = firstIdx < 0 ? 0 : n - firstIdx;
  const nz = vals.filter((v) => v > 0);
  const m = { months: n, historyMonths, last12Total: last12, nonZeroMonths: nz.length, adi: null, cv2: null, last6: null, prior6: null };
  if (last12 <= 0) return { demandClass: "dead", reason: `no net consumption in the last ${th.deadMonthsWithoutConsumption.value} months to ${cutoff}`, ...m };
  if (historyMonths < th.newMonthsOfHistory.value) return { demandClass: "new", reason: `${historyMonths} months of history, fewer than ${th.newMonthsOfHistory.value}`, ...m };
  const last6 = vals.slice(-6).reduce((a, b) => a + b, 0);
  const prior6 = vals.slice(-18, -12).reduce((a, b) => a + b, 0);
  m.last6 = last6; m.prior6 = prior6;
  // Phase-out check (S-7): the latest 1-3 months against the trailing-12-month average. Only for regular series
  // (at least phaseOutMinActiveMonths of the 9 months before the latest 3 are above the phase-out level): for an
  // intermittent or erratic series a zero or low month is normal. All thresholds are assumed values, HZL to confirm.
  const t12avg = last12 / 12;
  const recent = Math.max(1, th.phaseOutRecentMonths?.value ?? 3);
  const regular = vals.slice(-12, -recent).filter((v) => v > (th.phaseOutRatio?.value ?? 0.3) * t12avg).length >= (th.phaseOutMinActiveMonths?.value ?? 6);
  if (th.phaseOutRatio && regular) {
    const mean = (k) => vals.slice(-k).reduce((a, b) => a + b, 0) / k;
    const ks = Array.from({ length: recent }, (_, i) => i + 1);
    m.t12Avg = round(t12avg, 2);
    if (mean(recent) === 0) return { demandClass: "dead", reason: `no consumption in the latest ${recent} months to ${cutoff} after regular use (trailing-12 average ${round(t12avg, 0)})`, ...m };
    const k = ks.find((j) => mean(j) <= th.phaseOutRatio.value * t12avg);
    if (k) return { demandClass: "declining", reason: `phase-out: the latest ${k} month${k > 1 ? "s" : ""} average ${round(mean(k), 0)}, at most ${th.phaseOutRatio.value * 100}% of the trailing-12-month average ${round(t12avg, 0)}`, ...m };
    if (th.sustainedDeclineRatio && mean(recent) <= th.sustainedDeclineRatio.value * t12avg) {
      return { demandClass: "declining", reason: `sustained fall: the latest ${recent} months average ${round(mean(recent), 0)}, at most ${th.sustainedDeclineRatio.value * 100}% of the trailing-12-month average ${round(t12avg, 0)}`, ...m };
    }
  }
  if (prior6 > 0 && last6 < (th.decliningRatio.value) * prior6) {
    return { demandClass: "declining", reason: `last 6 months ${round(last6, 0)} is ${round((last6 / prior6) * 100, 1)}% of the same 6 months a year earlier (< ${th.decliningRatio.value * 100}%)`, ...m };
  }
  const adi = historyMonths / nz.length;
  const mu = mean(nz);
  const cv2 = nz.length > 1 && mu > 0 ? mean(nz.map((v) => (v - mu) ** 2)) / mu ** 2 : 0;
  m.adi = round(adi); m.cv2 = round(cv2);
  const a = adi < th.adiCutoff.value, c = cv2 < th.cv2Cutoff.value;
  const demandClass = a && c ? "smooth" : a ? "erratic" : c ? "intermittent" : "lumpy";
  return { demandClass, reason: `ADI ${m.adi} (${a ? "<" : ">="} ${th.adiCutoff.value}), CV2 ${m.cv2} (${c ? "<" : ">="} ${th.cv2Cutoff.value})`, ...m };
}

export function parseCsv(text) {
  const lines = text.replace(/\r/g, "").trim().split("\n");
  const h = lines[0].split(",");
  return lines.slice(1).map((l) => Object.fromEntries(l.split(",").map((v, i) => [h[i], v])));
}

// ---------- config thresholds (assumed values marked *) ----------
const A = "* (assumed, HZL to confirm)";
export const DEMAND_THRESHOLDS = {
  deadMonthsWithoutConsumption: { value: 12, status: A },
  newMonthsOfHistory: { value: 25, status: A },
  decliningRatio: { value: 0.5, status: A },
  phaseOutRatio: { value: 0.3, status: A }, // latest 1-3 months at or below this share of the trailing-12-month average = declining (dead when 0)
  phaseOutRecentMonths: { value: 3, status: A },
  phaseOutMinActiveMonths: { value: 6, status: A }, // regular series: at least this many of the 9 months before the latest 3 are above phaseOutRatio x the trailing-12 average
  sustainedDeclineRatio: { value: 0.65, status: A }, // latest 3 months mean at or below this share of the trailing-12-month average = declining
  adiCutoff: { value: 1.32, status: A },
  cv2Cutoff: { value: 0.49, status: A },
  forecastHorizonMonths: { value: [3, 6, 12], status: "SOW" },
};

function main() {
  const cfg = JSON.parse(readFileSync(CONFIG, "utf8"));
  cfg.thresholds.demandClass = DEMAND_THRESHOLDS;
  writeFileSync(CONFIG, JSON.stringify(cfg, null, 2) + "\n");
  const th = cfg.thresholds.demandClass;

  const rows = parseCsv(readFileSync(INP, "utf8")).map((r) => ({
    ...r, ym: r.ds.slice(0, 7), qty: Number(r.net_consumption), sd: Number(r.shutdown_days), pm: Number(r.planned_maintenance_qty), si: Number(r.season_index),
  }));
  const by = new Map();
  for (const r of rows) { if (!by.has(r.series_id)) by.set(r.series_id, []); by.get(r.series_id).push(r); }
  const months = [...new Set(rows.map((r) => r.ym))].sort();
  const first = months[0], last = months[months.length - 1];

  // ---- spine checks (6a) ----
  const checks = { source: SYNC, rows: rows.length, series: by.size, months: months.length, firstMonth: first, lastMonth: last };
  const problems = [];
  if (monthsBetween(first, last) + 1 !== months.length) problems.push("months are not consecutive");
  if (rows.length !== by.size * months.length) problems.push(`rows ${rows.length} != series x months ${by.size * months.length}`);
  for (const [id, rs] of by) {
    if (new Set(rs.map((r) => r.ym)).size !== rs.length) problems.push(`${id}: a month appears twice`);
    if (rs.length !== months.length) problems.push(`${id}: ${rs.length} months`);
    if (rs.some((r) => r.plant_id !== rs[0].plant_id || r.uom !== rs[0].uom)) problems.push(`${id}: plant or uom changes`);
  }
  if (rows.some((r) => !/^HZL_DEMO_0[12]$/.test(r.plant_id))) problems.push("plant outside HZL_DEMO_01/02");
  if (rows.some((r) => !["ZSPR", "ZSPN"].includes(r.material_type))) problems.push("material type outside ZSPR/ZSPN");
  if (!rows.every((r) => Number.isFinite(r.qty) && Number.isFinite(r.sd) && Number.isFinite(r.pm) && Number.isFinite(r.si))) problems.push("non-numeric value");
  const unitsOf = {};
  for (const [, rs] of by) unitsOf[rs[0].uom] = (unitsOf[rs[0].uom] || 0) + 1;
  checks.seriesByUom = unitsOf;

  // ---- reconcile with the independent query over the raw movement partitions ----
  const rec = JSON.parse(readFileSync(REC, "utf8"));
  const perMonth = {};
  for (const r of rows) perMonth[r.ym] = (perMonth[r.ym] || 0) + r.qty;
  const recMonths = Object.keys(rec.monthly);
  let monthlyMismatch = 0;
  for (const m of months) if (Math.abs((perMonth[m] || 0) - (rec.monthly[m] ?? NaN)) > 0.5) monthlyMismatch++;
  if (recMonths.length !== months.length) problems.push("reconcile months differ from the training months");
  const grand = rows.reduce((s, r) => s + r.qty, 0);
  if (monthlyMismatch) problems.push(`${monthlyMismatch} monthly totals differ from the raw movements`);
  if (Math.abs(grand - rec.grandTotal) > 0.5) problems.push(`grand total ${grand} != raw ${rec.grandTotal}`);
  checks.reconcile = { rawQuery: rec.query, monthsChecked: months.length, monthlyMismatches: monthlyMismatch, trainingGrandTotalMixedUom: grand, rawGrandTotal: rec.grandTotal, note: "Grand total mixes EA, L and SET and is used only as a reconciliation figure, never as a business quantity." };
  checks.backcastRowsInSource = rec.backcastRows;
  checks.range = { firstMovementDate: rec.minDate, lastMovementDate: rec.maxDate, lastCompleteMonth: last };
  checks.covariates = {
    shutdownDaysTotal: rows.reduce((s, r) => s + r.sd, 0),
    plannedMaintenanceQtyTotalMixedUom: rows.reduce((s, r) => s + r.pm, 0),
    seasonIndexDefaultedTo1: rows.filter((r) => r.si === 1).length,
    seasonIndexMin: Math.min(...rows.map((r) => r.si)), seasonIndexMax: Math.max(...rows.map((r) => r.si)),
    knownCovariates: ["shutdown_days", "planned_maintenance_qty", "season_index"],
  };
  // fiscal-year view (April-March, FY named by the year it ends); FY2022 and FY2026 are partial in the history
  const fyOf = (ym) => { const [y, m] = ym.split("-").map(Number); return `FY${m >= 4 ? y + 1 : y}`; };
  const fyUom = {};
  for (const r of rows) { const k = `${fyOf(r.ym)}|${r.uom}`; fyUom[k] = (fyUom[k] || 0) + r.qty; }
  checks.fiscalYear = { calendar: "April-March", monthsPerFy: Object.fromEntries([...new Set(months.map(fyOf))].map((f) => [f, months.filter((m) => fyOf(m) === f).length])), netConsumptionByFyAndUom: fyUom };
  checks.negativeMonths = rows.filter((r) => r.qty < 0).length;
  checks.zeroMonths = rows.filter((r) => r.qty === 0).length;
  checks.problems = problems;
  if (problems.length) { console.error(problems.join("\n")); process.exitCode = 1; }

  // ---- demand classes at three cutoffs ----
  const classes = [];
  for (const [id, rs] of by) {
    const ser = rs.map((r) => ({ month: r.ym, qty: r.qty }));
    const o = { seriesId: id, materialId: rs[0].material_id, plantId: rs[0].plant_id, uom: rs[0].uom, materialType: rs[0].material_type, materialGroup: rs[0].material_group, byCutoff: {} };
    for (const [k, cut] of Object.entries(CUTOFFS)) o.byCutoff[k] = { cutoff: cut, ...classify(ser, cut, th) };
    classes.push(o);
  }
  const dist = {};
  for (const [k, cut] of Object.entries(CUTOFFS)) {
    dist[k] = { cutoff: cut };
    for (const c of classes) { const d = c.byCutoff[k].demandClass; dist[k][d] = (dist[k][d] || 0) + 1; }
  }
  checks.demandClassCounts = dist;

  mkdirSync(OUT, { recursive: true });
  copyFileSync(INP, join(OUT, "training_monthly.csv"));
  const label = "Simulated - demo data, not actual company performance and not a claim of realised savings.";
  writeFileSync(join(OUT, "demand_classes.json"), JSON.stringify({
    simulated: true, label, asOf: "2025-12-31",
    method: "Demand class per series at each cutoff using only months up to the cutoff: dead, new, declining, else smooth/erratic/intermittent/lumpy by ADI and CV2 of the non-zero months. Thresholds are read from public/data/config.json (thresholds.demandClass); assumed values are marked * (HZL to confirm). Fiscal year April-March (FY = year the fiscal year ends).",
    thresholds: th, cutoffs: CUTOFFS, source: SYNC, rows: classes,
  }) + "\n");
  writeFileSync(join(OUT, "training_checks.json"), JSON.stringify({ simulated: true, label, ...checks }, null, 2) + "\n");
  console.log(JSON.stringify({ rows: rows.length, series: by.size, months: months.length, problems: problems.length, demandClassCounts: dist }, null, 1));
}

if (process.argv[1] && process.argv[1].endsWith("build-t2-training.mjs")) main();
