// T2 step 2: baselines (seasonal_growth, run_rate, sba) and champion per demand class on Jan-Sep 2025 only.
// Simulated data only. Usage:
//   node scripts/t2-baselines.mjs <experiment training csv> <plan12 forecast-evaluation csv> [outDir]
// The training csv is the monthly set the experiments were trained on (asset in data/intermediate/t2/experiments.json).
// Baselines use only months up to their cutoff: plan12 cutoff 2024-12 (selection, scored Jan-Sep 2025) and
// poc3 cutoff 2025-09 (accuracy, scored Oct-Dec 2025; computed here but never used to choose). Classes come from
// data/intermediate/t2/demand_classes.json at the plan12 cutoff (2024-12), so selection sees no 2025 data.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { classify, parseCsv, DEMAND_THRESHOLDS } from "./build-t2-training.mjs";

const TRAIN = process.argv[2] || "data/intermediate/t2/experiment_training_monthly.csv";
const CFEVAL = process.argv[3] || "";
const OUT = process.argv[4] || "data/intermediate/t2";

export const SELECTION = { from: "2025-01", to: "2025-09" };
export const POC = { from: "2025-10", to: "2025-12" };
// Six candidates. cf = Context Flow plan12 holdout mean; the other five are scripted baselines.
export const METHODS = ["cf", "seasonal_growth", "run_rate", "sba", "naive", "ma3"];
export const BASELINE_METHODS = METHODS.filter((k) => k !== "cf");
export const ROLLING_HORIZON = 3; // 1-3-month-ahead backtests
export const SELECTION_ORIGIN_START = "2024-12"; // first origin: its 1-month-ahead target is Jan 2025

const addMonths = (ym, n) => {
  const [y, m] = ym.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};
const clip = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const sum = (a) => a.reduce((s, v) => s + v, 0);

/** hist = values up to the cutoff, oldest first (monthly, dense). Returns forecasts for h = 1..H. */
export function runRate(hist, H) {
  const v = hist.slice(-3);
  const r = sum(v) / v.length;
  return Array.from({ length: H }, () => r);
}
export function seasonalGrowth(hist, H) {
  const n = hist.length;
  const last = sum(hist.slice(-12)), prev = sum(hist.slice(-24, -12));
  const g = prev > 0 ? clip(last / prev, 0.5, 2) : 1;
  // forecast month h (1-based) = the same month a year earlier; h <= 12 always falls inside the history
  return Array.from({ length: H }, (_, i) => {
    const idx = n + i - 12 * (Math.floor(i / 12) + 1);
    return hist[idx] * g;
  });
}
/** Syntetos-Boylan approximation of Croston, alpha 0.1. */
export function sba(hist, H, alpha = 0.1) {
  /** @type {number} */ let z = 0;
  /** @type {number} */ let p = 1;
  let seen = false;
  let q = 1;
  for (const v of hist) {
    if (v > 0) {
      if (!seen) { z = v; p = q; seen = true; } else { z = z + alpha * (v - z); p = p + alpha * (q - p); }
      q = 1;
    } else q += 1;
  }
  const f = !seen ? 0 : (1 - alpha / 2) * (z / p);
  return Array.from({ length: H }, () => f);
}
/** naive: last month repeated. */
export function naive(hist, H) {
  return Array.from({ length: H }, () => hist[hist.length - 1] ?? 0);
}
/**
 * ma3: 3-month moving average, applied recursively (each forecast month is the mean of the 3 latest values, actual
 * or already forecast). At h = 1 it equals run_rate (mean of the last 3 months); from h = 2 it differs.
 */
export function ma3(hist, H) {
  const w = hist.slice(-3);
  const out = [];
  for (let h = 0; h < H; h++) {
    const f = sum(w) / w.length;
    out.push(f);
    w.push(f); w.shift();
  }
  return out;
}
export const BASE = { seasonal_growth: seasonalGrowth, run_rate: runRate, sba, naive, ma3 };

export const wape = (rows, key) => {
  const a = sum(rows.map((r) => r.actual));
  return a > 0 ? sum(rows.map((r) => Math.abs(r[key] - r.actual))) / a : null;
};

