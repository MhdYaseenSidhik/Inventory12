// Builds kpis.json, reorder.json, plan_vs_actual.json, consumption_daily.json and updates manifest.json
// from CSV assets downloaded from Context Flow syncs (see SYNCS). Simulated data only.
// Usage: node scripts/build-t1b-data.mjs <dir with kpis.csv kpi_type.csv reorder.csv plan.csv cons.csv>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const IN = process.argv[2] || "/tmp/t1b";
const OUT = process.env.DATA_DIR || "public/data";
const INTEGRATION_ID = "6b1c57ecd15d95afbf8a7929";
const GENERATED_AT = process.env.GENERATED_AT || new Date().toISOString();
const SQL = (n) => readFileSync(join("scripts", "sql", `${n}.sql`), "utf8").trim();
const SYNCS = {
  kpis: { syncId: "29c70e42-fc99-4e69-8b80-437e20da5a66", assetId: "6b1c64a9aab5ca26541842c5", sql: "kpis" },
  kpi_consumption_by_type: { syncId: "b996fab3-ae83-4387-832a-257125f8c8ed", assetId: "6b1c67d6aab5ca26541842cf", sql: "kpi_consumption_by_type" },
  reorder: { syncId: "9cc2268a-d940-4d15-9db7-f267a8aff659", assetId: "6b1c6747aab5ca26541842ce", sql: "reorder" },
  plan_vs_actual: { syncId: "05d519f8-eadf-485d-ab4d-0dae33e15b24", assetId: "6b1c650caab5ca26541842c9", sql: "plan_vs_actual" },
  consumption_daily: { syncId: "46f9f8e8-130a-42cb-b2c4-ae998dd29c50", assetId: "6b1c651caab5ca26541842ca", sql: "consumption_daily" },
};
const LABEL = "Simulated - demo data, not actual company performance and not a claim of realised savings.";

function parseCsv(text) {
  const rows = [];
  let row = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n") { row.push(f); rows.push(row); row = []; f = ""; }
    else if (c !== "\r") f += c;
  }
  if (f !== "" || row.length) { row.push(f); rows.push(row); }
  const [h, ...b] = rows;
  return b.filter((r) => r.length === h.length).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]])));
}
const load = (n) => parseCsv(readFileSync(join(IN, n), "utf8"));
const num = (v) => (v === "" || v == null ? null : Number(v));
const str = (v) => (v === "" || v == null ? null : v);
const round = (x, d = 2) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const write = (name, obj) => writeFileSync(join(OUT, name), JSON.stringify(obj) + "\n");
const prov = (key) => {
  const s = SYNCS[key];
  return { simulated: true, label: LABEL, source: { integrationId: INTEGRATION_ID, syncId: s.syncId, assetId: s.assetId, sql: SQL(s.sql) } };
};
const manifest = JSON.parse(readFileSync(join(OUT, "manifest.json"), "utf8"));
const asOf = manifest.asOf;
const PLANTS = ["HZL_DEMO_01", "HZL_DEMO_02"];
const checks = {};

