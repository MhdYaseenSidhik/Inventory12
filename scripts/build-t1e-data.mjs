// Builds budgets.json, hzl_initiatives.json, material_flags.json and finalises manifest.json (every v5 file,
// row counts, simulated label, source sync or script), from CSV assets downloaded from Context Flow syncs (see SYNCS).
// Simulated data only. Does not read test_case_labels.
// Usage: node scripts/build-t1e-data.mjs <dir with bud.csv ini.csv flags.csv>
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const IN = process.argv[2] || "/tmp/t1e";
const OUT = process.env.DATA_DIR || "public/data";
const INTEGRATION_ID = "6b1c57ecd15d95afbf8a7929";
const GENERATED_AT = process.env.GENERATED_AT || new Date().toISOString();
const SQL = (n) => readFileSync(join("scripts", "sql", `${n}.sql`), "utf8").trim();
const SYNCS = {
  budgets: { syncId: "95ec8c86-b7b7-49dd-a6ef-02f4ebe08037", assetId: "6b1cd8aeaab5ca26541842d9", sql: "budgets", csv: "bud.csv" },
  hzl_initiatives: { syncId: "11f3bcd5-7e15-4eb4-8007-6f58d7ff97b1", assetId: "6b1cd8c8aab5ca26541842da", sql: "hzl_initiatives", csv: "ini.csv" },
  material_flags: { syncId: "c1fcccb6-77a7-4d3e-8eef-13b4943f64c4", assetId: "6b1cd8ddaab5ca26541842db", sql: "material_flags", csv: "flags.csv" },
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
const rd = (name) => JSON.parse(readFileSync(join(OUT, name), "utf8"));
const src = (key) => { const s = SYNCS[key]; return { integrationId: INTEGRATION_ID, syncId: s.syncId, assetId: s.assetId, sql: SQL(s.sql) }; };
const prov = (key) => ({ simulated: true, label: LABEL, source: src(key) });
const manifest = rd("manifest.json");
const asOf = manifest.asOf;
const materials = rd("materials.json").rows;
const PLANTS = ["HZL_DEMO_01", "HZL_DEMO_02"];
const checks = {};

const fyOfMonth = (ym) => { const [y, m] = ym.split("-").map(Number); return m >= 4 ? `FY${y + 1}` : `FY${y}`; };
const fyMonthNo = (ym) => ((Number(ym.slice(5, 7)) - 4 + 12) % 12) + 1;

// ---------- budgets ----------
const bud = load("budgets").map((r) => {
  const cb = num(r.consumption_budget_inr), ac = num(r.actual_consumption_inr), pb = num(r.pr_budget_inr), ap = num(r.actual_pr_inr);
  return {
    month: r.month, fiscalYear: fyOfMonth(r.month), fyMonthNo: fyMonthNo(r.month), plantId: r.plant_id, materialGroup: r.material_group, materialType: r.material_type,
    consumptionBudgetInr: cb, actualConsumptionInr: ac, consumptionVarianceInr: round(cb - ac),
    prBudgetInr: pb, actualPrInr: ap, prVarianceInr: round(pb - ap),
  };
});
if (bud.some((r) => !PLANTS.includes(r.plantId))) throw new Error("budgets has non-real plants");
if (new Set(bud.map((r) => `${r.plantId}|${r.materialGroup}|${r.materialType}|${r.month}`)).size !== bud.length) throw new Error("duplicate budget keys");
if (load("budgets").some((r) => r.data_origin !== "SYNTHETIC")) throw new Error("non-synthetic budget row");
function budTotals(keyFn) {
  const t = new Map();
  for (const r of bud) for (const p of [r.plantId, "ALL_PLANTS"]) {
    const dims = keyFn(r), k = [p, ...Object.values(dims)].join("|");
    const a = t.get(k) || t.set(k, { plantId: p, ...dims, rows: 0, consumptionBudgetInr: 0, actualConsumptionInr: 0, prBudgetInr: 0, actualPrInr: 0 }).get(k);
    a.rows++; a.consumptionBudgetInr += r.consumptionBudgetInr; a.actualConsumptionInr += r.actualConsumptionInr; a.prBudgetInr += r.prBudgetInr; a.actualPrInr += r.actualPrInr;
  }
  return [...t.values()].map((a) => ({
    ...a, consumptionBudgetInr: round(a.consumptionBudgetInr), actualConsumptionInr: round(a.actualConsumptionInr), prBudgetInr: round(a.prBudgetInr), actualPrInr: round(a.actualPrInr),
    consumptionVarianceInr: round(a.consumptionBudgetInr - a.actualConsumptionInr),
    consumptionVariancePct: a.consumptionBudgetInr ? round(((a.consumptionBudgetInr - a.actualConsumptionInr) / a.consumptionBudgetInr) * 100, 2) : null,
    prVarianceInr: round(a.prBudgetInr - a.actualPrInr),
    prVariancePct: a.prBudgetInr ? round(((a.prBudgetInr - a.actualPrInr) / a.prBudgetInr) * 100, 2) : null,
  })).sort((a, b) => JSON.stringify(Object.values(a).slice(0, 4)).localeCompare(JSON.stringify(Object.values(b).slice(0, 4))));
}
const bFy = budTotals((r) => ({ fiscalYear: r.fiscalYear, materialType: r.materialType }));
const bMonth = budTotals((r) => ({ month: r.month }));
// ALL_PLANTS must equal sum of plants; ratios computed from totals (above), never averaged
for (const tot of [bFy, bMonth]) {
  const keyOf = (x) => Object.entries(x).filter(([k]) => !["plantId", "rows", "consumptionBudgetInr", "actualConsumptionInr", "prBudgetInr", "actualPrInr", "consumptionVarianceInr", "consumptionVariancePct", "prVarianceInr", "prVariancePct"].includes(k)).map(([, v]) => v).join("|");
  for (const a of tot.filter((x) => x.plantId === "ALL_PLANTS")) {
    const s = tot.filter((x) => x.plantId !== "ALL_PLANTS" && keyOf(x) === keyOf(a));
    for (const f of ["consumptionBudgetInr", "actualConsumptionInr", "prBudgetInr", "actualPrInr"]) if (Math.abs(s.reduce((z, x) => z + x[f], 0) - a[f]) > 1) throw new Error(`budget ALL_PLANTS ${f} does not reconcile`);
  }
}
const grand = (f) => round(bud.reduce((s, r) => s + r[f], 0));
const months = [...new Set(bud.map((r) => r.month))].sort();
checks.budgets = {
  rows: bud.length, months: [months[0], months.at(-1)], monthCount: months.length, plants: PLANTS.length, groups: new Set(bud.map((r) => r.materialGroup)).size, types: [...new Set(bud.map((r) => r.materialType))],
  consumptionBudgetInr: grand("consumptionBudgetInr"), actualConsumptionInr: grand("actualConsumptionInr"), prBudgetInr: grand("prBudgetInr"), actualPrInr: grand("actualPrInr"),
  prBudgetZeroRows: bud.filter((r) => r.prBudgetInr === 0).length, fiscalYears: [...new Set(bud.map((r) => r.fiscalYear))],
};
write("budgets.json", {
  asOf, ...prov("budgets"),
  note: "Simulated monthly budgets vs actuals per plant x material group x material type (budget_consumption_pr), 2024-01 to 2025-12, real plants only. Consumption budget = the source's simulated budget (previous year's monthly average plus 0-20%); actualConsumptionInr = net consumption value (issues minus reversals); PR budget likewise, actualPrInr = approved PR quantity x standard unit cost by request month. All values are INR (these are value budgets, there is no quantity or unit of measure here, so nothing is summed across units). Variance = budget - actual: positive = under budget, negative = over budget. Variance % = variance / budget, computed from summed totals, never averaged. totalsByFiscalYear and totalsByMonth carry per-plant rows and ALL_PLANTS = the sum of the two plants. FY is April-March (FY2025 = 2024-04 to 2025-03); FY2024 holds only 2024-01 to 2024-03 and FY2026 only 2025-04 to 2025-12 because the data starts in 2024-01 and ends in 2025-12. The budget is a simulated plan, not a company budget.",
  fiscalYearRule: "FY = April-March, named by the year it ends in; fyMonthNo 1 = April ... 12 = March.",
  totalsByFiscalYear: bFy, totalsByMonth: bMonth, rows: bud,
});

// ---------- HZL initiatives ----------
const ini = load("hzl_initiatives").map((r) => {
  const impact = num(r.inventory_value_impact_inr), cost = num(r.unit_cost_inr);
  return {
    initiativeId: r.initiative_id, initiativeName: r.initiative_name, plantId: r.plant_id, materialId: r.material_id, materialType: r.material_type, materialGroup: r.material_group,
    criticality: r.criticality, insuranceSpare: r.insurance_spare_flag === "Y", uom: r.uom, effectiveDate: r.effective_date, fiscalYear: fyOfMonth(r.effective_date.slice(0, 7)),
    effect: r.effect, inventoryValueImpactInr: impact, unitCostInr: cost, impliedQty: cost ? round(impact / cost, 1) : null,
    signedValueImpactInr: r.effect === "DECREASE" ? -impact : impact, excludedFromIncentive: true,
  };
});
if (ini.some((r) => !PLANTS.includes(r.plantId))) throw new Error("initiatives has non-real plants");
if (load("hzl_initiatives").some((r) => r.data_origin !== "SYNTHETIC")) throw new Error("non-synthetic initiative row");
const iTot = new Map();
for (const r of ini) for (const p of [r.plantId, "ALL_PLANTS"]) {
  const k = `${p}|${r.effect}`;
  const a = iTot.get(k) || iTot.set(k, { plantId: p, effect: r.effect, rows: 0, initiatives: new Set(), valueImpactInr: 0, impliedQtyByUom: {} }).get(k);
  a.rows++; a.initiatives.add(r.initiativeId); a.valueImpactInr += r.inventoryValueImpactInr; a.impliedQtyByUom[r.uom] = round((a.impliedQtyByUom[r.uom] || 0) + r.impliedQty, 1);
}
const iTotals = [...iTot.values()].map((a) => ({ plantId: a.plantId, effect: a.effect, rows: a.rows, initiatives: a.initiatives.size, valueImpactInr: round(a.valueImpactInr), impliedQtyByUom: a.impliedQtyByUom })).sort((a, b) => (a.plantId + a.effect).localeCompare(b.plantId + b.effect));
for (const e of ["INCREASE", "DECREASE"]) {
  const s = iTotals.filter((t) => t.plantId !== "ALL_PLANTS" && t.effect === e), a = iTotals.find((t) => t.plantId === "ALL_PLANTS" && t.effect === e);
  if (a && (Math.abs(s.reduce((z, t) => z + t.valueImpactInr, 0) - a.valueImpactInr) > 1 || s.reduce((z, t) => z + t.rows, 0) !== a.rows)) throw new Error("initiative totals do not reconcile " + e);
}
checks.hzl_initiatives = { rows: ini.length, initiatives: [...new Set(ini.map((r) => r.initiativeId))], dates: [ini[0].effectiveDate, ini.at(-1).effectiveDate], effects: Object.fromEntries(["INCREASE", "DECREASE"].map((e) => [e, ini.filter((r) => r.effect === e).length])), totalValueImpactInr: round(ini.reduce((s, r) => s + r.inventoryValueImpactInr, 0)) };
write("hzl_initiatives.json", {
  asOf, ...prov("hzl_initiatives"),
  note: "HZL-led initiatives that moved inventory (fact_hzl_initiative), one row per initiative x plant x material, ZSPR and ZSPN, real plants only. effect INCREASE/DECREASE is the direction of the inventory change; inventoryValueImpactInr is the INR value the initiative caused and, per the source definition, is excluded from the incentive calculation (excludedFromIncentive = true; used later by the variable-pay item, not applied here). impliedQty = value impact / material unit cost, a derived figure computed by script (not a source column), in the material's base unit uom, quantities never summed across units. signedValueImpactInr is negative for DECREASE. Totals per plant and effect; ALL_PLANTS = the sum of the plants. The source has only 6 rows, all dated 2025-08 and 2025-11; the data is simulated.",
  totals: iTotals, rows: ini,
});

// ---------- material flags: criticality, insurance, obsolete-since (blank where unknown, never invented) ----------
const fl = load("material_flags");
const matById = new Map();
for (const m of materials) (matById.get(m.materialId) || matById.set(m.materialId, []).get(m.materialId)).push(m);
const flags = fl.map((r) => {
  const plantClasses = Object.fromEntries((r.plant_movement_classes || "").split(";").filter(Boolean).map((x) => x.split("=")));
  const obsoleteSince = str(r.obsolete_since_date);
  const isObsolete = Object.values(plantClasses).includes("OBSOLETE") || r.nm_sm_class === "OBSOLETE";
  return {
    materialId: r.material_id, description: r.description, materialType: r.material_type, materialGroup: r.material_group, uom: r.uom,
    criticality: r.criticality, serviceLevelPct: num(r.service_level_pct), insuranceSpare: r.insurance_spare_flag === "Y",
    vitalOrInsurance: r.criticality === "VITAL" || r.insurance_spare_flag === "Y",
    obsoleteSinceDate: obsoleteSince,
    obsoleteStatus: obsoleteSince ? "obsolete since date recorded" : isObsolete ? "obsolete, date not recorded" : "not obsolete",
    movementClassCode: r.nm_sm_class, plantMovementClasses: plantClasses, lastConsumptionDate: str(r.last_consumption_date), firstUseDate: str(r.first_use_date),
    active: r.active_flag === "Y", inMaterialsJson: matById.has(r.material_id),
  };
});
if (flags.length !== fl.length || new Set(flags.map((f) => f.materialId)).size !== flags.length) throw new Error("duplicate material flags");
// cross-check against materials.json (same source columns, read in an earlier sync)
let mismatches = 0;
for (const f of flags) for (const m of matById.get(f.materialId) || []) {
  if (m.criticality !== f.criticality || m.insuranceSpare !== f.insuranceSpare || (m.obsoleteSinceDate ?? null) !== f.obsoleteSinceDate) mismatches++;
}
if (mismatches) throw new Error(`material flags disagree with materials.json on ${mismatches} rows`);
if (flags.some((f) => f.obsoleteSinceDate && f.obsoleteSinceDate > asOf)) throw new Error("obsolete-since date after as-of");
const count = (fn) => flags.filter(fn).length;
const byCrit = Object.fromEntries(["VITAL", "ESSENTIAL", "DESIRABLE"].map((c) => [c, { materials: count((f) => f.criticality === c), insuranceSpares: count((f) => f.criticality === c && f.insuranceSpare) }]));
const summary = {
  materials: flags.length, withInventoryRows: count((f) => f.inMaterialsJson), withoutInventoryRows: count((f) => !f.inMaterialsJson), byCriticality: byCrit, insuranceSpares: count((f) => f.insuranceSpare),
  vitalOrInsurance: count((f) => f.vitalOrInsurance), obsolete: count((f) => f.obsoleteStatus !== "not obsolete"), obsoleteWithDate: count((f) => !!f.obsoleteSinceDate), obsoleteWithoutDate: count((f) => f.obsoleteStatus === "obsolete, date not recorded"),
  byObsoleteFiscalYear: Object.fromEntries([...new Set(flags.filter((f) => f.obsoleteSinceDate).map((f) => fyOfMonth(f.obsoleteSinceDate.slice(0, 7))))].sort().map((y) => [y, count((f) => f.obsoleteSinceDate && fyOfMonth(f.obsoleteSinceDate.slice(0, 7)) === y)])),
};
checks.material_flags = { ...summary, crossCheckVsMaterialsJsonMismatches: mismatches };
write("material_flags.json", {
  asOf, ...prov("material_flags"),
  note: "Criticality, insurance-spare flag and obsolete-since date for every ZSPR/ZSPN material in the master (55), including materials that have no stock row today (withoutInventoryRows). criticality is VITAL, ESSENTIAL or DESIRABLE with its target service level (serviceLevelPct, from the criticality reference: 99/95/90 as stored); insuranceSpare = insurance_spare_flag Y; vitalOrInsurance marks the group used for the critical-spare availability KPI. obsoleteSinceDate is the master's own date and is null where the source holds none: it is never derived or filled in. obsoleteStatus separates 'obsolete since date recorded', 'obsolete, date not recorded' (master code OBSOLETE but no date: HZL1900003, which also has no stock row at either plant; its date is left blank, not invented) and 'not obsolete'. movementClassCode is the master's code (ACTIVE, SM, NM, OBSOLETE, as of the as-of date) and plantMovementClasses the per-plant class from the inventory classification (ACTIVE, SLOW_MOVING, NON_MOVING, OBSOLETE; thresholds to be confirmed by HZL, see config.json). These flags are material-level (same at both plants); criticality, insuranceSpare and obsoleteSinceDate agree with materials.json on every row (checked by script). Counts only here, no quantities.",
  summary, rows: flags,
});

// ---------- manifest: every v5 file, rows, simulated label, source ----------
const E = (name, n, key, extra = {}) => ({ name, rows: n, generatedAt: GENERATED_AT, simulated: true, label: LABEL, source: src(key), ...extra });
const entries = [E("budgets.json", bud.length, "budgets"), E("hzl_initiatives.json", ini.length, "hzl_initiatives"), E("material_flags.json", flags.length, "material_flags")];
const byName = new Map(manifest.files.filter((f) => f.name !== "SCHEMA.md" && !entries.some((e) => e.name === f.name)).map((f) => [f.name, f]));
for (const e of entries) byName.set(e.name, e);
const scriptFor = (n) => ({ "dims.json": "scripts/build-core-data.mjs", "inventory_summary.json": "scripts/build-core-data.mjs", "materials.json": "scripts/build-core-data.mjs", "config.json": "scripts/build-core-data.mjs",
  "kpis.json": "scripts/build-t1b-data.mjs", "reorder.json": "scripts/build-t1b-data.mjs", "plan_vs_actual.json": "scripts/build-t1b-data.mjs", "consumption_daily.json": "scripts/build-t1b-data.mjs",
  "lead_times.json": "scripts/build-t1c-data.mjs", "pipeline.json": "scripts/build-t1c-data.mjs", "storage_locations.json": "scripts/build-t1c-data.mjs",
  "shutdown_events.json": "scripts/build-t1d-data.mjs", "maintenance_requirements.json": "scripts/build-t1d-data.mjs", "project_requirements.json": "scripts/build-t1d-data.mjs", "seasonality.json": "scripts/build-t1d-data.mjs", "rop_history.json": "scripts/build-t1d-data.mjs",
  "budgets.json": "scripts/build-t1e-data.mjs", "hzl_initiatives.json": "scripts/build-t1e-data.mjs", "material_flags.json": "scripts/build-t1e-data.mjs" })[n];
const ORDER = ["dims.json", "kpis.json", "inventory_summary.json", "materials.json", "reorder.json", "plan_vs_actual.json", "consumption_daily.json", "config.json", "lead_times.json", "pipeline.json", "shutdown_events.json", "maintenance_requirements.json", "project_requirements.json", "seasonality.json", "rop_history.json", "budgets.json", "hzl_initiatives.json", "material_flags.json", "storage_locations.json"];
const files = [];
for (const n of ORDER) {
  const f = byName.get(n);
  if (!f) throw new Error(`manifest has no entry for ${n}`);
  const body = rd(n);
  const rows = Array.isArray(body.rows) ? body.rows.length : f.rows;
  const o = { ...f, rows, simulated: true, label: LABEL, builtBy: scriptFor(n) };
  if (!o.source) throw new Error(`${n}: no source`);
  files.push(o);
}
const extra = [...byName.keys()].filter((n) => !ORDER.includes(n));
if (extra.length) throw new Error("manifest entries outside the v5 file list: " + extra.join(", "));
const onDisk = readdirSync(OUT).filter((n) => n.endsWith(".json") && n !== "manifest.json");
const unlisted = onDisk.filter((n) => !ORDER.includes(n));
if (unlisted.length) throw new Error("data files not in the manifest: " + unlisted.join(", "));
files.push({ name: "SCHEMA.md", rows: null, kind: "documentation", generatedAt: GENERATED_AT, simulated: true, label: LABEL, source: { script: "hand-maintained data contract, schemaVersion 5" } });
manifest.files = files;
manifest.generatedAt = GENERATED_AT;
manifest.status = "complete: T1 data refresh to contract v5 and Module A drill-down data files. Budgets, HZL initiatives, material flags (criticality, insurance spare, obsolete-since) added in slice 5.";
manifest.simulated = true;
manifest.label = LABEL;
manifest.fiscalYear = "April-March";
manifest.scope = { plants: PLANTS, materialTypes: ["ZSPR", "ZSPN"], allPlants: "sum of the real plants; kpis.json also carries the ALL_PLANTS rows published by the source" };
write("manifest.json", manifest);
console.log(JSON.stringify(checks, null, 1));
