// Builds shutdown_events.json, maintenance_requirements.json, project_requirements.json, seasonality.json,
// rop_history.json and updates manifest.json, from CSV assets downloaded from Context Flow syncs (see SYNCS).
// Simulated data only.
// Usage: node scripts/build-t1d-data.mjs <dir with shut.csv sched.csv maint.csv proj.csv seas.csv rop.csv>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const IN = process.argv[2] || "/tmp/t1d";
const OUT = process.env.DATA_DIR || "public/data";
const INTEGRATION_ID = "6b1c57ecd15d95afbf8a7929";
const GENERATED_AT = process.env.GENERATED_AT || new Date().toISOString();
const SQL = (n) => readFileSync(join("scripts", "sql", `${n}.sql`), "utf8").trim();
const SYNCS = {
  shutdown_events: { syncId: "54bb584f-2a34-4148-b852-9621302407a6", assetId: "6b1c6aa1aab5ca26541842d3", sql: "shutdown_events", csv: "shut.csv" },
  shutdown_schedule: { syncId: "4d484c38-d874-4138-8c58-125f5c2f8744", assetId: "6b1c6ac7aab5ca26541842d4", sql: "shutdown_schedule", csv: "sched.csv" },
  maintenance_requirements: { syncId: "4b5b9819-735c-46c2-adcd-ea9c98e498e1", assetId: "6b1c6adcaab5ca26541842d5", sql: "maintenance_requirements", csv: "maint.csv" },
  project_requirements: { syncId: "63a98cde-96dd-4d35-b908-fd34c15f8662", assetId: "6b1c6ae4aab5ca26541842d6", sql: "project_requirements", csv: "proj.csv" },
  seasonality: { syncId: "0b3c2619-b581-4e92-9182-7932f6361fe9", assetId: "6b1c6af2aab5ca26541842d7", sql: "seasonality", csv: "seas.csv" },
  rop_history: { syncId: "2833cf2c-8e3a-4048-9e5e-db918166375c", assetId: "6b1cd76baab5ca26541842d8", sql: "rop_history", csv: "rop.csv" },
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
  const out = b.filter((r) => r.length === h.length).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]])));
  if (out.length !== b.filter((r) => !(r.length === 1 && r[0] === "")).length) throw new Error("malformed CSV rows");
  return out;
}
const load = (key) => parseCsv(readFileSync(join(IN, SYNCS[key].csv), "utf8"));
const num = (v) => (v === "" || v == null ? null : Number(v));
const str = (v) => (v === "" || v == null ? null : v);
const round = (x, d = 2) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const write = (name, obj) => writeFileSync(join(OUT, name), JSON.stringify(obj) + "\n");
const src = (key) => { const s = SYNCS[key]; return { integrationId: INTEGRATION_ID, syncId: s.syncId, assetId: s.assetId, sql: SQL(s.sql) }; };
const prov = (key) => ({ simulated: true, label: LABEL, source: src(key) });
const manifest = JSON.parse(readFileSync(join(OUT, "manifest.json"), "utf8"));
const asOf = manifest.asOf;
const materials = JSON.parse(readFileSync(join(OUT, "materials.json"), "utf8")).rows;
const PLANTS = ["HZL_DEMO_01", "HZL_DEMO_02"];
const checks = {};

// ---- fiscal year (April-March) ----
const fyOfMonth = (ym) => { const [y, m] = ym.split("-").map(Number); return m >= 4 ? `FY${y + 1}` : `FY${y}`; };
const fyMonthNo = (ym) => ((Number(ym.slice(5, 7)) - 4 + 12) % 12) + 1; // April = 1 ... March = 12
const fyOfDate = (d) => fyOfMonth(d.slice(0, 7));
const unitCostByMat = new Map(materials.map((m) => [m.materialId, m.unitCostInr]));
const matKeys = new Set(materials.map((m) => `${m.materialId}|${m.plantId}`));

