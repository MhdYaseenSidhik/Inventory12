// T1 acceptance: ALL_PLANTS equals the sum of plants; ratios come from totals; no cross-unit sums.
import { test } from "./_runner.mjs";
import assert from "node:assert/strict";
import { PLANTS, ALL, UOMS, rd, close, sumBy } from "./_helpers.mjs";

const k = rd("kpis");
const catalog = Object.fromEntries(k.catalog.map((c) => [c.code, c]));
const ratios = k.recompute.ratios; // code -> [numerator, denominator, factor]
const val = (month, plant, code) => k.rows.find((r) => r.month === month && r.plantId === plant && r.kpiCode === code)?.value;

test("AC3 kpis.json: every plant-month-KPI has an ALL_PLANTS row, and ALL_PLANTS appears only there", () => {
  const keys = new Set(k.rows.filter((r) => r.plantId !== ALL).map((r) => `${r.month}|${r.kpiCode}`));
  const allKeys = new Set(k.rows.filter((r) => r.plantId === ALL).map((r) => `${r.month}|${r.kpiCode}`));
  assert.deepEqual([...keys].filter((x) => !allKeys.has(x)), [], "KPI-months without an ALL_PLANTS row");
  assert.deepEqual([...allKeys].filter((x) => !keys.has(x)), [], "ALL_PLANTS rows without plant rows");
  assert.deepEqual([...new Set(k.rows.map((r) => r.plantId))].sort(), [ALL, ...PLANTS].sort());
  assert.deepEqual(k.rows.filter((r) => r.plantId !== ALL && r.basis !== "source").length, 0);
  assert.deepEqual(k.rows.filter((r) => r.kpiCode && !catalog[r.kpiCode]).length, 0, "KPI code not in catalog");
});

test("AC3 additive KPIs: ALL_PLANTS equals the sum of the plants for every month", () => {
  const bad = [];
  for (const r of k.rows.filter((x) => x.plantId === ALL && x.basis === "sum_of_plants")) {
    const s = PLANTS.reduce((a, p) => a + (val(r.month, p, r.kpiCode) ?? NaN), 0);
    if (!close(s, r.value, 1e-9)) bad.push(`${r.month} ${r.kpiCode}: sum ${s} != ${r.value}`);
  }
  assert.deepEqual(bad, []);
  assert.ok(k.rows.filter((x) => x.plantId === ALL && x.basis === "sum_of_plants").length > 500);
});

test("AC3 ratio KPIs: ALL_PLANTS is numerator total / denominator total, never an average of plants", () => {
  assert.deepEqual(Object.keys(ratios).sort(), ["DAYS_ON_HAND", "INVENTORY_TURNOVER", "NON_MOVING_SHARE_PCT", "OBSOLETE_SHARE_PCT", "SLOW_MOVING_SHARE_PCT"]);
  const bad = [];
  let n = 0;
  for (const r of k.rows.filter((x) => x.plantId === ALL && x.basis === "ratio_from_totals")) {
    const [num, den, f] = ratios[r.kpiCode];
    const nn = PLANTS.reduce((a, p) => a + val(r.month, p, num), 0);
    const dd = PLANTS.reduce((a, p) => a + val(r.month, p, den), 0);
    const exp = dd === 0 ? null : (nn / dd) * f;
    n++;
    if (exp === null || !close(exp, r.value, 1e-3, 0.01)) bad.push(`${r.month} ${r.kpiCode}: from totals ${exp} vs ${r.value}`);
  }
  assert.deepEqual(bad, []);
  assert.ok(n > 150);
});

test("AC3 every ratio KPI has an ALL_PLANTS basis of ratio_from_totals or source (never sum_of_plants)", () => {
  const bad = k.rows.filter((r) => r.plantId === ALL && ratios[r.kpiCode] && r.basis === "sum_of_plants");
  assert.equal(bad.length, 0, "a ratio KPI was summed across plants");
  // and no percentage/ratio KPI is ever labelled additive
  const pct = k.rows.filter((r) => r.plantId === ALL && /_PCT$/.test(r.kpiCode) && r.basis === "sum_of_plants");
  assert.equal(pct.length, 0);
});

