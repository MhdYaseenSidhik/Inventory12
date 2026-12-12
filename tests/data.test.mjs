import { test } from "./_runner.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const dir = "public/data";

test("public/data exists", () => {
  assert.ok(existsSync(dir));
});

test("every JSON file in public/data parses", () => {
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
    assert.doesNotThrow(() => JSON.parse(readFileSync(join(dir, f), "utf8")), f);
  }
});

test("manifest, when present, is schemaVersion 5 and states an asOf data date", () => {
  const p = join(dir, "manifest.json");
  if (!existsSync(p)) return;
  const m = JSON.parse(readFileSync(p, "utf8"));
  assert.equal(m.schemaVersion, 5);
  assert.match(m.asOf, /^\d{4}-\d{2}-\d{2}$/);
});

test("slice 3 files carry the simulated label and a source, and reconcile", () => {
  const rd = (n) => JSON.parse(readFileSync(join(dir, n), "utf8"));
  for (const n of ["lead_times.json", "pipeline.json", "storage_locations.json"]) {
    if (!existsSync(join(dir, n))) continue;
    const d = rd(n);
    assert.equal(d.simulated, true, n);
    assert.match(d.label, /^Simulated/, n);
    assert.ok(d.source && d.source.syncId && d.source.assetId && d.source.sql, n);
  }
  if (existsSync(join(dir, "lead_times.json"))) {
    const d = rd("lead_times.json");
    for (const g of ["rows", "byMaterial", "bySupplier"]) assert.equal(d[g].reduce((s, r) => s + r.poLines, 0), d.poLines.length, g);
    assert.ok(d.poLines.every((r) => r.poToGrDays == null || r.poToGrDays >= 0));
  }
  if (existsSync(join(dir, "pipeline.json"))) {
    const d = rd("pipeline.json");
    assert.ok(d.rows.filter((r) => r.recordType === "PO").every((r) => r.promisedDate));
    assert.ok(d.rows.filter((r) => r.recordType === "PR").every((r) => r.promisedDate === null));
  }
  if (existsSync(join(dir, "storage_locations.json"))) {
    const d = rd("storage_locations.json");
    assert.ok(d.rows.every((r) => r.locationStatus === "available" || (r.locationStatus === "not available" && r.storageLocationId === null)));
  }
});

test("slice 4 files carry the simulated label and a source, and reconcile", () => {
  const rd = (n) => JSON.parse(readFileSync(join(dir, n), "utf8"));
  const names = ["shutdown_events.json", "maintenance_requirements.json", "project_requirements.json", "seasonality.json", "rop_history.json"];
  for (const n of names) {
    if (!existsSync(join(dir, n))) continue;
    const d = rd(n);
    assert.equal(d.simulated, true, n);
    assert.match(d.label, /^Simulated/, n);
    assert.ok(d.source && d.source.syncId && d.source.assetId && d.source.sql, n);
    assert.ok(d.rows.every((r) => r.plantId === "HZL_DEMO_01" || r.plantId === "HZL_DEMO_02"), `${n}: real plants only`);
  }
  if (existsSync(join(dir, "shutdown_events.json"))) {
    const d = rd("shutdown_events.json");
    assert.deepEqual([...new Set(d.rows.map((r) => r.year))].sort(), [2022, 2023, 2024, 2025, 2026]);
    assert.ok(d.rows.every((r) => r.shutdownPrType === "ZSDN"));
    assert.ok(d.rows.every((r) => r.linkedPrCount === Object.values(r.linkedPrByType).reduce((a, b) => a + b, 0)));
    assert.equal(d.rows.reduce((s, r) => s + r.scheduleLines, 0), d.schedule.length);
  }
  if (existsSync(join(dir, "seasonality.json"))) {
    const d = rd("seasonality.json");
    assert.equal(d.rows.length, 1440);
    assert.equal(d.fyProfile.length, 288);
    assert.ok(d.fyProfile.every((r) => r.fyMonthNo >= 1 && r.fyMonthNo <= 12));
    assert.equal(d.rows.find((r) => r.month === "2023-04").fyMonthNo, 1);
    assert.equal(d.rows.find((r) => r.month === "2023-03").fiscalYear, "FY2023");
  }
  if (existsSync(join(dir, "maintenance_requirements.json"))) {
    const d = rd("maintenance_requirements.json");
    const units = (rows) => rows.reduce((o, r) => ((o[r.uom] = (o[r.uom] || 0) + r.requiredQty), o), {});
    const all = {};
    for (const t of d.totalsByMonth.filter((x) => x.plantId === "ALL_PLANTS")) all[t.uom] = (all[t.uom] || 0) + t.qty;
    for (const [u, q] of Object.entries(units(d.rows))) assert.ok(Math.abs(q - all[u]) < 0.5, u);
  }
  if (existsSync(join(dir, "rop_history.json"))) {
    const d = rd("rop_history.json");
    assert.ok(d.rows.every((r) => r.changeDate <= "2025-12-31"));
  }
});

test("slice 5 files and the final manifest", () => {
  const rd = (n) => JSON.parse(readFileSync(join(dir, n), "utf8"));
  for (const n of ["budgets.json", "hzl_initiatives.json", "material_flags.json"]) {
    const d = rd(n);
    assert.equal(d.simulated, true, n);
    assert.match(d.label, /^Simulated/, n);
    assert.ok(d.source && d.source.syncId && d.source.assetId && d.source.sql, n);
  }
  const b = rd("budgets.json");
  assert.equal(b.rows.length, 1112);
  assert.ok(b.rows.every((r) => r.plantId === "HZL_DEMO_01" || r.plantId === "HZL_DEMO_02"));
  for (const t of b.totalsByMonth.filter((x) => x.plantId === "ALL_PLANTS")) {
    const s = b.totalsByMonth.filter((x) => x.plantId !== "ALL_PLANTS" && x.month === t.month).reduce((z, x) => z + x.actualConsumptionInr, 0);
    assert.ok(Math.abs(s - t.actualConsumptionInr) < 1, t.month);
  }
  assert.equal(rd("hzl_initiatives.json").rows.length, 6);
  const f = rd("material_flags.json");
  assert.equal(f.rows.length, 55);
  assert.ok(f.rows.every((r) => r.obsoleteSinceDate === null || /^\d{4}-\d{2}-\d{2}$/.test(r.obsoleteSinceDate)));
  const nodate = f.rows.filter((r) => r.obsoleteStatus === "obsolete, date not recorded");
  assert.ok(nodate.every((r) => r.obsoleteSinceDate === null));
  const mats = rd("materials.json").rows;
  for (const r of mats) {
    const x = f.rows.find((y) => y.materialId === r.materialId);
    assert.equal(x.criticality, r.criticality);
    assert.equal(x.insuranceSpare, r.insuranceSpare);
    assert.equal(x.obsoleteSinceDate, r.obsoleteSinceDate ?? null);
  }
  const m = rd("manifest.json");
  assert.equal(m.files.length, 22);
  assert.equal(m.forecast.available, false);
  assert.deepEqual(Object.keys(m.forecast.experimentIds), ["poc3", "plan12"]);
  assert.ok(m.files.every((e) => e.simulated === true));
});