// totals helper: per plant + ALL_PLANTS (sum of plants), split by uom (quantities never summed across units)
function totals(rows, keyFns, qtyFn, valFn) {
  const t = new Map();
  for (const r of rows) for (const p of [r.plantId, "ALL_PLANTS"]) {
    const dims = keyFns(r);
    const k = [p, ...Object.values(dims), r.uom].join("|");
    const a = t.get(k) || t.set(k, { plantId: p, ...dims, uom: r.uom, lines: 0, qty: 0, valueInr: 0 }).get(k);
    a.lines++; a.qty += qtyFn(r); a.valueInr += valFn(r);
  }
  return [...t.values()].map((a) => ({ ...a, qty: round(a.qty, 3), valueInr: round(a.valueInr) }))
    .sort((a, b) => JSON.stringify(Object.values(a).slice(0, -3)).localeCompare(JSON.stringify(Object.values(b).slice(0, -3))));
}
function reconcile(name, rows, tot, qtyFn, valFn) {
  const sumQty = {}, sumAll = {};
  for (const r of rows) sumQty[r.uom] = (sumQty[r.uom] || 0) + qtyFn(r);
  for (const t of tot.filter((x) => x.plantId === "ALL_PLANTS")) sumAll[t.uom] = (sumAll[t.uom] || 0) + t.qty;
  for (const u of Object.keys(sumQty)) if (Math.abs(sumQty[u] - (sumAll[u] || 0)) > 0.5) throw new Error(`${name}: ALL_PLANTS qty ${sumAll[u]} != sum of rows ${sumQty[u]} (${u})`);
  const v = rows.reduce((s, r) => s + valFn(r), 0), va = tot.filter((x) => x.plantId === "ALL_PLANTS").reduce((s, t) => s + t.valueInr, 0);
  if (Math.abs(v - va) > 1) throw new Error(`${name}: ALL_PLANTS value ${va} != sum of rows ${v}`);
  return { qtyByUom: Object.fromEntries(Object.entries(sumQty).map(([k, x]) => [k, round(x, 3)])), valueInr: round(v) };
}

// ---------- shutdown schedule lines (material needs per shutdown) ----------
const sched = load("shutdown_schedule").map((r) => {
  const qty = num(r.required_qty), cost = num(r.unit_cost_inr);
  return {
    shutdownId: r.shutdown_id, plantId: r.plant_id, plannedStartDate: r.planned_start_date, plannedEndDate: r.planned_end_date, shutdownStatus: r.shutdown_status,
    equipmentId: str(r.equipment_id), equipmentType: str(r.equipment_type), equipmentCriticality: str(r.equipment_criticality),
    materialId: r.material_id, materialType: r.material_type, materialGroup: r.material_group, criticality: r.criticality, insuranceSpare: r.insurance_spare_flag === "Y",
    uom: r.uom, requiredQty: qty, unitCostInr: cost, requiredValueInr: round(qty * cost), prType: r.pr_type,
    inMaterialsJson: matKeys.has(`${r.material_id}|${r.plant_id}`),
  };
});
const bad = sched.filter((r) => !PLANTS.includes(r.plantId));
if (bad.length) throw new Error("schedule has non-real plants");

