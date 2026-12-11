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

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`validated ${Object.keys(parsed).length} JSON file(s) in ${dir}${m ? " against manifest.json" : " (no manifest yet)"}`);