// ---------- kpis ----------
const CATALOG = {
  ACTIVE_VALUE_INR: ["Active stock value", "INR", "neutral", "Value of stock classed Active (idle 0-90 days)."],
  AVG_INVENTORY_VALUE_12M_INR: ["Average inventory value, 12 months", "INR", "lower_is_better", "Average month-end gross inventory value over the trailing 12 months."],
  CONSUMPTION_QTY: ["Consumption quantity", "QTY", "neutral", "Net issued quantity in the month (issues minus reversals), summed over materials in their base units."],
  CONSUMPTION_VALUE_INR: ["Consumption value", "INR", "neutral", "Value of net consumption in the month."],
  CRITICAL_SPARE_AVAILABILITY_PCT: ["Critical spare availability", "PCT", "higher_is_better", "Share of critical spares available, as published by the source."],
  DAYS_ON_HAND: ["Days on hand", "DAYS", "lower_is_better", "Gross inventory value divided by trailing 12-month consumption value, times 365."],
  GROSS_INVENTORY_QTY: ["Gross inventory quantity", "QTY", "neutral", "Month-end stock quantity, summed over materials in their base units."],
  GROSS_INVENTORY_VALUE_INR: ["Gross inventory value", "INR", "lower_is_better", "Month-end value of all stock."],
  INVENTORY_TURNOVER: ["Inventory turnover", "RATIO", "higher_is_better", "Trailing 12-month consumption value divided by the 12-month average inventory value."],
  MAINTENANCE_CONSUMPTION_VALUE_INR: ["Maintenance consumption value", "INR", "neutral", "Value of consumption for maintenance orders in the month."],
  NON_MOVING_SHARE_PCT: ["Non-moving share", "PCT", "lower_is_better", "Non-moving stock value as a percentage of gross inventory value."],
  NON_MOVING_VALUE_INR: ["Non-moving value", "INR", "lower_is_better", "Value of stock classed Non-moving (idle 181-365 days)."],
  OBSOLETE_SHARE_PCT: ["Obsolete share", "PCT", "lower_is_better", "Obsolete stock value as a percentage of gross inventory value."],
  OBSOLETE_VALUE_INR: ["Obsolete value", "INR", "lower_is_better", "Value of stock classed Obsolete (idle over 365 days)."],
  ON_ORDER_VALUE_INR: ["On-order value", "INR", "neutral", "Value of open purchase orders at month-end."],
  PR_COUNT: ["Purchase requisition count", "COUNT", "neutral", "Number of purchase requisitions raised in the month."],
  RECEIPT_VALUE_INR: ["Receipt value", "INR", "neutral", "Value of goods received in the month."],
  SHUTDOWN_CONSUMPTION_VALUE_INR: ["Shutdown consumption value", "INR", "neutral", "Value of consumption driven by shutdowns in the month."],
  SLOW_MOVING_SHARE_PCT: ["Slow-moving share", "PCT", "lower_is_better", "Slow-moving stock value as a percentage of gross inventory value."],
  SLOW_MOVING_VALUE_INR: ["Slow-moving value", "INR", "lower_is_better", "Value of stock classed Slow-moving (idle 91-180 days)."],
  STOCKOUT_LINES: ["Stockout lines", "COUNT", "lower_is_better", "Number of stock lines at zero available quantity at month-end."],
  STOCK_LINES: ["Stock lines", "COUNT", "neutral", "Number of material x plant stock lines at month-end."],
  T12M_CONSUMPTION_VALUE_INR: ["Trailing 12-month consumption value", "INR", "neutral", "Consumption value over the trailing 12 months."],
  UNRESTRICTED_INVENTORY_VALUE_INR: ["Unrestricted inventory value", "INR", "lower_is_better", "Month-end value of unrestricted stock."],
  VITAL_LINES_WITH_DEMAND: ["Vital lines with demand", "COUNT", "neutral", "Number of Vital stock lines with demand at month-end."],
};
const raw = load("kpis.csv");
const uomOf = {};
for (const r of raw) uomOf[r.kpi_code] = r.kpi_uom;
for (const c of Object.keys(uomOf)) if (!CATALOG[c]) throw new Error(`no catalog entry for ${c}`);
const catalog = Object.entries(CATALOG).map(([code, [label, uom, direction, definition]]) => ({ code, label, uom: uomOf[code] || uom, direction, definition }));

