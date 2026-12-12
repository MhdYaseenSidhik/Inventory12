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
export const METHODS = ["cf", "seasonal_growth", "run_rate", "sba"];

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
const BASE = { seasonal_growth: seasonalGrowth, run_rate: runRate, sba };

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

function main() {
  const rows = parseCsv(readFileSync(TRAIN, "utf8"));
  const cls = JSON.parse(readFileSync(`${OUT}/demand_classes.json`, "utf8"));
  const th = DEMAND_THRESHOLDS;
  const bySeries = new Map();
  for (const r of rows) {
    if (!bySeries.has(r.series_id)) bySeries.set(r.series_id, { id: r.series_id, uom: r.uom, plantId: r.plant_id, materialId: r.material_id, months: [], vals: [] });
    const s = bySeries.get(r.series_id);
    s.months.push(r.ds.slice(0, 7)); s.vals.push(Number(r.net_consumption));
  }
  const cf = CFEVAL ? readCfEval(CFEVAL) : null;
  const out = []; // series x month x method
  for (const s of bySeries.values()) {
    const series = s.months.map((m, i) => ({ month: m, qty: s.vals[i] }));
    const dcSel = classify(series, "2024-12", th).demandClass; // class known at the plan12 cutoff
    const dcPoc = classify(series, "2025-09", th).demandClass; // class known at the poc3 cutoff
    /** @type {[string, string, number][]} */
    const windows = [["selection", "2024-12", 12], ["poc", "2025-09", 3]];
    for (const [window, cutoff, H] of windows) {
      const ci = s.months.indexOf(cutoff);
      const hist = s.vals.slice(0, ci + 1);
      const preds = Object.fromEntries(Object.entries(BASE).map(([k, f]) => [k, f(hist, H)]));
      for (let h = 1; h <= H; h++) {
        const month = addMonths(cutoff, h);
        const actual = s.vals[ci + h];
        const rec = { seriesId: s.id, materialId: s.materialId, plantId: s.plantId, uom: s.uom, window, month, actual, demandClassSelection: dcSel, demandClassPoc: dcPoc };
        for (const k of Object.keys(BASE)) rec[k] = preds[k][h - 1];
        if (cf && window === "selection") rec.cf = cf.map.get(`${s.id}|${month}`) ?? null;
        out.push(rec);
      }
    }
  }
  const sel = out.filter((r) => r.window === "selection" && r.month >= SELECTION.from && r.month <= SELECTION.to);
  const classes = [...new Set(sel.map((r) => r.demandClassSelection))].sort();
  const table = [];
  for (const c of classes) {
    const rs = sel.filter((r) => r.demandClassSelection === c);
    const w = {};
    for (const k of METHODS) w[k] = k === "cf" && !cf ? null : round(wape(rs.filter((r) => k !== "cf" || r.cf != null).map((r) => (k === "cf" ? r : r)), k));
    let champion, rule;
    if (c === "declining") { champion = "run_rate"; rule = "declining series always use run_rate (SOW B step 14)"; }
    else {
      const cand = METHODS.filter((k) => w[k] != null);
      champion = cand.reduce((b, k) => (w[k] < w[b] ? k : b), cand[0]);
      rule = `lowest Jan-Sep 2025 WAPE among ${cand.join(", ")}`;
    }
    table.push({ demandClass: c, series: new Set(rs.map((r) => r.seriesId)).size, champion, rule, wape: w, uomMix: [...new Set(rs.map((r) => r.uom))].sort() });
  }
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/baseline_predictions.json`, JSON.stringify({ simulated: true, rows: out.map((r) => ({ ...r, actual: round(r.actual, 3), seasonal_growth: round(r.seasonal_growth, 3), run_rate: round(r.run_rate, 3), sba: round(r.sba, 3), cf: r.cf == null ? r.cf : round(r.cf, 3) })) }));
  const champ = {
    simulated: true,
    selectionWindow: SELECTION,
    note: "Champion per demand class chosen on Jan-Sep 2025 only (models fit on data to 2024-12, the plan12 cutoff). Oct-Dec 2025 is not used here. WAPE = sum|predicted - actual| / sum actual over all series-months of the class; series in EA, SET and L sit in one class, so the ratio mixes units and is a selection score only.",
    classCutoff: "2024-12",
    table,
    cfEvalColumns: cf ? { id: cf.idc, ds: cf.dsc, mean: cf.mc } : null,
  };
  writeFileSync(`${OUT}/champions.json`, JSON.stringify(champ, null, 2) + "\n");
  console.log(JSON.stringify(table, null, 1));
}
const round = (x, d = 4) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);
if (process.argv[1] && process.argv[1].endsWith("t2-baselines.mjs")) main();
