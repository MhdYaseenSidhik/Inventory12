// Builds dims.json, config.json, inventory_summary.json, materials.json and manifest.json
// from CSV assets downloaded from Context Flow syncs (see SYNCS below). Simulated data only.
// Usage: node scripts/build-core-data.mjs <dir with dims.csv summary.csv materials.csv>
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const IN = process.argv[2] || "/tmp/t1";
const OUT = process.env.DATA_DIR || "public/data";
const INTEGRATION_ID = "6b1c57ecd15d95afbf8a7929";
const GENERATED_AT = process.env.GENERATED_AT || new Date().toISOString();
const SQL = (n) => readFileSync(join("scripts", "sql", `${n}.sql`), "utf8").trim();

const SYNCS = {
  dims: { syncId: "c1823ea1-7056-4fec-bdfd-9f0a90efa679", assetId: "6b1c65e7aab5ca26541842cb" },
  inventory_summary: { syncId: "0cd2d11e-5230-41e2-99e7-2afbce09aaab", assetId: "6b1c661caab5ca26541842cc" },
  materials: { syncId: "10b0029f-56fc-4d9c-8832-2803fd4a779f", assetId: "6b1c662baab5ca26541842cd" },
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
const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
const write = (name, obj) => writeFileSync(join(OUT, name), JSON.stringify(obj, null, name === "config.json" ? 2 : 0) + "\n");
const prov = (key) => ({
  simulated: true,
  label: LABEL,
  source: { integrationId: INTEGRATION_ID, ...SYNCS[key], sql: SQL(key) },
});

mkdirSync(OUT, { recursive: true });

// ---------- dims ----------
const d = load("dims.csv");
const of = (k) => d.filter((r) => r.k === k);
const asOf = of("ASOF")[0].name;
const disclaimer = of("DISCLAIMER")[0].name;
const uomOfGroup = Object.fromEntries(of("GROUP").map((r) => [r.code, r.extra]));
const plants = of("PLANT").map((r) => ({ plantId: r.code, name: r.name, type: r.extra, region: r.extra2 }));
const dims = {
  asOf,
  ...prov("dims"),
  plants,
  allPlants: {
    plantId: "ALL_PLANTS",
    name: "All Plants",
    plantIds: plants.map((p) => p.plantId),
    definition: "Sum of the real plants. Ratios are computed from the summed numerators and denominators. Quantities are never added across units of measure.",
  },
  materialGroups: of("GROUP").map((r) => ({ code: r.code, name: r.name, uom: r.extra })),
  materialTypes: of("TYPE").map((r) => ({ code: r.code, name: r.code })),
  unitsOfMeasure: of("UOM").map((r) => ({ code: r.code, name: { EA: "Each", L: "Litre", SET: "Set" }[r.code] || r.code })),
  criticality: of("CRITICALITY").map((r) => ({ code: r.code, name: r.name, serviceLevelPct: num(r.extra) })),
  movementClasses: of("MOVEMENT_CLASS").map((r) => r.code),
  inventoryStatuses: of("INVENTORY_STATUS").map((r) => r.code),
  storageLocations: of("STORAGE_LOCATION").map((r) => ({ storageLocationId: r.code, code: r.name, plantId: r.extra, active: r.extra2 === "Y" })),
  disclaimer,
};
write("dims.json", dims);

// ---------- inventory_summary ----------
const s = load("summary.csv").map((r) => ({
  plantId: r.plant_id,
  materialGroup: r.material_group,
  materialType: r.material_type,
  criticality: r.criticality,
  movementClass: r.movement_class,
  inventoryStatus: r.inventory_status,
  abcClass: r.abc_class,
  uom: r.uom,
  materials: Number(r.materials),
  availableQty: num(r.available_qty),
  valueInr: round(num(r.value_inr)),
}));
const acc = {};
for (const r of s) {
  for (const p of [r.plantId, "ALL_PLANTS"]) {
    const k = `${p}|${r.uom}`;
    const a = (acc[k] ||= { plantId: p, uom: r.uom, materials: 0, availableQty: 0, valueInr: 0 });
    a.materials += r.materials; a.availableQty += r.availableQty; a.valueInr += r.valueInr;
  }
}
const totals = Object.values(acc).map((a) => ({ ...a, valueInr: round(a.valueInr) }));
write("inventory_summary.json", {
  asOf, ...prov("inventory_summary"),
  note: "rows: real plants only, one row per dimension combination; materials counts material x plant pairs. totals: per plant and ALL_PLANTS (sum of plants), split by uom because quantities are never added across units of measure; valueInr is INR and may be summed.",
  totals, rows: s,
});

// ---------- materials ----------
const m = load("materials.csv").map((r) => ({
  materialId: r.material_id,
  plantId: r.plant_id,
  description: r.description,
  materialGroup: r.material_group,
  materialType: r.material_type,
  criticality: r.criticality,
  insuranceSpare: r.insurance_spare_flag === "Y",
  abcClass: r.abc_class,
  xyzClass: r.xyz_class,
  movementClass: r.movement_class,
  inventoryStatus: r.inventory_status,
  uom: r.uom,
  availableQty: num(r.available_qty),
  valueInr: round(num(r.value_inr)),
  unitCostInr: num(r.unit_cost_inr),
  daysOnHand: num(r.days_on_hand),
  daysSinceLastConsumption: num(r.days_since_last_consumption),
  lastConsumptionDate: str(r.last_consumption_date),
  obsoleteSinceDate: str(r.obsolete_since_date),
  safetyStockQty: num(r.safety_stock_qty),
  reorderPointQty: num(r.reorder_point_qty),
  maxStockQty: num(r.max_stock_qty),
  trailing12mDemandQty: num(r.trailing_12m_demand_qty),
  storageLocations: r.storage_locations.split(";").filter(Boolean).map((x) => {
    const [id, q] = x.split("=");
    return { storageLocationId: id, availableQty: Number(q) };
  }),
}));
write("materials.json", { asOf, ...prov("materials"), rows: m });

// ---------- config ----------
const A = "* (assumed, HZL to confirm)";
write("config.json", {
  asOf, simulated: true, label: LABEL,
  source: { type: "script", script: "scripts/build-core-data.mjs", note: "Values marked * are assumptions; the rest come from the SOW or the dictionary." },
  fiscalYear: { startMonth: 4, endMonth: 3, label: "April-March", fiscalYearOfDate: "FY<yyyy+1> for dates from April yyyy to March yyyy+1" },
  scope: { plants: plants.map((p) => p.plantId), allPlants: "sum of plants", materialTypes: ["ZSPR", "ZSPN"] },
  thresholds: {
    movementClassIdleDays: { active: { min: 0, max: 90 }, slowMoving: { min: 91, max: 180 }, nonMoving: { min: 181, max: 365 }, obsolete: { min: 366 }, status: A },
    overstockFactorOfMaxStock: { value: 1.5, status: A },
    highHoldingDaysOnHand: { value: 180, status: A },
    understock: { rule: "available < safety stock", status: A },
    criticalShortage: { rule: "VITAL or insurance spare below safety stock", status: A },
    serviceLevelPct: Object.fromEntries(dims.criticality.map((c) => [c.code, { value: c.serviceLevelPct, status: A }])),
    holdingCostPctPerYear: { value: 8, status: "SOW" },
    accuracyTargetPct: { value: 90, status: "SOW" },
    reductionTargetPct: { value: 10, status: "SOW" },
    autoAdjustThresholdPct: { value: 20, status: A },
    duplicateThreshold: { value: 0.85, status: A },
    prMatchWindow: { days: 15, qtyPct: 20, status: A },
    ropReviewTolerancePct: { value: 10, status: A },
    mrpEligibleMonthsOf12: { value: 9, status: A },
    // T2 demand classes (scripts/build-t2-training.mjs keeps the same values)
    demandClass: {
      deadMonthsWithoutConsumption: { value: 12, status: A },
      newMonthsOfHistory: { value: 25, status: A },
      decliningRatio: { value: 0.5, status: A },
      adiCutoff: { value: 1.32, status: A },
      cv2Cutoff: { value: 0.49, status: A },
      forecastHorizonMonths: { value: [3, 6, 12], status: "SOW" },
    },
  },
  unitsOfMeasure: { rule: "Quantities are reported in the material's base unit and never summed across units; INR values may be summed.", units: dims.unitsOfMeasure.map((u) => u.code) },
  disclaimer,
});

// ---------- manifest ----------
const files = [
  ["dims.json", dims.plants.length + dims.materialGroups.length + dims.materialTypes.length + dims.unitsOfMeasure.length + dims.criticality.length + dims.movementClasses.length + dims.inventoryStatuses.length + dims.storageLocations.length, "dims"],
  ["inventory_summary.json", s.length, "inventory_summary"],
  ["materials.json", m.length, "materials"],
].map(([name, rows, key]) => ({ name, rows, generatedAt: GENERATED_AT, source: { integrationId: INTEGRATION_ID, ...SYNCS[key], sql: SQL(key) } }));
files.push({ name: "config.json", rows: 1, generatedAt: GENERATED_AT, source: { script: "scripts/build-core-data.mjs" } });
write("manifest.json", {
  schemaVersion: 5, generatedAt: GENERATED_AT, asOf, simulated: true, label: LABEL, disclaimer,
  backcastIncluded: false,
  status: "partial: T1 slice 1 (dims, config, inventory_summary, materials). kpis, reorder, plan_vs_actual, consumption_daily and the Module A drill-down files follow.",
  files, forecast: null,
});
console.log(JSON.stringify({ plants: plants.length, summaryRows: s.length, materialRows: m.length, totals }, null, 0));