// ratio recipes: [numerator, denominator, multiplier]
const RATIO = {
  NON_MOVING_SHARE_PCT: ["NON_MOVING_VALUE_INR", "GROSS_INVENTORY_VALUE_INR", 100],
  SLOW_MOVING_SHARE_PCT: ["SLOW_MOVING_VALUE_INR", "GROSS_INVENTORY_VALUE_INR", 100],
  OBSOLETE_SHARE_PCT: ["OBSOLETE_VALUE_INR", "GROSS_INVENTORY_VALUE_INR", 100],
  INVENTORY_TURNOVER: ["T12M_CONSUMPTION_VALUE_INR", "AVG_INVENTORY_VALUE_12M_INR", 1],
  DAYS_ON_HAND: ["GROSS_INVENTORY_VALUE_INR", "T12M_CONSUMPTION_VALUE_INR", 365],
};
const by = {}; // month|plant -> code -> value
const scen = {};
for (const r of raw) {
  const k = `${r.month}|${r.plant_id}`;
  (by[k] ||= {})[r.kpi_code] = Number(r.kpi_value);
  scen[r.kpi_code] = r.scenario;
}
const months = [...new Set(raw.map((r) => r.month))].sort();
const rows = [];
let maxAddDev = 0, maxRatioDev = 0;
for (const m of months) {
  for (const p of PLANTS) {
    for (const [code, v] of Object.entries(by[`${m}|${p}`] || {}))
      rows.push({ month: m, plantId: p, kpiCode: code, value: v, scenario: scen[code], basis: "source" });
  }
  const pub = by[`${m}|ALL_PLANTS`] || {};
  const sum = {};
  for (const code of Object.keys(CATALOG)) {
    if (RATIO[code] || code === "CRITICAL_SPARE_AVAILABILITY_PCT") continue;
    const vals = PLANTS.map((p) => (by[`${m}|${p}`] || {})[code]);
    if (vals.some((x) => x == null)) continue;
    sum[code] = vals.reduce((a, b) => a + b, 0);
  }
  for (const [code, v] of Object.entries(sum)) {
    if (pub[code] != null) maxAddDev = Math.max(maxAddDev, Math.abs(v - pub[code]) / Math.max(1, Math.abs(pub[code])));
    rows.push({ month: m, plantId: "ALL_PLANTS", kpiCode: code, value: round(v, 4), scenario: scen[code], basis: "sum_of_plants" });
  }
  for (const [code, [n, d, mult]] of Object.entries(RATIO)) {
    if (sum[n] == null || sum[d] == null || sum[d] === 0) {
      if (pub[code] != null) throw new Error(`ratio ${code} ${m}: components missing but published exists`);
      continue;
    }
    const v = (sum[n] / sum[d]) * Number(mult);
    if (pub[code] != null) maxRatioDev = Math.max(maxRatioDev, Math.abs(v - pub[code]) / Math.max(1e-9, Math.abs(pub[code])));
    rows.push({ month: m, plantId: "ALL_PLANTS", kpiCode: code, value: round(v, 4), scenario: scen[code], basis: "ratio_from_totals" });
  }
  if (pub.CRITICAL_SPARE_AVAILABILITY_PCT != null)
    rows.push({ month: m, plantId: "ALL_PLANTS", kpiCode: "CRITICAL_SPARE_AVAILABILITY_PCT", value: pub.CRITICAL_SPARE_AVAILABILITY_PCT, scenario: scen.CRITICAL_SPARE_AVAILABILITY_PCT, basis: "source_published" });
}
checks.kpis = { sourceRows: raw.length, outputRows: rows.length, allPlantsAdditiveMaxRelDeviationVsPublished: maxAddDev, allPlantsRatioMaxRelDeviationVsPublished: maxRatioDev };
if (rows.length !== raw.length) throw new Error(`kpi rows ${rows.length} != source ${raw.length}`);
if (maxAddDev > 1e-9 || maxRatioDev > 1e-4) throw new Error("ALL_PLANTS recompute differs from published rows");

// consumption by material type and uom (quantities never added across uom)
const ct = load("kpi_type.csv").map((r) => ({ month: r.month, plantId: r.plant_id, materialType: r.material_type, uom: r.uom, consumptionQty: num(r.consumption_qty) }));
const acc = {};
for (const r of ct) {
  const k = `${r.month}|${r.materialType}|${r.uom}`;
  acc[k] = (acc[k] || 0) + r.consumptionQty;
}
const consumptionByType = [
  ...ct,
  ...Object.entries(acc).map(([k, v]) => { const [month, materialType, uom] = k.split("|"); return { month, plantId: "ALL_PLANTS", materialType, uom, consumptionQty: v }; }),
].sort((a, b) => (a.month + a.plantId + a.materialType + a.uom).localeCompare(b.month + b.plantId + b.materialType + b.uom));
const tot = ct.reduce((a, r) => a + r.consumptionQty, 0);
const pubTot = rows.filter((r) => r.kpiCode === "CONSUMPTION_QTY" && r.plantId !== "ALL_PLANTS").reduce((a, r) => a + r.value, 0);
checks.consumptionByType = { rows: consumptionByType.length, totalQty: tot, kpiTableConsumptionQty: pubTot };
if (Math.abs(tot - pubTot) > 0.5) throw new Error(`consumption by type ${tot} != KPI table ${pubTot}`);

