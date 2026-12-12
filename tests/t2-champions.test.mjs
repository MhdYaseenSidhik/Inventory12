// S-8 tests: six candidates (cf, seasonal_growth, run_rate, sba, naive, ma3) and champion selection on Jan-Sep 2025 only,
// by rolling 1-3-month-ahead backtests. Simulated data only.
import { test } from "./_runner.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseCsv, DEMAND_THRESHOLDS } from "../scripts/build-t2-training.mjs";
import { naive, ma3, runRate, selectChampions, readCfEval, METHODS, BASELINE_METHODS, SELECTION } from "../scripts/t2-baselines.mjs";

const T = "data/intermediate/t2";
const rows = parseCsv(readFileSync(`${T}/experiment_training_monthly.csv`, "utf8"));
const mkSeries = (transform = (r) => Number(r.net_consumption)) => {
  const by = new Map();
  for (const r of rows) {
    if (!by.has(r.series_id)) by.set(r.series_id, { id: r.series_id, uom: r.uom, plantId: r.plant_id, materialId: r.material_id, months: [], vals: [] });
    const s = by.get(r.series_id);
    s.months.push(r.ds.slice(0, 7)); s.vals.push(transform(r));
  }
  return [...by.values()];
};
const cf = readCfEval(`${T}/plan12_forecast_evaluation.csv`).map;
const th = DEMAND_THRESHOLDS;

test("S-8: six candidates", () => {
  assert.deepEqual([...METHODS].sort(), ["cf", "ma3", "naive", "run_rate", "sba", "seasonal_growth"]);
  assert.equal(BASELINE_METHODS.length, 5);
});

test("S-8: naive repeats the last month; ma3 is a recursive 3-month mean and equals run_rate at 1 month ahead", () => {
  assert.deepEqual(naive([5, 9, 12], 3), [12, 12, 12]);
  assert.deepEqual(ma3([3, 6, 9], 3), [6, 7, 7.333333333333333]);
  assert.equal(ma3([2, 4, 9, 12], 1)[0], runRate([2, 4, 9, 12], 1)[0]);
  assert.deepEqual(naive([], 1), [0]);
});

test("S-8: every rolling backtest target month is in Jan-Sep 2025, origins are Dec 2024..Aug 2025, horizon 1-3", () => {
  const { rows: r } = selectChampions(mkSeries(), cf, th);
  assert.ok(r.length > 0);
  assert.ok(r.every((x) => x.month >= SELECTION.from && x.month <= SELECTION.to), "target months in window");
  assert.ok(r.every((x) => x.origin >= "2024-12" && x.origin <= "2025-08"));
  assert.ok(r.every((x) => x.h >= 1 && x.h <= 3));
  assert.ok(!r.some((x) => x.month >= "2025-10"), "no Oct-Dec 2025 target");
  assert.deepEqual([...new Set(r.map((x) => x.h))].sort(), [1, 2, 3]);
});

test("S-8 leakage: replacing every Oct-Dec 2025 value with an absurd number changes no score, class or champion", () => {
  const base = selectChampions(mkSeries(), cf, th);
  const poisoned = selectChampions(mkSeries((r) => (r.ds.slice(0, 7) >= "2025-10" ? 987654321 : Number(r.net_consumption))), cf, th);
  assert.deepEqual(poisoned.table, base.table);
  assert.deepEqual(poisoned.rows, base.rows);
});

test("S-8 leakage: a cf prediction for an Oct-Dec 2025 month is never read, and truncating the series at 2025-09 gives the same result", () => {
  const cf2 = new Map(cf);
  for (const k of cf.keys()) if (k.split("|").pop() >= "2025-10") cf2.set(k, 1e9);
  const trunc = mkSeries().map((s) => { const n = s.months.filter((m) => m <= SELECTION.to).length; return { ...s, months: s.months.slice(0, n), vals: s.vals.slice(0, n) }; });
  const base = selectChampions(mkSeries(), cf, th);
  assert.deepEqual(selectChampions(mkSeries(), cf2, th).table, base.table);
  assert.deepEqual(selectChampions(trunc, cf, th).table, base.table);
});

test("S-8 leakage: the check has teeth, a change inside Jan-Sep 2025 does change the scores", () => {
  const base = selectChampions(mkSeries(), cf, th);
  const moved = selectChampions(mkSeries((r) => (r.ds.slice(0, 7) === "2025-06" ? Number(r.net_consumption) * 3 : Number(r.net_consumption))), cf, th);
  assert.notDeepEqual(moved.table, base.table);
});

test("S-8: the champion is the lowest scorer among the candidates of the class (declining is fixed to run_rate by rule)", () => {
  const { table } = selectChampions(mkSeries(), cf, th);
  assert.ok(table.length >= 2);
  for (const t of table) {
    assert.deepEqual(Object.keys(t.wape).sort(), [...METHODS].sort(), `${t.demandClass} carries all six scores`);
    if (t.demandClass === "declining") { assert.equal(t.champion, "run_rate"); continue; }
    if (t.demandClass === "dead") { assert.equal(t.champion, "zero"); continue; }
    const key = t.actualTotal > 0 ? t.wape : t.absError;
    const min = Math.min(...BASELINE_METHODS.map((k) => key[k]));
    if (t.champion === "cf") assert.ok(t.wapeOnCfRows["cf"] < Math.min(...BASELINE_METHODS.map((k) => t.wapeOnCfRows[k])));
    else assert.equal(key[t.champion], min, `${t.demandClass} champion ${t.champion}`);
  }
});

test("S-8: declining and dead have their own champion rows", () => {
  const { table } = selectChampions(mkSeries(), cf, th);
  assert.equal(table.find((t) => t.demandClass === "declining").champion, "run_rate");
  assert.equal(table.find((t) => t.demandClass === "dead").champion, "zero");
});

test("S-8: champions.json and docs/t2-champion-table.md were written by this selection and list all six scores per class", () => {
  const c = JSON.parse(readFileSync(`${T}/champions.json`, "utf8"));
  assert.deepEqual(c.selectionWindow, { from: "2025-01", to: "2025-09" });
  assert.deepEqual(c.candidates, METHODS);
  assert.deepEqual(c.table, selectChampions(mkSeries(), cf, th).table);
  const md = readFileSync("docs/t2-champion-table.md", "utf8");
  for (const t of c.table) assert.ok(md.includes(`| ${t.demandClass} |`));
  for (const k of METHODS) assert.ok(md.includes(k));
  const preds = JSON.parse(readFileSync(`${T}/baseline_predictions.json`, "utf8"));
  assert.ok(preds.selectionRolling.every((r) => r.month <= "2025-09"), "selection rows end in Sep 2025");
  assert.ok(preds.poc.every((r) => r.month >= "2025-10"), "Oct-Dec rows are kept apart, for re-scoring only");
});
