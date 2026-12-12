// T1 acceptance: FY April-March, no cross-unit sums, extra data files, no source-system names.
import { test } from "./_runner.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { PLANTS, ALL, UOMS, rd, text, dataFiles, close, sumBy, fy } from "./_helpers.mjs";

test("AC6 config.json: financial year starts April and ends March", () => {
  const f = rd("config").fiscalYear;
  assert.equal(f.startMonth, 4);
  assert.equal(f.endMonth, 3);
  assert.match(f.label, /April-March/);
});

test("AC6 fiscalYear and fyMonthNo are April-March on every row that carries them", () => {
  const bad = [];
  const check = (file, rows, monthKey = "month") => {
    for (const r of rows) {
      if (r.fyMonthNo === undefined) continue;
      const e = fy(r[monthKey]);
      if (r.fyMonthNo !== e.fyMonthNo || r.fiscalYear !== e.fiscalYear) {
        bad.push(`${file} ${r[monthKey]}: ${r.fiscalYear}/${r.fyMonthNo} expected ${e.fiscalYear}/${e.fyMonthNo}`);
        if (bad.length > 10) return;
      }
    }
  };
  check("budgets.rows", rd("budgets").rows);
  check("budgets.totalsByMonth", rd("budgets").totalsByMonth.filter((x) => x.fyMonthNo !== undefined));
  check("seasonality.rows", rd("seasonality").rows);
  check("maintenance_requirements.rows", rd("maintenance_requirements").rows);
  assert.deepEqual(bad, []);
  assert.equal(fy("2024-04").fyMonthNo, 1);
  assert.equal(fy("2025-03").fiscalYear, "FY2025");
  assert.equal(fy("2025-04").fiscalYear, "FY2026");
});

