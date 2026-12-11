import { test } from "node:test";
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