// ---------- shutdown_events ----------
const ev = load("shutdown_events").map((r) => {
  const lines = sched.filter((s) => s.shutdownId === r.shutdown_id);
  const qtyByUom = {};
  for (const s of lines) qtyByUom[s.uom] = round((qtyByUom[s.uom] || 0) + s.requiredQty, 3);
  const o = {
    shutdownId: r.shutdown_id, plantId: r.plant_id, plannedStartDate: r.planned_start_date, plannedEndDate: r.planned_end_date,
    year: Number(r.planned_start_date.slice(0, 4)), fiscalYear: fyOfDate(r.planned_start_date), status: r.status,
    durationDays: Number(r.duration_days), isBackcastPeriod: r.is_backcast_period === "Y",
    shutdownPrType: r.shutdown_pr_type, shutdownPrTypeDescription: r.shutdown_pr_type_desc,
    linkedPrCount: Number(r.linked_pr_count),
    linkedPrByType: { ZSDN: Number(r.linked_pr_zsdn), ZSPR: Number(r.linked_pr_zspr), ZMNT: Number(r.linked_pr_zmnt), ZSTD: Number(r.linked_pr_zstd) },
    linkedOpenPrCount: Number(r.linked_pr_open),
    scheduleLines: Number(r.schedule_lines), scheduleMaterials: Number(r.schedule_materials),
    scheduleRequiredQtyByUom: qtyByUom, scheduleRequiredValueInr: round(lines.reduce((s, l) => s + l.requiredValueInr, 0)),
  };
  if (o.linkedPrCount !== o.linkedPrByType.ZSDN + o.linkedPrByType.ZSPR + o.linkedPrByType.ZMNT + o.linkedPrByType.ZSTD) throw new Error(`${o.shutdownId}: linked PR types do not add up`);
  if (o.scheduleLines !== lines.length) throw new Error(`${o.shutdownId}: schedule lines ${o.scheduleLines} != ${lines.length}`);
  if (new Set(lines.map((l) => l.materialId)).size !== o.scheduleMaterials) throw new Error(`${o.shutdownId}: schedule materials mismatch`);
  return o;
});
if (new Set(ev.map((e) => e.shutdownId)).size !== ev.length) throw new Error("duplicate shutdown ids");
const years = [...new Set(ev.map((e) => e.year))].sort();
const schedTot = totals(sched, (r) => ({ fiscalYear: fyOfDate(r.plannedStartDate) }), (r) => r.requiredQty, (r) => r.requiredValueInr);
const schedRec = reconcile("shutdown schedule", sched, schedTot, (r) => r.requiredQty, (r) => r.requiredValueInr);
checks.shutdown_events = { events: ev.length, years, byStatus: Object.fromEntries([...new Set(ev.map((e) => e.status))].map((s) => [s, ev.filter((e) => e.status === s).length])), prTypes: [...new Set(ev.map((e) => e.shutdownPrType))], scheduleLines: sched.length, scheduleRec: schedRec, linkedPrTotal: ev.reduce((s, e) => s + e.linkedPrCount, 0), schedulePairsNotInMaterialsJson: sched.filter((s) => !s.inMaterialsJson).length };
write("shutdown_events.json", {
  asOf, ...prov("shutdown_events"), scheduleSource: src("shutdown_schedule"),
  note: "Shutdown events 2022-2026 for the real plants (planned start in 2022 to 2026), with their PR type. shutdownPrType is the PR type that marks shutdown build requisitions (ZSDN, from the PR-type reference where shutdown_driven = Y); linkedPrByType counts the purchase requisitions (ZSPR and ZSPN materials) linked to the event, directly or through the inferred shutdown link, by their own PR type: some linked PRs carry the standard type ZSPR, so the event-level PR type and the PR-level types are shown separately and not forced to agree. Status COMPLETED = already held at the as-of date, PLANNED = future (2026 events). Events with no linked PRs yet (linkedPrCount 0) are future events whose PRs are not raised. schedule: one line per shutdown x equipment x material needed (required quantity in the material's base unit uom, value in INR = quantity x unit cost); scheduleRequiredQtyByUom sums quantities per unit only, never across units. totals: schedule needs per fiscal year (April-March), plant and uom, ALL_PLANTS = sum of the plants. This is a plan of needs, not a stock movement.",
  fiscalYearRule: "FY = April-March, named by the year it ends in (FY2023 = 2022-04-01 to 2023-03-31); the event's fiscal year is that of its planned start date.",
  totals: schedTot, rows: ev, schedule: sched,
});

