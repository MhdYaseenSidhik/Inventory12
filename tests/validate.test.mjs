// Proves the data validation gate fails when it should: each test copies public/data,
// breaks one thing, and expects validate() to report it.
import { test, before, after } from "./_runner.mjs";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validate } from "../scripts/validate-data.mjs";

let base;
before(() => {
  base = mkdtempSync(join(tmpdir(), "validate-"));
});
after(() => rmSync(base, { recursive: true, force: true }));

/** Copy the real data into a scratch repo root, apply `mutate(read, write)`, validate. */
function run(name, mutate) {
  const root = join(base, name);
  mkdirSync(root, { recursive: true });
  cpSync("public/data", join(root, "public/data"), { recursive: true });
  writeFileSync(join(root, "README.md"), readFileSync("README.md", "utf8"));
  const dir = join(root, "public/data");
  const read = (f) => JSON.parse(readFileSync(join(dir, f), "utf8"));
  const write = (f, d) => writeFileSync(join(dir, f), JSON.stringify(d));
  mutate?.(read, write, dir, root);
  return validate(dir, root).problems;
}

test("the committed data passes", () => {
  assert.deepEqual(run("clean"), []);
});

test("fails when ALL_PLANTS differs from the sum of the plants", () => {
  const p = run("allsum", (read, write) => {
    const d = read("inventory_summary.json");
    d.totals.find((t) => t.plantId === "ALL_PLANTS").valueInr += 1000;
    write("inventory_summary.json", d);
  });
  assert.ok(p.some((x) => /ALL_PLANTS valueInr .* != sum of plants/.test(x)), p.join("\n"));
});

test("fails when a KPI ALL_PLANTS row is missing", () => {
  const p = run("kpiall", (read, write) => {
    const d = read("kpis.json");
    const i = d.rows.findIndex((r) => r.plantId === "ALL_PLANTS");
    d.rows.splice(i, 1);
    write("kpis.json", d);
  });
  assert.ok(p.some((x) => /no ALL_PLANTS row|manifest rows/.test(x)), p.join("\n"));
});

test("fails on a quantity without a unit of measure", () => {
  const p = run("nouom", (read, write) => {
    const d = read("reorder.json");
    for (const r of d.rows) delete r.uom;
    write("reorder.json", d);
  });
  assert.ok(p.some((x) => /without a uom/.test(x)), p.join("\n"));
});

test("fails when per-unit totals no longer reconcile (a cross-unit sum)", () => {
  const p = run("crossuom", (read, write) => {
    const d = read("pipeline.json");
    const t = d.totals.find((x) => x.plantId === "HZL_DEMO_01" && x.recordType === "PO");
    t.openQty += 5000;
    write("pipeline.json", d);
  });
  assert.ok(p.some((x) => /openQty .* != rows/.test(x)), p.join("\n"));
});

test("fails when the simulated label is removed", () => {
  const p = run("label", (read, write) => {
    const d = read("budgets.json");
    d.label = "Actual performance";
    write("budgets.json", d);
  });
  assert.ok(p.some((x) => /budgets.json: missing simulated/.test(x)), p.join("\n"));
});

test("fails when a source-system name appears", () => {
  const name = ["S", "AP"].join("");
  const p = run("banned", (read, write) => {
    const d = read("dims.json");
    d.disclaimer = `Loaded from ${name} export`;
    write("dims.json", d);
  });
  assert.ok(p.some((x) => /names a source system/.test(x)), p.join("\n"));
});

test("fails when a manifest row count is wrong or a file is unlisted", () => {
  const p = run("manifest", (read, write) => {
    const m = read("manifest.json");
    m.files.find((f) => f.name === "reorder.json").rows += 1;
    m.files = m.files.filter((f) => f.name !== "pipeline.json");
    write("manifest.json", m);
  });
  assert.ok(p.some((x) => /reorder.json: manifest rows/.test(x)), p.join("\n"));
  assert.ok(p.some((x) => /pipeline.json: on disk but not in manifest/.test(x)), p.join("\n"));
});

test("fails when a field is not documented in SCHEMA.md", () => {
  const p = run("schema", (read, write) => {
    const d = read("reorder.json");
    for (const r of d.rows) r.undocumentedField = 1;
    write("reorder.json", d);
  });
  assert.ok(p.some((x) => /fields not documented in SCHEMA.md: .*undocumentedField/.test(x)), p.join("\n"));
});

test("fails on a plant that is not a real plant", () => {
  const p = run("plant", (read, write) => {
    const d = read("materials.json");
    d.rows[0].plantId = "ALL_PLANTS";
    write("materials.json", d);
  });
  assert.ok(p.some((x) => /plantId ALL_PLANTS is not a real plant/.test(x)), p.join("\n"));
});
