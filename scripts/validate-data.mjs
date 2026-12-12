// Validates every JSON file under public/data: parses, and if manifest.json exists,
// checks that each listed file exists and its row count matches.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const dir = process.env.DATA_DIR || "public/data";
const problems = [];
const parsed = {};

for (const f of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
  try {
    parsed[f] = JSON.parse(readFileSync(join(dir, f), "utf8"));
  } catch (e) {
    problems.push(`${f}: invalid JSON (${e.message})`);
  }
}

const m = parsed["manifest.json"];
if (m) {
  for (const entry of m.files || []) {
    if (!existsSync(join(dir, entry.name))) {
      problems.push(`manifest lists ${entry.name} but it is missing`);
      continue;
    }
    const body = parsed[entry.name];
    const rows = body && Array.isArray(body.rows) ? body.rows.length : undefined;
    if (rows !== undefined && rows !== entry.rows) {
      problems.push(`${entry.name}: manifest rows ${entry.rows} != actual ${rows}`);
    }
  }
}

// v5 completeness: every data file on disk is in the manifest, labelled simulated, with a source sync or script
if (m) {
  const listed = new Set((m.files || []).map((f) => f.name));
  for (const f of Object.keys(parsed).filter((n) => n !== "manifest.json")) if (!listed.has(f)) problems.push(`${f}: on disk but not in manifest.json`);
  if (!listed.has("SCHEMA.md") || !existsSync(join(dir, "SCHEMA.md"))) problems.push("SCHEMA.md missing from disk or manifest");
  for (const e of m.files || []) {
    if (e.simulated !== true || !/^Simulated/.test(e.label || "")) problems.push(`${e.name}: manifest entry is not labelled simulated`);
    const s = e.source || {};
    if (!(s.script || (s.syncId && s.assetId && s.sql))) problems.push(`${e.name}: manifest entry has no sync or script source`);
  }
  if (m.schemaVersion !== 5) problems.push("manifest schemaVersion is not 5");
}
// no source-system names anywhere in the published files
// the names are assembled from fragments so this script does not itself contain them
const banned = new RegExp(`\\b(${["S" + "AP", "HA" + "NA", "E" + "RP"].join("|")})\\b`);
for (const f of readdirSync(dir).filter((n) => n.endsWith(".json") || n.endsWith(".md"))) {
  if (banned.test(readFileSync(join(dir, f), "utf8"))) problems.push(`${f}: names a source system`);
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`validated ${Object.keys(parsed).length} JSON file(s) in ${dir}${m ? " against manifest.json" : " (no manifest yet)"}`);
