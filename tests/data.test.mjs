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