// ---------- maintenance_requirements ----------
const mr = load("maintenance_requirements").map((r) => {
  const qty = num(r.required_qty), cost = num(r.unit_cost_inr);
  return {
    maintenanceOrderId: r.maintenance_order_id, plantId: r.plant_id, equipmentId: r.equipment_id, equipmentType: r.equipment_type, equipmentCriticality: r.equipment_criticality,
    maintenanceType: r.maintenance_type, priority: r.priority, plannedStartDate: r.planned_start_date, plannedEndDate: r.planned_end_date, requirementDate: r.requirement_date,
    month: r.planned_month, fiscalYear: fyOfMonth(r.planned_month), fyMonthNo: fyMonthNo(r.planned_month),
    materialId: r.material_id, materialType: r.material_type, materialGroup: r.material_group, criticality: r.criticality, insuranceSpare: r.insurance_spare_flag === "Y",
    uom: r.uom, requiredQty: qty, unitCostInr: cost, requiredValueInr: round(qty * cost), prType: r.pr_type, status: r.status,
  };
});
if (mr.some((r) => !PLANTS.includes(r.plantId))) throw new Error("maintenance has non-real plants");
if (mr.some((r) => r.uom == null)) throw new Error("maintenance line without uom");
const mrTotMonth = totals(mr, (r) => ({ month: r.month }), (r) => r.requiredQty, (r) => r.requiredValueInr);
const mrTotFy = totals(mr, (r) => ({ fiscalYear: r.fiscalYear }), (r) => r.requiredQty, (r) => r.requiredValueInr);
const mrRec = reconcile("maintenance by month", mr, mrTotMonth, (r) => r.requiredQty, (r) => r.requiredValueInr);
const mrRecFy = reconcile("maintenance by FY", mr, mrTotFy, (r) => r.requiredQty, (r) => r.requiredValueInr);
checks.maintenance_requirements = { lines: mr.length, orders: new Set(mr.map((r) => r.maintenanceOrderId)).size, months: [mr.reduce((a, r) => (r.month < a ? r.month : a), "9999"), mr.reduce((a, r) => (r.month > a ? r.month : a), "0000")], byStatus: Object.fromEntries([...new Set(mr.map((r) => r.status))].map((s) => [s, mr.filter((r) => r.status === s).length])), reconByMonth: mrRec, reconByFy: mrRecFy, pairsNotInMaterialsJson: mr.filter((r) => !matKeys.has(`${r.materialId}|${r.plantId}`)).length };
write("maintenance_requirements.json", {
  asOf, ...prov("maintenance_requirements"),
  note: "Maintenance requirements: material needs of maintenance orders (fact_maintenance_requirement joined to the order and its equipment for plant), ZSPR and ZSPN materials, real plants only, planned months 2022-01 to 2026-12. month = planned month; requirementDate = the date the need falls due. status COMPLETED = already carried out at the as-of date, PLANNED = future. prType is the requisition type for maintenance needs (ZMNT). requiredQty is in the material's base unit (uom) and is never summed across units; requiredValueInr = requiredQty x unit cost (INR, second). These needs are already inside the consumption history for past months; do not add them to a forecast again for those months. totalsByMonth and totalsByFiscalYear: per plant (ALL_PLANTS = sum of plants), period and uom.",
  fiscalYearRule: "FY = April-March, named by the year it ends in; fyMonthNo 1 = April ... 12 = March.",
  totalsByMonth: mrTotMonth, totalsByFiscalYear: mrTotFy, rows: mr,
});