write("kpis.json", {
  asOf, ...prov("kpis"),
  note: "rows: source KPI rows per real plant (basis 'source') and ALL_PLANTS. ALL_PLANTS is the sum of the plants for additive KPIs (basis 'sum_of_plants') and is recomputed from the summed numerator and denominator for ratio KPIs (basis 'ratio_from_totals'; never an average). CRITICAL_SPARE_AVAILABILITY_PCT cannot be recomputed from the published line counts (11 plant-months disagree), so ALL_PLANTS keeps the published value (basis 'source_published'). The recomputed ALL_PLANTS rows were checked against the rows published by the source. The source table has no material type: consumptionByType adds consumption quantity per material type and uom from the movements; other KPIs per material type are not published here. Quantities are never summed across uom.",
  recompute: { additiveMaxRelDeviationVsPublished: maxAddDev, ratioMaxRelDeviationVsPublished: maxRatioDev, ratios: RATIO },
  catalog, rows,
  consumptionByType: { source: { integrationId: INTEGRATION_ID, syncId: SYNCS.kpi_consumption_by_type.syncId, assetId: SYNCS.kpi_consumption_by_type.assetId, sql: SQL("kpi_consumption_by_type") }, rows: consumptionByType },
});

// ---------- reorder ----------
const ro = load("reorder.csv").map((r) => ({
  recommendationId: r.recommendation_id, materialId: r.material_id, plantId: r.plant_id,
  materialGroup: r.material_group, materialType: r.material_type, criticality: r.criticality, uom: r.uom,
  priority: r.priority, recommendedPrDate: str(r.recommended_pr_date), recommendedQty: num(r.recommended_qty),
  estimatedValueInr: round(num(r.estimated_value_inr)), availableQty: num(r.available_qty), openPrQty: num(r.open_pr_qty),
  openPoQty: num(r.open_po_qty), safetyStockQty: num(r.safety_stock_qty), reorderPointQty: num(r.reorder_point_qty),
  reason: r.reason, shutdownId: str(r.shutdown_id),
}));
const roTot = {};
for (const r of ro) for (const p of [r.plantId, "ALL_PLANTS"]) {
  const a = (roTot[`${p}|${r.uom}`] ||= { plantId: p, uom: r.uom, recommendations: 0, recommendedQty: 0, estimatedValueInr: 0 });
  a.recommendations++; a.recommendedQty += r.recommendedQty; a.estimatedValueInr += r.estimatedValueInr;
}
write("reorder.json", {
  asOf, ...prov("reorder"),
  note: "One row per recommendation published by the source, real plants only. Quantities are in the material's base unit (uom). totals: per plant and ALL_PLANTS (sum of plants), split by uom; estimatedValueInr is INR and may be summed. Recommendations are the source's own and are not recomputed here.",
  totals: Object.values(roTot).map((a) => ({ ...a, estimatedValueInr: round(a.estimatedValueInr) })),
  rows: ro,
});
checks.reorder = { rows: ro.length, valueInr: round(ro.reduce((a, r) => a + r.estimatedValueInr, 0)) };

// ---------- plan_vs_actual ----------
const pv = load("plan.csv").map((r) => ({
  month: r.month, plantId: r.plant_id, materialGroup: r.material_group, materialType: r.material_type,
  shutdownDriven: r.shutdown_driven === "Y", planValueInr: round(num(r.plan_value_inr)),
  actualPoValueInr: round(num(r.actual_po_value_inr)), actualGrValueInr: round(num(r.actual_gr_value_inr)),
  varianceInr: round(num(r.variance_inr)), variancePct: num(r.variance_pct),
}));
const mt = {};
for (const r of pv) for (const p of [r.plantId, "ALL_PLANTS"]) {
  const a = (mt[`${r.month}|${p}`] ||= { month: r.month, plantId: p, planValueInr: 0, actualPoValueInr: 0, actualGrValueInr: 0, varianceInr: 0 });
  a.planValueInr += r.planValueInr; a.actualPoValueInr += r.actualPoValueInr; a.actualGrValueInr += r.actualGrValueInr; a.varianceInr += r.varianceInr;
}
const monthly = Object.values(mt).map((a) => ({
  ...a, planValueInr: round(a.planValueInr), actualPoValueInr: round(a.actualPoValueInr), actualGrValueInr: round(a.actualGrValueInr), varianceInr: round(a.varianceInr),
  variancePct: a.planValueInr ? round((a.varianceInr / a.planValueInr) * 100) : null,
})).sort((a, b) => (a.month + a.plantId).localeCompare(b.month + b.plantId));
const maxDev = Math.max(...pv.map((r) => Math.abs(r.planValueInr - r.actualPoValueInr - r.varianceInr)));
checks.plan_vs_actual = { rows: pv.length, monthlyTotals: monthly.length, maxAbsPlanMinusPoMinusVariance: maxDev, from: pv[0].month, to: pv[pv.length - 1].month };
if (maxDev > 0.05) throw new Error("variance is not plan minus actual PO value");
write("plan_vs_actual.json", {
  ...prov("plan_vs_actual"),
  note: "varianceInr = planValueInr - actualPoValueInr (positive = under plan); verified on every row. variancePct = varianceInr / planValueInr x 100, null when the plan is 0. rows: real plants only. monthlyTotals: per month for each plant and ALL_PLANTS (sum of plants, variancePct from the totals, not an average). Values are INR.",
  monthlyTotals: monthly, rows: pv,
});

