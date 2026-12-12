// T1 acceptance: contract v5 files present, manifest row counts match, labels and assumptions.
import { test } from "./_runner.mjs";
import assert from "node:assert/strict";
import { CORE, EXTRA, DIR, rd, text, has, dataFiles } from "./_helpers.mjs";

const REQUIRED = [...CORE, ...EXTRA].map((n) => `${n}.json`);

test("AC1 every contract v5 data file, SCHEMA.md and manifest.json is present", () => {
  const missing = [...REQUIRED, "SCHEMA.md", "manifest.json"].filter((n) => !has(n));
  assert.deepEqual(missing, [], `missing from ${DIR}: ${missing.join(", ")}`);
});

test("AC1 manifest is schemaVersion 5, has an asOf date and lists every data file once", () => {
  const m = rd("manifest");
  assert.equal(m.schemaVersion, 5);
  assert.match(m.asOf, /^\d{4}-\d{2}-\d{2}$/);
  const names = m.files.map((f) => f.name);
  assert.equal(new Set(names).size, names.length, "duplicate manifest entries");
  for (const n of [...REQUIRED, "SCHEMA.md"]) assert.ok(names.includes(n), `${n} not listed in manifest.json`);
  const onDisk = dataFiles().filter((n) => n !== "manifest.json");
  assert.deepEqual(onDisk.filter((n) => !names.includes(n)), [], "files on disk but not in manifest");
});

test("AC2 manifest row counts equal the actual row counts of each file", () => {
  const bad = [];
  for (const e of rd("manifest").files) {
    if (!e.name.endsWith(".json")) continue;
    const d = rd(e.name);
    let n;
    if (Array.isArray(d.rows)) n = d.rows.length;
    else if (e.name === "dims.json") {
      // dims has no rows array: its manifest count is the number of dimension entries across its lists
      n = ["plants", "materialGroups", "materialTypes", "unitsOfMeasure", "criticality", "movementClasses", "inventoryStatuses", "storageLocations"].reduce((a, k) => a + d[k].length, 0);
    } else n = Object.values(d).filter(Array.isArray).reduce((a, x) => a + x.length, 0) || 1; // files without a rows array (forecast_holdout): the validator's rule; config.json: one document
    if (n !== e.rows) bad.push(`${e.name}: manifest ${e.rows} != actual ${n}`);
  }
  assert.deepEqual(bad, []);
});

test("AC2 consumption_daily is a dense daily spine: days x series = rows", () => {
  const d = rd("consumption_daily");
  const days = (Date.parse(d.to) - Date.parse(d.from)) / 86400000 + 1;
  // a series is one plant-material pair, not one material
  const series = new Set(d.rows.map((r) => `${r.plantId}|${r.materialId}`)).size;
  assert.equal(series, 2 * Object.keys(d.uomByMaterial).length);
  assert.equal(d.rows.length, days * series);
});

test("AC8 every data file and every manifest entry is labelled simulated", () => {
  const bad = [];
  for (const n of dataFiles()) {
    const d = rd(n);
    if (d.simulated !== true) bad.push(`${n}: simulated != true`);
    if (!/^Simulated/.test(d.label || "")) bad.push(`${n}: label does not start with Simulated`);
  }
  for (const e of rd("manifest").files) {
    if (e.simulated !== true) bad.push(`manifest ${e.name}: not simulated`);
  }
  assert.deepEqual(bad, []);
  assert.match(text("SCHEMA.md"), /simulated/i);
});

test("AC8 every figure traces to a sync or a script (source on each file and manifest entry)", () => {
  const bad = [];
  for (const n of dataFiles().filter((x) => x !== "manifest.json")) {
    const s = rd(n).source;
    if (!s || !(s.script || (s.syncId && s.assetId && s.sql))) bad.push(`${n}: no sync or script source`);
  }
  for (const e of rd("manifest").files) {
    const s = e.source;
    if (!s || !(s.script || (s.syncId && s.assetId && s.sql))) bad.push(`manifest ${e.name}: no source`);
  }
  assert.deepEqual(bad, []);
});

test("AC8 every file the dashboard shows carries the simulated disclaimer text", () => {
  const m = rd("manifest");
  assert.match(m.label, /^Simulated/);
  assert.ok(m.disclaimer && /simulated/i.test(m.disclaimer));
  assert.equal(rd("dims").disclaimer.length > 0, true);
});

test("AC7 assumed thresholds are marked * (assumed, HZL to confirm); SOW ones are marked SOW", () => {
  const t = rd("config").thresholds;
  const ASSUMED = "* (assumed, HZL to confirm)";
  const assumedKeys = [
    "movementClassIdleDays", "overstockFactorOfMaxStock", "highHoldingDaysOnHand", "understock", "criticalShortage",
    "autoAdjustThresholdPct", "duplicateThreshold", "prMatchWindow", "ropReviewTolerancePct", "mrpEligibleMonthsOf12",
  ];
  const sowKeys = ["holdingCostPctPerYear", "accuracyTargetPct", "reductionTargetPct"];
  const bad = [];
  for (const k of assumedKeys) if (t[k]?.status !== ASSUMED) bad.push(`${k}: status ${JSON.stringify(t[k]?.status)}`);
  for (const k of sowKeys) if (t[k]?.status !== "SOW") bad.push(`${k}: status ${JSON.stringify(t[k]?.status)}`);
  for (const [c, v] of Object.entries(t.serviceLevelPct)) if (v.status !== ASSUMED) bad.push(`serviceLevelPct.${c}`);
  // every threshold entry has a status, and only these two values exist
  const walk = (o, p) => {
    for (const [k, v] of Object.entries(o)) {
      if (v && typeof v === "object" && "status" in v) {
        if (v.status !== ASSUMED && v.status !== "SOW") bad.push(`${p}${k}: unknown status ${v.status}`);
      } else if (v && typeof v === "object") walk(v, `${p}${k}.`);
    }
  };
  walk(t, "");
  assert.deepEqual(bad, []);
});

test("AC7 threshold values match the ticket: idle-day bands, 8% holding, 90% accuracy, 10% reduction", () => {
  const t = rd("config").thresholds;
  assert.deepEqual(
    [t.movementClassIdleDays.active, t.movementClassIdleDays.slowMoving, t.movementClassIdleDays.nonMoving, t.movementClassIdleDays.obsolete],
    [{ min: 0, max: 90 }, { min: 91, max: 180 }, { min: 181, max: 365 }, { min: 366 }],
  );
  assert.equal(t.holdingCostPctPerYear.value, 8);
  assert.equal(t.accuracyTargetPct.value, 90);
  assert.equal(t.reductionTargetPct.value, 10);
});

test("AC7 SCHEMA.md documents the assumed-threshold marker", () => {
  assert.match(text("SCHEMA.md"), /assumed, HZL to confirm/);
});

test("AC3 scope: real plants only (dims), material types ZSPR and ZSPN only", () => {
  const dims = rd("dims");
  assert.deepEqual(dims.plants.map((p) => p.plantId).sort(), ["HZL_DEMO_01", "HZL_DEMO_02"]);
  assert.deepEqual(dims.materialTypes.map((t) => t.code).sort(), ["ZSPN", "ZSPR"]);
  assert.equal(dims.allPlants.plantId, "ALL_PLANTS");
  assert.match(dims.allPlants.definition, /sum/i);
  assert.deepEqual(rd("config").scope.materialTypes, ["ZSPR", "ZSPN"]);
});
