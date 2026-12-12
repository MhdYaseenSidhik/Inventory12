// Builds lead_times.json, pipeline.json, storage_locations.json and updates manifest.json
// from CSV assets downloaded from Context Flow syncs (see SYNCS). Simulated data only.
// Usage: node scripts/build-t1c-data.mjs <dir with lead.csv pipe.csv sloc.csv>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const IN = process.argv[2] || "/tmp/t1c";
const OUT = process.env.DATA_DIR || "public/data";
const INTEGRATION_ID = "6b1c57ecd15d95afbf8a7929";
const GENERATED_AT = process.env.GENERATED_AT || new Date().toISOString();
const SQL = (n) => readFileSync(join("scripts", "sql", `${n}.sql`), "utf8").trim();
const SYNCS = {
  lead_times: { syncId: "effc263d-44cc-4815-a428-5ea696d110bb", assetId: "6b1c693aaab5ca26541842d0", sql: "lead_times", csv: "lead.csv" },
  pipeline: { syncId: "263dd4ca-b842-4686-8ffd-88dbc77735f1", assetId: "6b1c6959aab5ca26541842d1", sql: "pipeline", csv: "pipe.csv" },
  storage_locations: { syncId: "d6ea7422-779a-4fa9-9940-9e86ce931d50", assetId: "6b1c696faab5ca26541842d2", sql: "storage_locations", csv: "sloc.csv" },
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
const load = (key) => parseCsv(readFileSync(join(IN, SYNCS[key].csv), "utf8"));
const num = (v) => (v === "" || v == null ? null : Number(v));
const str = (v) => (v === "" || v == null ? null : v);
const round = (x, d = 2) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const write = (name, obj) => writeFileSync(join(OUT, name), JSON.stringify(obj) + "\n");
const prov = (key) => {
  const s = SYNCS[key];
  return { simulated: true, label: LABEL, source: { integrationId: INTEGRATION_ID, syncId: s.syncId, assetId: s.assetId, sql: SQL(s.sql) } };
};
const days = (a, b) => Math.round((Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / 86400000); // a - b
const manifest = JSON.parse(readFileSync(join(OUT, "manifest.json"), "utf8"));
const asOf = manifest.asOf;
const materials = JSON.parse(readFileSync(join(OUT, "materials.json"), "utf8")).rows;
const PLANTS = ["HZL_DEMO_01", "HZL_DEMO_02"];
const checks = {};

// ---------- statistics ----------
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const sd = (a) => { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const k = (s.length - 1) * p; const lo = Math.floor(k), hi = Math.ceil(k); return s[lo] + (s[hi] - s[lo]) * (k - lo); };
const stats = (lt, dl) => ({
  receivedLines: lt.length,
  leadTimeDaysMean: round(mean(lt)), leadTimeDaysSd: round(sd(lt)), leadTimeDaysMedian: round(pct(lt, 0.5)), leadTimeDaysP90: round(pct(lt, 0.9)),
  leadTimeDaysMin: lt.length ? Math.min(...lt) : null, leadTimeDaysMax: lt.length ? Math.max(...lt) : null,
  delayVsPromisedDaysMean: round(mean(dl)), delayVsPromisedDaysSd: round(sd(dl)),
  lateLines: dl.filter((x) => x > 0).length, lateShare: dl.length ? round(dl.filter((x) => x > 0).length / dl.length, 4) : null,
});

// ---------- lead_times ----------
const lt = load("lead_times").map((r) => {
  const first = str(r.first_gr_date), last = str(r.last_gr_date);
  return {
    poNumber: r.po_number, poItem: r.po_item, prNumber: r.pr_number, materialId: r.material_id, plantId: r.plant_id,
    materialType: r.material_type, materialGroup: r.material_group, criticality: r.criticality, uom: r.uom,
    supplierId: r.supplier_id, supplierName: r.supplier_name, standardLeadTimeDays: num(r.standard_lead_time_days),
    poDate: r.po_date, promisedDate: r.promised_delivery_date, firstGrDate: first, lastGrDate: last, poStatus: r.po_status,
    expedited: r.expedited_flag === "Y", orderedQty: num(r.approved_qty), receivedQty: num(r.received_qty), rejectedQty: num(r.rejected_qty), grLines: Number(r.gr_lines),
    poToGrDays: first ? days(first, r.po_date) : null,
    promisedLeadDays: days(r.promised_delivery_date, r.po_date),
    delayVsPromisedDays: first ? days(first, r.promised_delivery_date) : null,
  };
});
const received = lt.filter((r) => r.poToGrDays != null);
const negLt = received.filter((r) => r.poToGrDays < 0).length;
const noGrLines = lt.length - received.length;
const group = (rows, keyFn) => { const m = new Map(); for (const r of rows) { const k = keyFn(r); (m.get(k) || m.set(k, []).get(k)).push(r); } return m; };
const agg = (rs) => ({ ...stats(rs.map((r) => r.poToGrDays), rs.map((r) => r.delayVsPromisedDays)), poLines: rs.length, linesWithoutGr: rs.filter((r) => r.poToGrDays == null).length });
const mps = [...group(lt, (r) => `${r.materialId}|${r.plantId}|${r.supplierId}`)].map(([, rs]) => {
  const r = rs[0];
  return { materialId: r.materialId, plantId: r.plantId, supplierId: r.supplierId, supplierName: r.supplierName, materialType: r.materialType, materialGroup: r.materialGroup, criticality: r.criticality, uom: r.uom, standardLeadTimeDays: r.standardLeadTimeDays, ...agg(rs) };
}).sort((a, b) => (a.materialId + a.plantId + a.supplierId).localeCompare(b.materialId + b.plantId + b.supplierId));
const byMaterial = [...group(lt, (r) => r.materialId)].map(([, rs]) => {
  const r = rs[0];
  return { materialId: r.materialId, materialType: r.materialType, materialGroup: r.materialGroup, criticality: r.criticality, uom: r.uom, suppliers: new Set(rs.map((x) => x.supplierId)).size, ...agg(rs) };
}).sort((a, b) => a.materialId.localeCompare(b.materialId));
const bySupplier = [...group(lt, (r) => r.supplierId)].map(([, rs]) => {
  const r = rs[0];
  const ltD = rs.filter((x) => x.poToGrDays != null);
  return { supplierId: r.supplierId, supplierName: r.supplierName, standardLeadTimeDays: r.standardLeadTimeDays, materials: new Set(rs.map((x) => x.materialId)).size, ...agg(rs), orderedValueNote: undefined };
}).map(({ orderedValueNote, ...x }) => x).sort((a, b) => a.supplierId.localeCompare(b.supplierId));
// reconciliation: every PO line appears once in each grouping
const sumLines = (xs) => xs.reduce((s, x) => s + x.poLines, 0);
checks.lead_times = {
  poLines: lt.length, linesWithGr: received.length, linesWithoutGr: noGrLines, negativeLeadTimes: negLt,
  materialPlantSupplierRows: mps.length, byMaterialRows: byMaterial.length, bySupplierRows: bySupplier.length,
  groupedLines: [sumLines(mps), sumLines(byMaterial), sumLines(bySupplier)],
  overall: stats(received.map((r) => r.poToGrDays), received.map((r) => r.delayVsPromisedDays)),
};
if ([sumLines(mps), sumLines(byMaterial), sumLines(bySupplier)].some((n) => n !== lt.length)) throw new Error("lead-time groupings do not add up to the PO lines");
if (new Set(lt.map((r) => r.poNumber + r.poItem)).size !== lt.length) throw new Error("duplicate PO lines in the lead-time asset");
if (negLt > 0) throw new Error(`${negLt} PO lines have a goods receipt before the PO date`);
write("lead_times.json", {
  asOf, ...prov("lead_times"),
  note: "Purchase-order lines (ZSPR and ZSPN, real plants) with goods receipts up to the as-of date. poToGrDays = first goods-receipt posting date minus PO date; delayVsPromisedDays = first goods-receipt date minus the supplier's promised delivery date (positive = late, negative = early); both in calendar days. Spread is the sample standard deviation (null with fewer than 2 lines). Lines without a goods receipt yet (open orders) are counted in poLines and linesWithoutGr but excluded from the statistics. Quantities are in the material's base unit (uom) and are never summed across units; this file carries days, not quantities, in its statistics. rows: material x plant x supplier; byMaterial: material across plants and suppliers (the per-material lead time for reorder planning); bySupplier: supplier across materials; poLines: every PO line behind them. standardLeadTimeDays is the supplier's contractual lead time and is the fallback where a material has no receipts.",
  definitions: { poToGrDays: "first GR posting date - PO date (days)", delayVsPromisedDays: "first GR posting date - promised delivery date (days, positive = late)", promisedLeadDays: "promised delivery date - PO date (days)", lateShare: "late lines / received lines" },
  overall: checks.lead_times.overall,
  rows: mps, byMaterial, bySupplier, poLines: lt,
});

// ---------- pipeline ----------
const pl = load("pipeline").map((r) => {
  const ordered = num(r.ordered_qty), recd = num(r.received_qty) ?? 0, price = num(r.unit_price_inr);
  const openQty = Math.max(0, ordered - recd);
  const promised = str(r.promised_date);
  const effective = promised || str(r.required_date);
  return {
    recordType: r.record_type, docNumber: r.doc_number, docItem: r.doc_item, prNumber: r.pr_number, prItem: r.pr_item,
    materialId: r.material_id, plantId: r.plant_id, materialType: r.material_type, materialGroup: r.material_group, criticality: r.criticality, uom: r.uom,
    status: r.status, supplierId: str(r.supplier_id), supplierName: str(r.supplier_name), docDate: r.doc_date, promisedDate: promised, requiredDate: str(r.required_date),
    dueDate: effective, dueDateBasis: promised ? "promised delivery date" : "PR required date (no PO yet, no promised date)",
    prType: str(r.pr_type), priority: str(r.priority), shutdownId: str(r.shutdown_id),
    orderedQty: ordered, receivedQty: recd, openQty, unitPriceInr: price, priceBasis: r.price_basis, openValueInr: round(openQty * price),
    standardLeadTimeDays: num(r.standard_lead_time_days),
    daysToDue: days(effective, asOf), overdue: days(effective, asOf) < 0 && openQty > 0,
  };
});
if (new Set(pl.map((r) => r.recordType + r.docNumber + r.docItem)).size !== pl.length) throw new Error("duplicate pipeline lines");
const tot = {};
for (const r of pl) for (const p of [r.plantId, "ALL_PLANTS"]) {
  const k = `${p}|${r.recordType}|${r.uom}`;
  const a = (tot[k] ||= { plantId: p, recordType: r.recordType, uom: r.uom, lines: 0, openQty: 0, openValueInr: 0, overdueLines: 0 });
  a.lines++; a.openQty += r.openQty; a.openValueInr += r.openValueInr; if (r.overdue) a.overdueLines++;
}
const totals = Object.values(tot).map((a) => ({ ...a, openQty: round(a.openQty, 3), openValueInr: round(a.openValueInr) })).sort((a, b) => (a.plantId + a.recordType + a.uom).localeCompare(b.plantId + b.recordType + b.uom));
const plantSum = (type) => pl.filter((r) => r.recordType === type).reduce((s, r) => s + r.openValueInr, 0);
const allSum = (type) => totals.filter((t) => t.plantId === "ALL_PLANTS" && t.recordType === type).reduce((s, t) => s + t.openValueInr, 0);
checks.pipeline = { lines: pl.length, po: pl.filter((r) => r.recordType === "PO").length, pr: pl.filter((r) => r.recordType === "PR").length, overdue: pl.filter((r) => r.overdue).length, poOpenValueInr: round(plantSum("PO")), prOpenValueInr: round(plantSum("PR")), allPlantsPoValueFromTotals: round(allSum("PO")), allPlantsPrValueFromTotals: round(allSum("PR")) };
if (Math.abs(plantSum("PO") - allSum("PO")) > 1 || Math.abs(plantSum("PR") - allSum("PR")) > 1) throw new Error("ALL_PLANTS pipeline totals differ from the sum of plants");
write("pipeline.json", {
  asOf, ...prov("pipeline"),
  note: "Open pipeline at the as-of date, real plants only. recordType PO: purchase-order lines with status OPEN, OPEN_DELAYED or PARTIALLY_RECEIVED, with the promised delivery date; orderedQty is the approved requisition quantity the order was raised for, receivedQty the goods received so far, openQty = ordered - received (never below 0), valued at the PO unit price. recordType PR: requisitions with status OPEN (raised, awaiting approval and order): quantity requested, no promised date (dueDate is the PR required date), valued at the material unit cost. PR quantity is 'on request' and is NOT added to open PO quantity. prType and shutdownId (direct, else inferred) identify shutdown-driven demand. daysToDue = dueDate - asOf; overdue = due before the as-of date with open quantity. totals: per plant and ALL_PLANTS (sum of plants) by record type and uom; quantities never added across uom; INR values may be summed.",
  totals, rows: pl,
});

// ---------- storage_locations ----------
const sl = load("storage_locations").map((r) => ({
  materialId: r.material_id, plantId: r.plant_id, materialType: r.material_type, materialGroup: r.material_group, criticality: r.criticality, uom: r.uom,
  storageLocationId: str(r.storage_location_id), storageLocationCode: str(r.storage_location_code), locationDescription: str(r.location_description),
  criticalStore: r.is_critical_store === "Y", active: r.active_flag === "Y", availableQty: num(r.available_qty), valueInr: round(num(r.inventory_value_inr)),
  locationStatus: str(r.storage_location_id) && str(r.storage_location_code) ? "available" : "not available",
}));
const have = new Set(sl.map((r) => `${r.materialId}|${r.plantId}`));
const missing = materials.filter((m) => !have.has(`${m.materialId}|${m.plantId}`));
for (const m of missing) sl.push({ materialId: m.materialId, plantId: m.plantId, materialType: m.materialType, materialGroup: m.materialGroup, criticality: m.criticality, uom: m.uom, storageLocationId: null, storageLocationCode: null, locationDescription: null, criticalStore: null, active: null, availableQty: null, valueInr: null, locationStatus: "not available" });
sl.sort((a, b) => (a.materialId + a.plantId + (a.storageLocationId || "")).localeCompare(b.materialId + b.plantId + (b.storageLocationId || "")));
const pairs = new Set(sl.map((r) => `${r.materialId}|${r.plantId}`));
const matPairs = new Set(materials.map((m) => `${m.materialId}|${m.plantId}`));
const sameSet = pairs.size === matPairs.size && [...pairs].every((p) => matPairs.has(p));
const qtyBy = {}; for (const r of sl) if (r.availableQty != null) qtyBy[`${r.plantId}|${r.uom}`] = (qtyBy[`${r.plantId}|${r.uom}`] || 0) + r.availableQty;
const matQty = {}; for (const m of materials) matQty[`${m.plantId}|${m.uom}`] = (matQty[`${m.plantId}|${m.uom}`] || 0) + m.availableQty;
const qtyDev = Math.max(0, ...Object.keys(matQty).map((k) => Math.abs((qtyBy[k] || 0) - matQty[k])));
const locTot = {};
for (const r of sl) if (r.availableQty != null) for (const p of [r.plantId, "ALL_PLANTS"]) {
  const k = `${p}|${r.storageLocationCode}|${r.uom}`;
  const a = (locTot[k] ||= { plantId: p, storageLocationCode: r.storageLocationCode, uom: r.uom, materials: 0, availableQty: 0, valueInr: 0 });
  a.materials++; a.availableQty += r.availableQty; a.valueInr += r.valueInr;
}
const locTotals = Object.values(locTot).map((a) => ({ ...a, availableQty: round(a.availableQty, 3), valueInr: round(a.valueInr) })).sort((a, b) => (a.plantId + a.storageLocationCode + a.uom).localeCompare(b.plantId + b.storageLocationCode + b.uom));
checks.storage_locations = { rows: sl.length, materialPlantPairs: pairs.size, matchesMaterialsJson: sameSet, notAvailable: sl.filter((r) => r.locationStatus === "not available").length, addedForMissing: missing.length, maxQtyDeviationVsMaterialsJson: qtyDev };
if (!sameSet) throw new Error("storage location pairs differ from materials.json");
if (qtyDev > 0.5) throw new Error(`storage-location quantities differ from materials.json by ${qtyDev}`);
write("storage_locations.json", {
  asOf, ...prov("storage_locations"),
  note: "Storage location per material x plant (one row per location holding stock), real plants only. storageLocationCode and locationDescription come from the storage-location reference; criticalStore marks critical stores. locationStatus is 'not available' where the source has no storage location for a material x plant (such rows are added with null location and quantity; none are expected today, see checks in the report). availableQty is in the material's base unit (uom); the quantities per plant and uom reconcile with materials.json. totals: per plant and ALL_PLANTS (sum of plants), by location code and uom.",
  totals: locTotals, rows: sl,
});

// ---------- manifest ----------
const entries = [["lead_times.json", mps.length, "lead_times"], ["pipeline.json", pl.length, "pipeline"], ["storage_locations.json", sl.length, "storage_locations"]]
  .map(([name, n, key]) => ({ name, rows: n, generatedAt: GENERATED_AT, source: { integrationId: INTEGRATION_ID, syncId: SYNCS[key].syncId, assetId: SYNCS[key].assetId, sql: SQL(SYNCS[key].sql) } }));
manifest.files = [...manifest.files.filter((f) => !entries.some((e) => e.name === f.name)), ...entries];
manifest.generatedAt = GENERATED_AT;
manifest.status = "partial: T1 slices 1-3 (dims, config, inventory_summary, materials, kpis, reorder, plan_vs_actual, consumption_daily, lead_times, pipeline, storage_locations). The remaining Module A drill-down files follow.";
write("manifest.json", manifest);
console.log(JSON.stringify(checks, null, 1));