// ---------- project_requirements ----------
const pj = load("project_requirements").map((r) => {
  const qty = num(r.required_qty), cost = num(r.unit_cost_inr);
  return {
    projectId: r.project_id, projectName: r.project_name, plantId: r.plant_id, materialId: r.material_id, materialType: r.material_type, materialGroup: r.material_group,
    criticality: r.criticality, insuranceSpare: r.insurance_spare_flag === "Y", uom: r.uom, requiredQty: qty, unitCostInr: cost, requiredValueInr: round(qty * cost),
    requiredDate: r.required_date, month: r.required_date.slice(0, 7), fiscalYear: fyOfDate(r.required_date),
    inMaterialsJson: matKeys.has(`${r.material_id}|${r.plant_id}`),
  };
});
if (pj.some((r) => !PLANTS.includes(r.plantId))) throw new Error("project has non-real plants");
const pjTot = totals(pj, (r) => ({ fiscalYear: r.fiscalYear }), (r) => r.requiredQty, (r) => r.requiredValueInr);
const pjRec = reconcile("project", pj, pjTot, (r) => r.requiredQty, (r) => r.requiredValueInr);
checks.project_requirements = { lines: pj.length, projects: new Set(pj.map((r) => r.projectId)).size, dates: [pj.reduce((a, r) => (r.requiredDate < a ? r.requiredDate : a), "9999"), pj.reduce((a, r) => (r.requiredDate > a ? r.requiredDate : a), "0000")], recon: pjRec, pairsNotInMaterialsJson: pj.filter((r) => !r.inMaterialsJson).length };
write("project_requirements.json", {
  asOf, ...prov("project_requirements"),
  note: "Project requirements: material needs of projects (fact_project_requirement), ZSPR and ZSPN materials, real plants only. All are future-dated relative to the as-of date. requiredQty is in the material's base unit (uom), never summed across units; requiredValueInr = requiredQty x unit cost (INR, second). Project needs are not in the consumption history, so a forecast adds them to its requirement. totals: per plant (ALL_PLANTS = sum of plants), fiscal year (April-March) and uom.",
  totals: pjTot, rows: pj,
});

// ---------- seasonality (by FY month, April-March) ----------
const se = load("seasonality").map((r) => {
  const ym = r.calendar_month;
  if (Number(r.calendar_month_no) !== Number(ym.slice(5, 7))) throw new Error("calendar_month_no mismatch " + ym);
  return {
    plantId: r.plant_id, materialGroup: r.material_group, month: ym, calendarMonthNo: Number(r.calendar_month_no),
    fiscalYear: fyOfMonth(ym), fyMonthNo: fyMonthNo(ym),
    seasonFactor: num(r.season_factor), trendFactor: num(r.trend_factor), expectedLevelFactor: num(r.expected_level_factor),
    isForecastPeriod: r.is_forecast_period === "Y", seasonIndexDerived: num(r.season_index_derived), manualOverrideIndex: num(r.manual_override_index),
  };
});
if (se.some((r) => !PLANTS.includes(r.plantId))) throw new Error("seasonality has non-real plants");
if (new Set(se.map((r) => `${r.plantId}|${r.materialGroup}|${r.month}`)).size !== se.length) throw new Error("duplicate seasonality rows");
const basis = [...new Set(load("seasonality").map((r) => r.basis))];
// FY profile: one row per plant x material group x FY month no (April = 1), mean of the history months (not forecast period)
const prof = new Map();
for (const r of se.filter((x) => !x.isForecastPeriod)) {
  const k = `${r.plantId}|${r.materialGroup}|${r.fyMonthNo}`;
  const a = prof.get(k) || prof.set(k, { plantId: r.plantId, materialGroup: r.materialGroup, fyMonthNo: r.fyMonthNo, calendarMonthNo: r.calendarMonthNo, n: 0, s: 0, t: 0, e: 0 }).get(k);
  a.n++; a.s += r.seasonFactor; a.t += r.trendFactor; a.e += r.expectedLevelFactor;
}
const MN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fyProfile = [...prof.values()].map((a) => ({ plantId: a.plantId, materialGroup: a.materialGroup, fyMonthNo: a.fyMonthNo, monthName: MN[a.calendarMonthNo - 1], yearsAveraged: a.n, seasonFactorMean: round(a.s / a.n, 4), trendFactorMean: round(a.t / a.n, 4), expectedLevelFactorMean: round(a.e / a.n, 4) }))
  .sort((a, b) => (a.plantId + a.materialGroup).localeCompare(b.plantId + b.materialGroup) || a.fyMonthNo - b.fyMonthNo);