/** Parse a forecast-evaluation file into Map("series|month" -> mean forecast). Header names are detected. */
export function readCfEval(path) {
  const rows = parseCsv(readFileSync(path, "utf8"));
  const cols = Object.keys(rows[0]);
  const idc = cols.find((c) => /^(series_id|item_id)$/.test(c));
  const dsc = cols.find((c) => /^(ds|timestamp)$/.test(c));
  const mc = cols.find((c) => /^(mean|prediction|predicted|forecast)$/.test(c)) || cols.find((c) => /mean|pred/.test(c));
  if (!idc || !dsc || !mc) throw new Error(`cannot find id/time/mean columns in: ${cols.join(",")}`);
  const m = new Map();
  for (const r of rows) m.set(`${r[idc]}|${r[dsc].slice(0, 7)}`, Number(r[mc]));
  return { map: m, cols, idc, dsc, mc };
}

/**
 * Champion per demand class from rolling 1-3-month-ahead backtests whose TARGET months are all in Jan-Sep 2025.
 * `series` = [{id, materialId, plantId, uom, months, vals}] (monthly, dense). Origins are Dec 2024 .. Aug 2025; at
 * each origin a method sees only months <= the origin, and the series' class is the class known at that origin
 * (classify() with the phase-out check). Months after SELECTION.to are never read: they are cut off up front, so
 * nothing from Oct-Dec 2025 can reach selection. `cfMap` = Map("series|month" -> Context Flow plan12 mean forecast);
 * it covers origin 2024-12 only (months Jan-Mar 2025 = 1-3 months ahead), later months are ignored.
 */
export function selectChampions(series, cfMap, th, opts = {}) {
  const to = opts.to ?? SELECTION.to;
  const rows = [];
  for (const s0 of series) {
    const keep = s0.months.filter((m) => m <= to).length; // hard cut: no value after the window is read
    const s = { ...s0, months: s0.months.slice(0, keep), vals: s0.vals.slice(0, keep) };
    const ser = s.months.map((m, i) => ({ month: m, qty: s.vals[i] }));
    for (let o = s.months.indexOf(SELECTION_ORIGIN_START); o >= 0 && o < s.months.length - 1; o++) {
      const origin = s.months[o];
      const demandClass = classify(ser, origin, th).demandClass;
      const hist = s.vals.slice(0, o + 1);
      const H = Math.min(ROLLING_HORIZON, s.months.length - 1 - o);
      const preds = Object.fromEntries(Object.entries(BASE).map(([k, f]) => [k, f(hist, H)]));
      for (let h = 1; h <= H; h++) {
        const month = s.months[o + h];
        if (month < SELECTION.from || month > to) continue;
        const rec = { seriesId: s.id, materialId: s.materialId, plantId: s.plantId, uom: s.uom, origin, h, month, demandClass, actual: s.vals[o + h] };
        for (const k of BASELINE_METHODS) rec[k] = preds[k][h - 1];
        rec.cf = origin === SELECTION_ORIGIN_START && cfMap ? cfMap.get(`${s.id}|${month}`) ?? null : null;
        rows.push(rec);
      }
    }
  }
  const scored = rows.filter((r) => r.demandClass !== "dead"); // dead series are forecast 0, not selected
  const table = [];
  for (const c of [...new Set(scored.map((r) => r.demandClass))].sort()) {
    const rs = scored.filter((r) => r.demandClass === c);
    const cfRows = rs.filter((r) => r.cf != null);
    const w = {}, wCommon = {}, absErr = {};
    for (const k of METHODS) { w[k] = round(wape(k === "cf" ? cfRows : rs, k)); absErr[k] = round(sum((k === "cf" ? cfRows : rs).map((r) => Math.abs(r[k] - r.actual))), 2); }
    for (const k of METHODS) wCommon[k] = cfRows.length ? round(wape(cfRows, k)) : null; // every method on the rows cf covers
    const actualTotal = round(sum(rs.map((r) => r.actual)), 2);
    // Score = WAPE. When the class had no consumption at all in the window WAPE is undefined (0 / 0): the score is then the
    // total absolute error, and the rule says so. Ties go to the earlier method in BASELINE_METHODS.
    const score = actualTotal > 0 ? w : absErr;
    let best = BASELINE_METHODS.reduce((b, k) => (score[k] < score[b] ? k : b), BASELINE_METHODS[0]);
    let rule = actualTotal > 0
      ? `lowest rolling 1-3-month-ahead WAPE on Jan-Sep 2025 among ${BASELINE_METHODS.join(", ")}`
      : `no consumption in the class on Jan-Sep 2025, WAPE undefined: lowest total absolute error among ${BASELINE_METHODS.join(", ")}`;
    if (actualTotal > 0 && w.cf != null && wCommon.cf < wCommon[best]) { rule = `cf has the lowest WAPE (${wCommon.cf}) on the ${cfRows.length} Jan-Mar 2025 rows it covers, below ${best} (${wCommon[best]})`; best = "cf"; }
    let champion = best;
    if (c === "declining") { champion = "run_rate"; rule = `declining series always use run_rate (SOW B step 14); lowest scorer on Jan-Sep 2025 was ${best}`; }
    const uoms = [...new Set(rs.map((r) => r.uom))].sort();
    const byUom = Object.fromEntries(uoms.map((u) => [u, Object.fromEntries(BASELINE_METHODS.map((k) => [k, round(wape(rs.filter((r) => r.uom === u), k))]))]));
    table.push({ demandClass: c, series: new Set(rs.map((r) => r.seriesId)).size, rows: rs.length, cfRows: cfRows.length, champion, lowestScorer: best, rule, actualTotal, wape: w, absError: absErr, wapeOnCfRows: wCommon, byUom, uomMix: uoms });
  }
  // Dead class: its own row. The champion is the fixed rule "zero" (forecast 0 plus planned needs, SOW B); the six candidates are
  // scored for the record by total absolute error and WAPE (WAPE is undefined when nothing was consumed).
  const dr = rows.filter((r) => r.demandClass === "dead");
  if (dr.length) {
    const cfD = dr.filter((r) => r.cf != null);
    const w = {}, ae = {};
    for (const k of METHODS) { const x = k === "cf" ? cfD : dr; w[k] = round(wape(x, k)); ae[k] = round(sum(x.map((r) => Math.abs(r[k] - r.actual))), 2); }
    const zeroErr = round(sum(dr.map((r) => r.actual)), 2);
    table.push({ demandClass: "dead", series: new Set(dr.map((r) => r.seriesId)).size, rows: dr.length, cfRows: cfD.length, champion: "zero", lowestScorer: null, rule: "dead series are forecast 0 plus planned needs (SOW B step 11); the six candidates are scored for the record", actualTotal: round(sum(dr.map((r) => r.actual)), 2), wape: w, absError: ae, zeroAbsError: zeroErr, wapeOnCfRows: Object.fromEntries(METHODS.map((k) => [k, null])), byUom: {}, uomMix: [...new Set(dr.map((r) => r.uom))].sort() });
  }
  return { table, rows, deadRows: dr.length };
}

