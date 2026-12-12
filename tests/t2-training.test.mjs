// T2 step 1 acceptance: monthly training set, covariates and demand classes (intermediate files).
import { test } from "./_runner.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { classify, parseCsv, monthsBetween, DEMAND_THRESHOLDS } from "../scripts/build-t2-training.mjs";
import { rd } from "./_helpers.mjs";

const DIR = "data/intermediate/t2";
const rows = parseCsv(readFileSync(`${DIR}/training_monthly.csv`, "utf8"));
const checks = JSON.parse(readFileSync(`${DIR}/training_checks.json`, "utf8"));
const classes = JSON.parse(readFileSync(`${DIR}/demand_classes.json`, "utf8"));
const th = DEMAND_THRESHOLDS;
const mk = (arr, start = "2022-01") => arr.map((qty, i) => {
  const [y, m] = start.split("-").map(Number); const t = y * 12 + (m - 1) + i;
  return { month: `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`, qty };
});

test("T2 spine: one row per series per month, 100 series x 48 months, Jan 2022 - Dec 2025", () => {
  const series = new Set(rows.map((r) => r.series_id)), months = new Set(rows.map((r) => r.ds));
  assert.equal(rows.length, series.size * months.size);
  assert.equal(rows.length, 4800);
  assert.equal(monthsBetween("2022-01", "2025-12") + 1, months.size);
  assert.equal(new Set(rows.map((r) => `${r.series_id}|${r.ds}`)).size, rows.length);
  assert.ok(rows.every((r) => /^\d{4}-\d{2}-01$/.test(r.ds)));
});

test("T2 scope: real plants only, ZSPR and ZSPN only, one unit per series, units EA/L/SET", () => {
  assert.ok(rows.every((r) => ["HZL_DEMO_01", "HZL_DEMO_02"].includes(r.plant_id)));
  assert.ok(rows.every((r) => ["ZSPR", "ZSPN"].includes(r.material_type)));
  const u = new Map();
  for (const r of rows) { if (u.has(r.series_id) && u.get(r.series_id) !== r.uom) assert.fail(r.series_id); u.set(r.series_id, r.uom); }
  assert.ok([...u.values()].every((x) => ["EA", "L", "SET"].includes(x)));
  assert.equal(checks.problems.length, 0);
});

test("T2 reconcile: monthly totals match the raw movements and the sync is recorded", () => {
  assert.equal(checks.reconcile.monthlyMismatches, 0);
  assert.equal(checks.reconcile.trainingGrandTotalMixedUom, checks.reconcile.rawGrandTotal);
  assert.equal(checks.source.syncId.length, 36);
  assert.equal(checks.backcastRowsInSource, 0);
});

test("T2 covariates: the three known covariates are present and numeric, season index never defaulted", () => {
  for (const c of ["shutdown_days", "planned_maintenance_qty", "season_index"]) assert.ok(rows.every((r) => Number.isFinite(Number(r[c]))), c);
  assert.equal(checks.covariates.seasonIndexDefaultedTo1, 0);
  assert.ok(rows.every((r) => Number(r.shutdown_days) >= 0 && Number(r.shutdown_days) <= 31));
});

test("T2 no leakage: the training set has no whole-history columns", () => {
  const banned = ["nm_sm_class", "avg_daily_demand", "demand_stddev_daily", "safety_stock_qty", "reorder_point_qty", "max_stock_qty", "last_consumption_date", "abc_class", "xyz_class", "demand_class", "forecast_method", "movement_class"];
  assert.deepEqual(Object.keys(rows[0]).filter((k) => banned.includes(k)), []);
});

test("T2 demand class: dead, new, declining, smooth, erratic, intermittent, lumpy", () => {
  assert.equal(classify(mk(Array(48).fill(0)), "2025-12", th).demandClass, "dead");
  assert.equal(classify(mk([...Array(36).fill(5), ...Array(12).fill(0)]), "2025-12", th).demandClass, "dead");
  assert.equal(classify(mk([...Array(30).fill(0), ...Array(18).fill(10)]), "2025-12", th).demandClass, "new");
  assert.equal(classify(mk([...Array(36).fill(100), ...Array(6).fill(100), ...Array(6).fill(10)]), "2025-12", th).demandClass, "declining");
  assert.equal(classify(mk(Array(48).fill(100)), "2025-12", th).demandClass, "smooth");
  // erratic: every month non-zero (ADI 1) but very variable (CV2 >= 0.49)
  assert.equal(classify(mk(Array.from({ length: 48 }, (_, i) => (i % 2 ? 1 : 100))), "2025-12", th).demandClass, "erratic");
  // intermittent: non-zero every third month at a steady size
  assert.equal(classify(mk(Array.from({ length: 48 }, (_, i) => (i % 3 === 0 ? 50 : 0))), "2025-12", th).demandClass, "intermittent");
  // lumpy: sparse and variable
  assert.equal(classify(mk(Array.from({ length: 48 }, (_, i) => (i % 6 === 0 ? (i % 12 === 0 ? 1 : 200) : 0))), "2025-12", th).demandClass, "lumpy");
});

test("T2 demand class uses only months up to the cutoff", () => {
  const s = mk([...Array(36).fill(100), ...Array(12).fill(0)]);
  assert.equal(classify(s, "2024-12", th).demandClass, "smooth");
  assert.equal(classify(s, "2025-12", th).demandClass, "dead");
});

test("T2 classes: every series has all three cutoffs, thresholds come from config.json and are marked *", () => {
  assert.equal(classes.rows.length, 100);
  for (const c of classes.rows) for (const k of ["poc3", "plan12", "full"]) assert.ok(c.byCutoff[k].demandClass, `${c.seriesId} ${k}`);
  const cfg = rd("config").thresholds.demandClass;
  assert.deepEqual(cfg, classes.thresholds);
  for (const [k, v] of Object.entries(cfg)) assert.ok(v.status === "SOW" || v.status === "* (assumed, HZL to confirm)", k);
});