const fcMonths = [...new Set(se.filter((r) => r.isForecastPeriod).map((r) => r.month))].sort();
const histMonths = [...new Set(se.filter((r) => !r.isForecastPeriod).map((r) => r.month))].sort();
checks.seasonality = { rows: se.length, plants: PLANTS.length, groups: new Set(se.map((r) => r.materialGroup)).size, months: [histMonths[0], histMonths.at(-1)], forecastPeriodMonths: [fcMonths[0], fcMonths.at(-1)], fyProfileRows: fyProfile.length, withManualOverride: se.filter((r) => r.manualOverrideIndex != null).length, seasonFactorRange: [Math.min(...se.map((r) => r.seasonFactor)), Math.max(...se.map((r) => r.seasonFactor))], basis };
if (fyProfile.length !== PLANTS.length * new Set(se.map((r) => r.materialGroup)).size * 12) throw new Error("fyProfile is not plant x group x 12");
write("seasonality.json", {
  asOf, ...prov("seasonality"),
  note: "Seasonality factors per plant x material group x month (seasonality_monthly, with the derived and manual-override index from seasonality_input where present), 2022-01 to 2026-12; isForecastPeriod marks the months after the as-of date. seasonFactor is the seasonal index (mean about 1.0, simulated); trendFactor and expectedLevelFactor are the trend and level multipliers from the same source. fiscalYear and fyMonthNo follow the April-March year (fyMonthNo 1 = April ... 12 = March). fyProfile: the same factors averaged over the history months (not forecast period) by FY month number, ordered April to March, for plotting a financial-year seasonal curve. Factors are unitless ratios, not quantities or values.",
  basis, fiscalYearRule: "FY = April-March, named by the year it ends in; fyMonthNo 1 = April ... 12 = March.",
  fyProfile, rows: se,
});