test("AC3 CRITICAL_SPARE_AVAILABILITY_PCT keeps the published value for ALL_PLANTS (documented, not summed)", () => {
  const rows = k.rows.filter((r) => r.plantId === ALL && r.kpiCode === "CRITICAL_SPARE_AVAILABILITY_PCT");
  assert.ok(rows.every((r) => r.basis === "source_published"));
  assert.ok(rows.every((r) => r.value >= 0 && r.value <= 100));
  assert.match(k.note, /CRITICAL_SPARE_AVAILABILITY_PCT/);
});

test("AC4 kpis.json quantity KPIs are never one cross-unit number: consumptionByType is split by uom", () => {
  const c = k.consumptionByType.rows;
  assert.ok(c.every((r) => UOMS.includes(r.uom)), "unknown uom");
  // quantity KPI total equals the sum over uom for the same plant-month (summing across uom is only legal here as the source's own mixed-unit total)
  const bad = [];
  for (const [key, q] of sumBy(c.filter((r) => r.plantId !== ALL), (r) => `${r.month}|${r.plantId}`, (r) => r.consumptionQty)) {
    const [month, plant] = key.split("|");
    const v = val(month, plant, "CONSUMPTION_QTY");
    if (v !== undefined && !close(q, v, 1e-9, 0.5)) bad.push(`${key}: ${q} != ${v}`);
  }
  assert.deepEqual(bad, []);
  // ALL_PLANTS per (month,type,uom) = sum of the plants for that uom
  const per = sumBy(c.filter((r) => r.plantId !== ALL), (r) => `${r.month}|${r.materialType}|${r.uom}`, (r) => r.consumptionQty);
  for (const r of c.filter((x) => x.plantId === ALL)) {
    assert.ok(close(per.get(`${r.month}|${r.materialType}|${r.uom}`) ?? NaN, r.consumptionQty, 1e-9, 0.5), `${r.month} ${r.materialType} ${r.uom}`);
  }
});

test("AC4 inventory_summary: totals are split by uom; ALL_PLANTS = sum of plants per uom; rows reconcile to totals", () => {
  const s = rd("inventory_summary");
  assert.ok(s.totals.every((t) => UOMS.includes(t.uom)));
  assert.ok(s.rows.every((r) => UOMS.includes(r.uom) && PLANTS.includes(r.plantId)));
  const bad = [];
  for (const t of s.totals.filter((x) => x.plantId === ALL)) {
    const parts = s.totals.filter((x) => x.plantId !== ALL && x.uom === t.uom);
    for (const f of ["materials", "availableQty", "valueInr"]) {
      if (!close(parts.reduce((a, x) => a + x[f], 0), t[f], 1e-9)) bad.push(`ALL ${t.uom} ${f}`);
    }
  }
  for (const t of s.totals.filter((x) => x.plantId !== ALL)) {
    const rows = s.rows.filter((r) => r.plantId === t.plantId && r.uom === t.uom);
    if (!close(rows.reduce((a, r) => a + r.availableQty, 0), t.availableQty, 1e-9)) bad.push(`${t.plantId} ${t.uom} qty vs rows`);
    if (!close(rows.reduce((a, r) => a + r.valueInr, 0), t.valueInr, 1e-9)) bad.push(`${t.plantId} ${t.uom} value vs rows`);
  }
  assert.deepEqual(bad, []);
});

test("AC4 inventory_summary value equals materials.json value (INR second, same stock)", () => {
  const s = rd("inventory_summary").rows.reduce((a, r) => a + r.valueInr, 0);
  const m = rd("materials").rows.reduce((a, r) => a + r.valueInr, 0);
  assert.ok(close(s, m, 1e-9), `${s} vs ${m}`);
});

test("AC4 materials: every row has exactly one base uom from EA/L/SET, and uom agrees across files", () => {
  const mats = rd("materials").rows;
  assert.ok(mats.every((r) => UOMS.includes(r.uom)));
  const byId = Object.fromEntries(mats.map((r) => [r.materialId, r.uom]));
  const cd = rd("consumption_daily").uomByMaterial;
  for (const [id, u] of Object.entries(cd)) assert.equal(byId[id], u, `consumption_daily uom for ${id}`);
  for (const r of rd("reorder").rows) assert.equal(byId[r.materialId], r.uom, `reorder uom for ${r.materialId}`);
  assert.equal(rd("consumption_daily").uom, null, "mixed-unit file must not claim one uom");
});