function main() {
  const rows = parseCsv(readFileSync(TRAIN, "utf8"));
  const th = DEMAND_THRESHOLDS;
  const bySeries = new Map();
  for (const r of rows) {
    if (!bySeries.has(r.series_id)) bySeries.set(r.series_id, { id: r.series_id, uom: r.uom, plantId: r.plant_id, materialId: r.material_id, months: [], vals: [] });
    const s = bySeries.get(r.series_id);
    s.months.push(r.ds.slice(0, 7)); s.vals.push(Number(r.net_consumption));
  }
  const cf = CFEVAL ? readCfEval(CFEVAL) : null;
  const sel = selectChampions([...bySeries.values()], cf ? cf.map : null, th);
  // Oct-Dec 2025 baseline predictions (cutoff 2025-09) are written for the re-scoring step; they never feed selection.
  const poc = [];
  for (const s of bySeries.values()) {
    const ci = s.months.indexOf("2025-09");
    const hist = s.vals.slice(0, ci + 1);
    const preds = Object.fromEntries(Object.entries(BASE).map(([k, f]) => [k, f(hist, 3)]));
    for (let h = 1; h <= 3; h++) {
      const rec = { seriesId: s.id, plantId: s.plantId, uom: s.uom, window: "poc", month: addMonths("2025-09", h), actual: s.vals[ci + h] };
      for (const k of BASELINE_METHODS) rec[k] = round(preds[k][h - 1], 3);
      poc.push(rec);
    }
  }
  mkdirSync(OUT, { recursive: true });
  const rr = (r) => { const o = { ...r, actual: round(r.actual, 3) }; for (const k of METHODS) if (o[k] != null) o[k] = round(o[k], 3); return o; };
  writeFileSync(`${OUT}/baseline_predictions.json`, JSON.stringify({ simulated: true, selectionRolling: sel.rows.map(rr), poc }));
  const champ = {
    simulated: true,
    selectionWindow: SELECTION,
    method: `Rolling ${ROLLING_HORIZON}-month-ahead backtests: origins ${SELECTION_ORIGIN_START} to 2025-08, every target month inside ${SELECTION.from}..${SELECTION.to}. A method sees only months up to its origin; the class is the class known at that origin (phase-out check included). Oct-Dec 2025 is cut off before any series is read.`,
    note: "WAPE = sum|predicted - actual| / sum actual over all series-months of the class (units EA, SET and L share a class, so the ratio mixes units and is a selection score only; byUom splits it). cf (Context Flow plan12 holdout) exists for origin 2024-12 only (Jan-Mar 2025), so wapeOnCfRows scores all six candidates on those rows. ma3 is a recursive 3-month moving average: equal to run_rate at 1 month ahead, different at 2-3. Dead series are forecast 0 and not selected.",
    candidates: METHODS,
    classCutoff: "rolling (class at each origin)",
    deadRowsExcluded: sel.deadRows,
    rollingRows: sel.rows.length,
    table: sel.table,
    cfEvalColumns: cf ? { id: cf.idc, ds: cf.dsc, mean: cf.mc } : null,
  };
  writeFileSync(`${OUT}/champions.json`, JSON.stringify(champ, null, 2) + "\n");
  const f = (x) => (x == null ? "n/a" : x.toFixed(4));
  const md = ["# T2 champion table (simulated data)", "", `Rolling 1-3-month-ahead backtests, origins ${SELECTION_ORIGIN_START}..2025-08, targets ${SELECTION.from}..${SELECTION.to} only (${sel.rows.length} series-month rows, ${sel.deadRows} dead rows excluded). Oct-Dec 2025 is not read. Generated by scripts/t2-baselines.mjs.`, "", "WAPE per candidate over all rolling rows of the class (cf: Jan-Mar 2025 rows only, see second table).", "", "| Class | Series | Rows | Champion | cf | seasonal_growth | run_rate | sba | naive | ma3 | Rule |", "|---|---|---|---|---|---|---|---|---|---|---|"];
  for (const t of sel.table) md.push(`| ${t.demandClass} | ${t.series} | ${t.rows} | **${t.champion}** | ${METHODS.map((k) => f(t.wape[k])).join(" | ")} | ${t.rule} |`);
  const zero = sel.table.filter((t) => t.actualTotal === 0);
  if (zero.length) { md.push("", `Classes with no consumption in the window (WAPE undefined, selected on total absolute error): ${zero.map((t) => t.demandClass).join(", ")}.`, "", "| Class | cf | seasonal_growth | run_rate | sba | naive | ma3 |", "|---|---|---|---|---|---|---|"); for (const t of zero) md.push(`| ${t.demandClass} abs. error | ${METHODS.map((k) => (t.absError[k] == null ? "n/a" : t.absError[k])).join(" | ")} |`); }
  md.push("", "All six candidates scored on the same rows (the Jan-Mar 2025 rows cf covers):", "", "| Class | Rows | cf | seasonal_growth | run_rate | sba | naive | ma3 |", "|---|---|---|---|---|---|---|---|");
  for (const t of sel.table) md.push(`| ${t.demandClass} | ${t.cfRows} | ${METHODS.map((k) => f(t.wapeOnCfRows[k])).join(" | ")} |`);
  md.push("", "Baseline WAPE by unit of measure (the class table mixes units):", "", "| Class | UoM | seasonal_growth | run_rate | sba | naive | ma3 |", "|---|---|---|---|---|---|---|");
  for (const t of sel.table) for (const [u, v] of Object.entries(t.byUom)) md.push(`| ${t.demandClass} | ${u} | ${BASELINE_METHODS.map((k) => f(v[k])).join(" | ")} |`);
  md.push("", "Notes: ma3 is a recursive 3-month moving average (equals run_rate at 1 month ahead). Declining series use run_rate by rule (SOW B step 14); the lowest scorer is shown in champions.json as lowestScorer. Classes come from the S-7 phase-out check at each origin; its thresholds are assumed values* (HZL to confirm).", "");
  writeFileSync("docs/t2-champion-table.md", md.join("\n"));
  console.log(md.slice(4).join("\n"));
}
const round = (x, d = 4) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);
if (process.argv[1] && process.argv[1].endsWith("t2-baselines.mjs")) main();