// ---------- rop_history ----------
const rop = load("rop_history").map((r) => {
  const oldQ = num(r.old_reorder_point_qty), newQ = num(r.new_reorder_point_qty), cost = num(r.unit_cost_inr), cur = num(r.current_reorder_point_qty);
  return {
    materialId: r.material_id, plantId: r.plant_id, materialType: r.material_type, materialGroup: r.material_group, criticality: r.criticality, insuranceSpare: r.insurance_spare_flag === "Y",
    uom: r.uom, changeDate: r.change_date, fiscalYear: fyOfDate(r.change_date), mrpType: r.mrp_type, changeReason: r.change_reason,
    oldReorderPointQty: oldQ, newReorderPointQty: newQ, changeQty: round(newQ - oldQ, 3), changePct: oldQ ? round(((newQ - oldQ) / oldQ) * 100, 2) : null,
    avgDailyDemandAtChange: num(r.avg_daily_demand_at_change), leadTimeDays: num(r.lead_time_days),
    unitCostInr: cost, oldReorderPointValueInr: round(oldQ * cost), newReorderPointValueInr: round(newQ * cost),
    currentReorderPointQty: cur, currentSafetyStockQty: num(r.current_safety_stock_qty),
    newEqualsCurrent: cur != null && Math.abs(cur - newQ) < 0.001,
  };
});
if (rop.some((r) => !PLANTS.includes(r.plantId))) throw new Error("rop has non-real plants");
const ropKeys = new Set(rop.map((r) => `${r.materialId}|${r.plantId}`));
const ropTot = new Map();
for (const r of rop) for (const p of [r.plantId, "ALL_PLANTS"]) {
  const k = `${p}|${r.uom}`; const a = ropTot.get(k) || ropTot.set(k, { plantId: p, uom: r.uom, changes: 0, materialPlantPairs: new Set(), newReorderPointQty: 0, newReorderPointValueInr: 0 }).get(k);
  a.changes++; a.materialPlantPairs.add(`${r.materialId}|${r.plantId}`);
}
// latest ROP per material x plant (value of the latest reorder point)
const latest = new Map();
for (const r of rop) { const k = `${r.materialId}|${r.plantId}`; if (!latest.has(k) || latest.get(k).changeDate < r.changeDate) latest.set(k, r); }
for (const r of latest.values()) for (const p of [r.plantId, "ALL_PLANTS"]) { const a = ropTot.get(`${p}|${r.uom}`); a.newReorderPointQty += r.newReorderPointQty; a.newReorderPointValueInr += r.newReorderPointValueInr; }
const ropTotals = [...ropTot.values()].map((a) => ({ plantId: a.plantId, uom: a.uom, changes: a.changes, materialPlantPairs: a.materialPlantPairs.size, latestReorderPointQtyTotal: round(a.newReorderPointQty, 3), latestReorderPointValueInr: round(a.newReorderPointValueInr) })).sort((a, b) => (a.plantId + a.uom).localeCompare(b.plantId + b.uom));
const latestNotCurrent = [...latest.values()].filter((r) => !r.newEqualsCurrent).length;
checks.rop_history = { rows: rop.length, materialPlantPairs: ropKeys.size, dates: [rop.reduce((a, r) => (r.changeDate < a ? r.changeDate : a), "9999"), rop.reduce((a, r) => (r.changeDate > a ? r.changeDate : a), "0000")], byReason: Object.fromEntries([...new Set(rop.map((r) => r.changeReason))].map((s) => [s, rop.filter((r) => r.changeReason === s).length])), latestNotEqualCurrentMaster: latestNotCurrent, pairsNotInMaterialsJson: [...ropKeys].filter((k) => !matKeys.has(k)).length, withoutCurrent: rop.filter((r) => r.currentReorderPointQty == null).length };
// ALL_PLANTS = sum of plants, per uom
for (const u of [...new Set(rop.map((r) => r.uom))]) {
  const s = ropTotals.filter((t) => t.plantId !== "ALL_PLANTS" && t.uom === u), a = ropTotals.find((t) => t.plantId === "ALL_PLANTS" && t.uom === u);
  if (Math.abs(s.reduce((x, t) => x + t.latestReorderPointQtyTotal, 0) - a.latestReorderPointQtyTotal) > 0.5 || s.reduce((x, t) => x + t.changes, 0) !== a.changes) throw new Error("rop totals do not reconcile " + u);
}
write("rop_history.json", {
  asOf, ...prov("rop_history"),
  note: "Reorder-point (ROP) change history per material x plant (fact_rop_change_history), ZSPR and ZSPN, real plants only. oldReorderPointQty / newReorderPointQty are in the material's base unit (uom); changePct = (new - old) / old. Values in INR (second) = quantity x unit cost. currentReorderPointQty and currentSafetyStockQty are the present values from the inventory classification (materials.json); newEqualsCurrent says whether the last change matches them. Not every material x plant has a change (see manifest row count). totals: per plant (ALL_PLANTS = sum of plants) and uom, with the latest reorder point per material x plant summed by uom only; quantities are never summed across units. mrpType is the planning type held in the source for the change.",
  totals: ropTotals, rows: rop,
});

// ---------- manifest ----------
const E = (name, n, key, extra = {}) => ({ name, rows: n, generatedAt: GENERATED_AT, source: src(key), ...extra });
const entries = [
  E("shutdown_events.json", ev.length, "shutdown_events", { additionalSources: [{ ...src("shutdown_schedule"), usedFor: "shutdown_events.json schedule (192 lines)" }] }),
  E("maintenance_requirements.json", mr.length, "maintenance_requirements"),
  E("project_requirements.json", pj.length, "project_requirements"),
  E("seasonality.json", se.length, "seasonality"),
  E("rop_history.json", rop.length, "rop_history"),
];
manifest.files = [...manifest.files.filter((f) => !entries.some((e) => e.name === f.name)), ...entries];
manifest.generatedAt = GENERATED_AT;
manifest.status = "partial: T1 slices 1-4 (dims, config, inventory_summary, materials, kpis, reorder, plan_vs_actual, consumption_daily, lead_times, pipeline, storage_locations, shutdown_events, maintenance_requirements, project_requirements, seasonality, rop_history). Still to follow: budgets, HZL initiatives, criticality and insurance flags, obsolete-since dates.";
write("manifest.json", manifest);
console.log(JSON.stringify(checks, null, 1));