// ---------- consumption_daily ----------
const mats = JSON.parse(readFileSync(join(OUT, "materials.json"), "utf8")).rows;
const matUom = Object.fromEntries(mats.map((m) => [m.materialId, m.uom]));
const series = [...new Set(mats.map((m) => `${m.plantId}|${m.materialId}`))].sort();
const sparse = new Map();
let sparseRows = 0, sparseSum = 0;
for (const r of load("cons.csv")) {
  sparse.set(`${r.date}|${r.plant_id}|${r.material_id}`, Number(r.net_consumption));
  sparseRows++; sparseSum += Number(r.net_consumption);
}
const from = "2022-01-01", to = "2025-12-31";
const days = [];
for (let t = Date.parse(from + "T00:00:00Z"); t <= Date.parse(to + "T00:00:00Z"); t += 86400000) days.push(new Date(t).toISOString().slice(0, 10));
const dense = [];
let denseSum = 0, hit = 0;
for (const d of days) for (const s of series) {
  const [p, m] = s.split("|");
  const v = sparse.get(`${d}|${p}|${m}`);
  if (v !== undefined) hit++;
  dense.push({ date: d, plantId: p, materialId: m, netConsumption: v ?? 0 });
  denseSum += v ?? 0;
}
checks.consumption_daily = { days: days.length, series: series.length, denseRows: dense.length, sparseRows, sparseRowsMatched: hit, sparseSum, denseSum };
if (hit !== sparseRows || Math.abs(sparseSum - denseSum) > 0.5 || dense.length !== days.length * series.length) throw new Error("dense spine does not reconcile with the sparse asset");
const cd = {
  from, to, uom: null,
  uomNote: "Materials have different base units (EA, L, SET), so there is no single uom; see uomByMaterial. netConsumption is in the material's base unit and must not be summed across units.",
  uomByMaterial: matUom,
  ...prov("consumption_daily"),
  note: "Dense daily spine: one row per day x plant x material for every day from 2022-01-01 to 2025-12-31, days without movements are 0. Net consumption = movement type 261 minus 262. Built by scripts/build-t1b-data.mjs from the sparse sync asset; the sum and row match were checked against it.",
  rows: dense,
};
const body = JSON.stringify(cd) + "\n";
checks.consumption_daily.bytes = Buffer.byteLength(body);
if (checks.consumption_daily.bytes > 15e6) throw new Error(`consumption_daily is ${checks.consumption_daily.bytes} bytes, over 15 MB`);
writeFileSync(join(OUT, "consumption_daily.json"), body);

// ---------- manifest ----------
const entries = [
  ["kpis.json", rows.length, "kpis"], ["reorder.json", ro.length, "reorder"],
  ["plan_vs_actual.json", pv.length, "plan_vs_actual"], ["consumption_daily.json", dense.length, "consumption_daily"],
].map(([name, n, key]) => ({ name, rows: n, generatedAt: GENERATED_AT, source: { integrationId: INTEGRATION_ID, ...SYNCS[key], sql: SQL(SYNCS[key].sql) } }));
/** @type {any} */ (entries[0]).additionalSources = [{ name: "kpis.json consumptionByType", rows: consumptionByType.length, source: { integrationId: INTEGRATION_ID, ...SYNCS.kpi_consumption_by_type, sql: SQL("kpi_consumption_by_type") } }];
const keep = manifest.files.filter((f) => !entries.some((e) => e.name === f.name));
manifest.files = [...keep, ...entries];
manifest.generatedAt = GENERATED_AT;
manifest.status = "partial: T1 slices 1-2 (dims, config, inventory_summary, materials, kpis, reorder, plan_vs_actual, consumption_daily). The Module A drill-down files follow.";
write("manifest.json", manifest);
console.log(JSON.stringify(checks, null, 1));