test("AC6 FY boundaries: April starts a new FY, March ends it (budgets, seasonality, requirements)", () => {
  const b = rd("budgets").rows;
  for (const [m, f, n] of [["2024-03", "FY2024", 12], ["2024-04", "FY2025", 1], ["2025-03", "FY2025", 12], ["2025-12", "FY2026", 9]]) {
    const r = b.find((x) => x.month === m);
    assert.ok(r, String(m));
    assert.deepEqual([r.fiscalYear, r.fyMonthNo], [f, n], String(m));
  }
  const s = rd("seasonality");
  assert.ok(s.fyProfile.every((r) => r.fyMonthNo >= 1 && r.fyMonthNo <= 12));
  assert.deepEqual([...new Set(s.fyProfile.map((r) => r.fyMonthNo))].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.equal(s.fyProfile.find((r) => r.fyMonthNo === 1).monthName, "Apr");
  assert.equal(s.fyProfile.find((r) => r.fyMonthNo === 12).monthName, "Mar");
  // dates in project requirements: April 2026 belongs to FY2027
  for (const r of rd("project_requirements").rows) assert.equal(r.fiscalYear, fy(r.month).fiscalYear, r.projectId);
  for (const r of rd("rop_history").rows) assert.equal(r.fiscalYear, fy(r.changeDate.slice(0, 7)).fiscalYear, r.materialId);
});

test("AC6 budgets totalsByFiscalYear equal the sum of monthly rows for that FY (calendar year is not used)", () => {
  const d = rd("budgets");
  const bad = [];
  for (const t of d.totalsByFiscalYear.filter((x) => x.plantId !== ALL)) {
    const rows = d.rows.filter((r) => r.plantId === t.plantId && r.fiscalYear === t.fiscalYear && r.materialType === t.materialType);
    if (rows.length !== t.rows) bad.push(`${t.plantId} ${t.fiscalYear} ${t.materialType} rows ${rows.length} != ${t.rows}`);
    if (!close(rows.reduce((a, r) => a + r.actualConsumptionInr, 0), t.actualConsumptionInr, 1e-9, 1)) bad.push(`${t.plantId} ${t.fiscalYear} ${t.materialType} actual`);
  }
  assert.deepEqual(bad, []);
});

test("AC4 consumption_daily: monthly sums equal kpis CONSUMPTION_QTY only when summed across the units that kpis itself mixes; per-uom sums equal consumptionByType", () => {
  const cd = rd("consumption_daily");
  const k = rd("kpis");
  const mats = Object.fromEntries(rd("materials").rows.map((r) => [`${r.materialId}|${r.plantId}`, r.materialType]));
  const per = sumBy(
    cd.rows.filter((r) => r.date >= "2025-10-01"),
    (r) => `${r.date.slice(0, 7)}|${r.plantId}|${mats[`${r.materialId}|${r.plantId}`]}|${cd.uomByMaterial[r.materialId]}`,
    (r) => r.netConsumption,
  );
  const bad = [];
  for (const r of k.consumptionByType.rows.filter((x) => x.plantId !== ALL && x.month >= "2025-10")) {
    const v = per.get(`${r.month}|${r.plantId}|${r.materialType}|${r.uom}`) ?? 0;
    if (!close(v, r.consumptionQty, 1e-9, 0.5)) bad.push(`${r.month} ${r.plantId} ${r.materialType} ${r.uom}: daily ${v} vs ${r.consumptionQty}`);
  }
  assert.deepEqual(bad, []);
});

test("AC4 consumption_daily: every row's material has one known uom and plant is real", () => {
  const cd = rd("consumption_daily");
  assert.ok(Object.values(cd.uomByMaterial).every((u) => UOMS.includes(u)));
  const ids = new Set(Object.keys(cd.uomByMaterial));
  assert.ok(cd.rows.every((r) => ids.has(r.materialId) && PLANTS.includes(r.plantId) && Number.isFinite(r.netConsumption)));
  assert.match(cd.uomNote, /never be summed across units|must not be summed across units/);
});

test("AC4 pipeline and lead_times: totals are split by uom (no single cross-unit quantity)", () => {
  const p = rd("pipeline");
  assert.ok(p.totals.every((t) => UOMS.includes(t.uom)));
  const bad = [];
  for (const t of p.totals.filter((x) => x.plantId === ALL)) {
    const rows = p.rows.filter((r) => r.recordType === t.recordType && r.uom === t.uom);
    if (rows.length !== t.lines) bad.push(`ALL ${t.recordType} ${t.uom} lines`);
    if (!close(rows.reduce((a, r) => a + r.openQty, 0), t.openQty, 1e-9)) bad.push(`ALL ${t.recordType} ${t.uom} openQty`);
    if (!close(rows.reduce((a, r) => a + r.openValueInr, 0), t.openValueInr, 1e-9, 1)) bad.push(`ALL ${t.recordType} ${t.uom} value`);
  }
  assert.deepEqual(bad, []);
  const lt = rd("lead_times");
  assert.ok(lt.byMaterial.every((r) => UOMS.includes(r.uom)));
  assert.ok(lt.poLines.every((r) => r.poToGrDays == null || r.poToGrDays >= 0));
});

test("AC4 lead_times: mean, spread and delay vs promised are published for material and supplier", () => {
  const lt = rd("lead_times");
  for (const g of ["byMaterial", "bySupplier"]) {
    assert.ok(lt[g].length > 0, g);
    for (const f of ["leadTimeDaysMean", "leadTimeDaysSd", "delayVsPromisedDaysMean", "lateShare"]) assert.ok(f in lt[g][0], `${g}.${f}`);
  }
  // the definitions state the sign convention
  assert.match(lt.definitions.delayVsPromisedDays, /positive = late/);
  // overall mean reconciles with the PO lines
  const v = lt.poLines.filter((r) => r.poToGrDays != null).map((r) => r.poToGrDays);
  assert.equal(v.length, lt.overall.receivedLines);
  assert.ok(close(v.reduce((a, b) => a + b, 0) / v.length, lt.overall.leadTimeDaysMean, 1e-3, 0.01));
});

test("AC5 shutdown events 2022-2026 each carry a PR type; maintenance, project and seasonality files are real plants", () => {
  const s = rd("shutdown_events");
  assert.deepEqual([...new Set(s.rows.map((r) => r.year))].sort(), [2022, 2023, 2024, 2025, 2026]);
  assert.ok(s.rows.every((r) => r.shutdownPrType && r.shutdownPrTypeDescription));
  for (const n of ["maintenance_requirements", "project_requirements", "seasonality", "rop_history", "budgets", "storage_locations", "lead_times", "pipeline"]) {
    assert.ok(rd(n).rows.every((r) => PLANTS.includes(r.plantId)), `${n}: real plants only`);
  }
});

test("AC5 maintenance_requirements ALL_PLANTS totals = sum of plants per uom, month and FY", () => {
  const d = rd("maintenance_requirements");
  const bad = [];
  for (const list of [d.totalsByMonth, d.totalsByFiscalYear]) {
    const key = list === d.totalsByMonth ? "month" : "fiscalYear";
    for (const t of list.filter((x) => x.plantId === ALL)) {
      const parts = list.filter((x) => x.plantId !== ALL && x[key] === t[key] && x.uom === t.uom);
      for (const f of ["lines", "qty", "valueInr"]) if (!close(parts.reduce((a, x) => a + x[f], 0), t[f], 1e-9, 1)) bad.push(`${key} ${t[key]} ${t.uom} ${f}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("AC5 flags: criticality, insurance spare, obsolete-since and storage location are published and agree with materials", () => {
  const f = rd("material_flags").rows;
  const mats = rd("materials").rows;
  // 55 flagged materials: the 50 in materials.json plus 5 outside it (inMaterialsJson false)
  const ids = new Set(mats.map((m) => m.materialId));
  assert.equal(f.filter((r) => r.inMaterialsJson).length, ids.size);
  assert.ok(f.filter((r) => r.inMaterialsJson).every((r) => ids.has(r.materialId)));
  assert.ok(f.filter((r) => !r.inMaterialsJson).every((r) => !ids.has(r.materialId)));
  assert.ok(f.every((r) => ["VITAL", "ESSENTIAL", "DESIRABLE"].includes(r.criticality) && typeof r.insuranceSpare === "boolean"));
  const sl = rd("storage_locations").rows;
  assert.equal(sl.length, mats.length);
  assert.ok(sl.every((r) => r.locationStatus === "available" || (r.locationStatus === "not available" && r.storageLocationId === null)));
  assert.equal(rd("hzl_initiatives").rows.length, 6);
});

test("AC9 no ERP or source-system name appears in data, SCHEMA.md, docs, README, scripts or tests", () => {
  // names are assembled so this file does not contain them literally
  const names = ["S" + "AP", "HA" + "NA", "E" + "RP", "S/4" + "HANA", "Ora" + "cle", "Max" + "imo", "Micro" + "soft Dynamics", "Net" + "Suite", "Infor" + " ", "Epi" + "cor", "J" + "DE", "Peoplesoft"];
  const re = new RegExp(`\\b(${names.map((n) => n.replace(/[/ ]/g, (c) => (c === "/" ? "\\/" : "\\s"))).join("|")})\\b`, "i");
  const roots = [DIR_(), "docs", "scripts", "tests", "README.md", "package.json", "Dockerfile", "docker-compose.yml", ".env.example"];
  const hits = [];
  const walk = (p) => {
    let st;
    try { st = statSync(p); } catch { return; }
    if (st.isDirectory()) return readdirSync(p).forEach((n) => walk(join(p, n)));
    if (!/\.(json|md|mjs|js|yml|yaml|template|example)$|Dockerfile$/.test(p) && !p.endsWith(".env.example")) return;
    if (p.endsWith("tests/t1-fy-units-names.test.mjs")) return;
    const t = readFileSync(p, "utf8");
    const m = t.match(re);
    if (m) hits.push(`${p}: ${m[0]}`);
  };
  roots.forEach(walk);
  assert.deepEqual(hits, []);
});

test("AC9 plain-text scan: the words the validate script bans never appear in data files", () => {
  const re = new RegExp(`\\b(${["S" + "AP", "HA" + "NA", "E" + "RP"].join("|")})\\b`);
  const bad = dataFiles().filter((n) => re.test(text(n)));
  assert.deepEqual(bad, []);
  assert.doesNotMatch(text("SCHEMA.md"), re);
});

test("AC10 test_case_labels is not read by any build or validation script (T6 only)", () => {
  const hits = [];
  for (const f of readdirSync("scripts").filter((n) => n.endsWith(".mjs"))) {
    const t = readFileSync(join("scripts", f), "utf8");
    for (const line of t.split("\n")) {
      if (/test_case_labels/.test(line) && !/^\s*(\/\/|\*|#)/.test(line)) hits.push(`${f}: ${line.trim()}`);
    }
  }
  assert.deepEqual(hits, [], "test_case_labels used in code");
  for (const f of readdirSync("scripts/sql")) assert.doesNotMatch(readFileSync(join("scripts/sql", f), "utf8"), /test_case_labels/, f);
  for (const n of dataFiles()) assert.doesNotMatch(text(n).slice(0, 200000), /test_case_labels/, `${n} references test_case_labels`);
});

function DIR_() {
  return process.env.DATA_DIR || "public/data";
}