test("AC3/AC4 reorder totals: per uom, ALL_PLANTS = sum of plants, and totals equal the rows", () => {
  const d = rd("reorder");
  const bad = [];
  for (const t of d.totals.filter((x) => x.plantId === ALL)) {
    const parts = d.totals.filter((x) => x.plantId !== ALL && x.uom === t.uom);
    for (const f of ["recommendations", "recommendedQty", "estimatedValueInr"]) {
      if (!close(parts.reduce((a, x) => a + x[f], 0), t[f], 1e-9)) bad.push(`ALL ${t.uom} ${f}`);
    }
  }
  for (const t of d.totals.filter((x) => x.plantId !== ALL)) {
    const rows = d.rows.filter((r) => r.plantId === t.plantId && r.uom === t.uom);
    if (rows.length !== t.recommendations) bad.push(`${t.plantId} ${t.uom} count`);
    if (!close(rows.reduce((a, r) => a + r.recommendedQty, 0), t.recommendedQty, 1e-9)) bad.push(`${t.plantId} ${t.uom} qty`);
    if (!close(rows.reduce((a, r) => a + r.estimatedValueInr, 0), t.estimatedValueInr, 1e-9)) bad.push(`${t.plantId} ${t.uom} value`);
  }
  assert.deepEqual(bad, []);
  assert.ok(d.rows.every((r) => PLANTS.includes(r.plantId)), "reorder rows must be real plants only");
});

test("AC3 plan_vs_actual: ALL_PLANTS monthlyTotals = sum of plants; variancePct from totals; variance = plan - PO", () => {
  const d = rd("plan_vs_actual");
  const bad = [];
  for (const t of d.monthlyTotals.filter((x) => x.plantId === ALL)) {
    const parts = d.monthlyTotals.filter((x) => x.plantId !== ALL && x.month === t.month);
    assert.equal(parts.length, 2, t.month);
    for (const f of ["planValueInr", "actualPoValueInr", "actualGrValueInr", "varianceInr"]) {
      if (!close(parts.reduce((a, x) => a + x[f], 0), t[f], 1e-9, 1)) bad.push(`${t.month} ${f}`);
    }
    const pct = t.planValueInr === 0 ? null : (t.varianceInr / t.planValueInr) * 100;
    if (pct !== null && Math.abs(pct - t.variancePct) > 0.01) bad.push(`${t.month} variancePct ${pct} vs ${t.variancePct}`);
  }
  for (const [key, plan] of sumBy(d.rows, (r) => `${r.month}|${r.plantId}`, (r) => r.planValueInr)) {
    const [month, plantId] = key.split("|");
    const t = d.monthlyTotals.find((x) => x.month === month && x.plantId === plantId);
    if (!t || !close(plan, t.planValueInr, 1e-9, 1)) bad.push(`${key} rows vs monthlyTotals`);
  }
  assert.deepEqual(bad, []);
  assert.ok(d.rows.every((r) => PLANTS.includes(r.plantId)));
  assert.ok(d.rows.every((r) => Math.abs(r.varianceInr - (r.planValueInr - r.actualPoValueInr)) < 0.02), "variance = plan - PO");
});

test("AC3 budgets: ALL_PLANTS totals = sum of plants by month and by financial year", () => {
  const d = rd("budgets");
  const bad = [];
  for (const [list, key] of [[d.totalsByMonth, "month"], [d.totalsByFiscalYear, "fiscalYear"]]) {
    const groups = new Set(list.filter((x) => x.plantId === ALL).map((x) => `${x[key]}|${x.materialType ?? ""}`));
    for (const t of list.filter((x) => x.plantId === ALL)) {
      const parts = list.filter((x) => x.plantId !== ALL && x[key] === t[key] && (x.materialType ?? "") === (t.materialType ?? ""));
      for (const f of ["consumptionBudgetInr", "actualConsumptionInr", "prBudgetInr", "actualPrInr"]) {
        if (f in t && !close(parts.reduce((a, x) => a + x[f], 0), t[f], 1e-9, 1)) bad.push(`${key} ${t[key]} ${t.materialType ?? ""} ${f}`);
      }
    }
    assert.ok(groups.size > 0);
  }
  assert.deepEqual(bad, []);
});
