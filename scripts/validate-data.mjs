// Data validation gate: `npm run validate:data` (exit 1 on any problem).
// Checks public/data (or DATA_DIR) against manifest.json and SCHEMA.md:
//   1. every file parses, is listed in the manifest, row counts match, sources are recorded
//   2. every field a file publishes is documented in its SCHEMA.md section; rows share one shape
//   3. real plants only, except the ALL_PLANTS rows the contract allows
//   4. ALL_PLANTS equals the sum of the plants (ratios recomputed from totals, never summed)
//   5. no sum across units of measure (uom on every quantity, per-uom totals reconcile)
//   6. every file, the manifest, SCHEMA.md and README carry the simulated label
//   7. no source-system name (banned list below) anywhere in the repository text
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

const REAL_PLANTS = ["HZL_DEMO_01", "HZL_DEMO_02"];
const ALL = "ALL_PLANTS";
// Names are built from fragments so this file does not match its own scan.
const BANNED = new RegExp(`\\b(${["S" + "AP", "HA" + "NA", "E" + "RP"].join("|")})\\b`);
const NON_ADDITIVE = /pct|ratio|share|mean|sd$|median|p90|min$|max$|factor|rate|average|avg/i;
// Distinct counts cannot be added across plants (one initiative runs at both plants); they are re-derived from rows below.
const DISTINCT_COUNTS = new Set(["initiatives", "materials", "suppliers", "scheduleMaterials", "materialPlantPairs"]);

const num = (v) => typeof v === "number" && Number.isFinite(v);
const close = (a, b) => Math.abs(a - b) <= 1e-6 + 1e-9 * Math.max(Math.abs(a), Math.abs(b)) || Math.abs(a - b) < 0.015;

/** Collect the arrays of row-like objects of a data file: rows, totals, nested rows. */
function arraysOf(d) {
  const out = [];
  for (const [k, v] of Object.entries(d)) {
    if (Array.isArray(v) && v.length && typeof v[0] === "object" && v[0] !== null) out.push([k, v]);
    else if (v && typeof v === "object" && !Array.isArray(v) && Array.isArray(v.rows) && v.rows.length) out.push([`${k}.rows`, v.rows]);
  }
  return out;
}

export function validate(dir = process.env.DATA_DIR || "public/data", root = process.env.REPO_ROOT || ".") {
  const problems = [];
  const bad = (f, msg) => problems.push(`${f}: ${msg}`);
  const stats = { files: 0, arrays: 0, additive: 0 };
  const parsed = {};

  // 1. parse + manifest
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
    try {
      parsed[f] = JSON.parse(readFileSync(join(dir, f), "utf8"));
    } catch (e) {
      bad(f, `invalid JSON (${e.message})`);
    }
  }
  stats.files = Object.keys(parsed).length;
  const m = parsed["manifest.json"];
  if (!m) bad("manifest.json", "missing");
  const schemaPath = join(dir, "SCHEMA.md");
  const schema = existsSync(schemaPath) ? readFileSync(schemaPath, "utf8") : "";
  if (!schema) bad("SCHEMA.md", "missing or empty");

  if (m) {
    if (m.schemaVersion !== 5) bad("manifest.json", "schemaVersion is not 5");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(m.asOf || "")) bad("manifest.json", "asOf is not YYYY-MM-DD");
    if (Number.isNaN(Date.parse(m.generatedAt))) bad("manifest.json", "generatedAt is not an ISO timestamp");
    else if (m.asOf && m.generatedAt.slice(0, 10) === m.asOf) bad("manifest.json", "asOf equals the run date; it must be a data date");
    if (typeof m.disclaimer !== "string" || !m.disclaimer) bad("manifest.json", "disclaimer missing");
    if (typeof m.backcastIncluded !== "boolean") bad("manifest.json", "backcastIncluded must be a boolean");
    const listed = new Set((m.files || []).map((e) => e.name));
    for (const f of Object.keys(parsed)) if (f !== "manifest.json" && !listed.has(f)) bad(f, "on disk but not in manifest.json");
    if (!listed.has("SCHEMA.md")) bad("SCHEMA.md", "not listed in manifest.json");
    for (const e of m.files || []) {
      if (!existsSync(join(dir, e.name))) {
        bad(e.name, "listed in manifest.json but missing");
        continue;
      }
      if (e.name === "SCHEMA.md") continue;
      const body = parsed[e.name];
      // rows = length of the rows array; a file without one (dims.json, config.json) counts its listed entries
      const own = body ? Object.values(body).filter(Array.isArray).reduce((s, a) => s + a.length, 0) : 0;
      const rows = body && Array.isArray(body.rows) ? body.rows.length : body ? (own || 1) : undefined;
      if (rows !== undefined && rows !== e.rows) bad(e.name, `manifest rows ${e.rows} != actual ${rows}`);
      const s = e.source || {};
      if (!(s.script || (s.syncId && s.assetId && s.sql))) bad(e.name, "manifest entry has no sync (syncId, assetId, sql) or script source");
      if (e.simulated !== true || !/^Simulated/.test(e.label || "")) bad(e.name, "manifest entry is not labelled simulated");
      if (body && body.asOf && body.asOf !== m.asOf) bad(e.name, `asOf ${body.asOf} differs from manifest asOf ${m.asOf}`);
    }
  }

  // 6. simulated label
  for (const [f, d] of Object.entries(parsed)) {
    if (d.simulated !== true || !/^Simulated/.test(d.label || "")) bad(f, "missing simulated: true and a label starting with 'Simulated'");
  }
  if (!/simulated/i.test(schema.slice(0, 800))) bad("SCHEMA.md", "does not state at the top that the data is simulated");
  const readme = existsSync(join(root, "README.md")) ? readFileSync(join(root, "README.md"), "utf8") : "";
  if (!/simulated/i.test(readme)) bad("README.md", "does not say the data is simulated");
  const walkJson = (v, f, path = "") => {
    if (Array.isArray(v)) return v.slice(0, 50).forEach((x, i) => walkJson(x, f, `${path}[${i}]`));
    if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (/^channel$/i.test(k) && typeof x === "string" && x !== "Simulated - not connected") bad(f, `${path}.${k} must read 'Simulated - not connected'`);
        walkJson(x, f, `${path}.${k}`);
      }
    }
  };
  for (const [f, d] of Object.entries(parsed)) walkJson(d, f);

  // 2. SCHEMA.md documents every published field
  const sectionOf = (name) => {
    const parts = schema.split(/^(?=#{2,3} )/m).filter((p) => p.startsWith(`### ${name}`));
    return parts.join("\n");
  };
  for (const [f, d] of Object.entries(parsed)) {
    const sec = sectionOf(f);
    if (!sec) {
      bad(f, "has no '### <file>' section in SCHEMA.md");
      continue;
    }
    const words = new Set(sec.match(/[A-Za-z_][A-Za-z0-9_]*/g));
    const need = new Set(Object.keys(d));
    for (const [, arr] of arraysOf(d)) for (const k of Object.keys(arr[0])) need.add(k);
    const missing = [...need].filter((k) => !words.has(k));
    if (missing.length) bad(f, `fields not documented in SCHEMA.md: ${missing.join(", ")}`);
    for (const [name, arr] of arraysOf(d)) {
      stats.arrays++;
      if (f === "manifest.json" && name === "files") continue; // entries differ by design (additionalSources)
      const shape = Object.keys(arr[0]).sort().join(",");
      const odd = arr.findIndex((r) => Object.keys(r).sort().join(",") !== shape);
      if (odd >= 0) bad(f, `${name}[${odd}] has a different field set from ${name}[0]`);
    }
  }

  // 3. real plants only (kpis.json keeps ALL_PLANTS rows; totals blocks carry ALL_PLANTS by design)
  for (const [f, d] of Object.entries(parsed)) {
    if (f === "manifest.json" || f === "config.json") continue;
    for (const [name, arr] of arraysOf(d)) {
      const isTotals = /total|byfiscal|bymonth|monthly/i.test(name) || f === "kpis.json";
      const ids = new Set(arr.map((r) => r.plantId).filter((x) => x !== undefined && x !== null));
      for (const id of ids) {
        if (id === ALL && isTotals) continue;
        if (!REAL_PLANTS.includes(id)) bad(f, `${name}: plantId ${id} is not a real plant`);
      }
    }
  }
  if (parsed["dims.json"] && (parsed["dims.json"].plants || []).some((p) => p.plantId === ALL)) bad("dims.json", "plants must not list ALL_PLANTS");

  // 4. ALL_PLANTS = sum of plants
  const keyOf = (r, skip) =>
    JSON.stringify(Object.entries(r).filter(([k, v]) => k !== "plantId" && !skip.has(k) && (typeof v === "string" || typeof v === "boolean" || v === null)).sort(([a], [b]) => (a < b ? -1 : 1)));
  for (const [f, d] of Object.entries(parsed)) {
    for (const [name, arr] of arraysOf(d)) {
      if (!arr.some((r) => r.plantId === ALL)) continue;
      const isKpi = f === "kpis.json" && name === "rows";
      const skip = new Set(isKpi ? ["basis", "value"] : []);
      const groups = new Map();
      for (const r of arr) {
        if (isKpi && r.plantId === ALL && r.basis !== "sum_of_plants") continue;
        const k = keyOf(r, skip);
        const g = groups.get(k) || { all: null, plants: [] };
        if (r.plantId === ALL) g.all = r;
        else g.plants.push(r);
        groups.set(k, g);
      }
      let reported = 0;
      for (const g of groups.values()) {
        if (!g.all) continue;
        stats.additive++;
        if (g.plants.length === 0) {
          if (reported++ < 3) bad(f, `${name}: ALL_PLANTS row without plant rows ${JSON.stringify(g.all).slice(0, 120)}`);
          continue;
        }
        const fields = Object.entries(g.all).filter(([k, v]) => !NON_ADDITIVE.test(k) && !(DISTINCT_COUNTS.has(k) && name !== "rows") && (num(v) || (v && typeof v === "object")));
        for (const [k, v] of fields) {
          const sum = (key) => g.plants.reduce((s, r) => s + (num(r[k]) ? r[k] : key !== undefined ? r[k]?.[key] || 0 : 0), 0);
          const pairs = num(v) ? [[null, v, sum()]] : Object.entries(v).map(([u, x]) => [u, x, sum(u)]);
          for (const [u, a, s] of pairs) {
            if (!close(a, s) && reported++ < 5) bad(f, `${name}: ALL_PLANTS ${k}${u ? "." + u : ""} ${a} != sum of plants ${s} (${JSON.stringify(g.all).slice(0, 100)})`);
          }
        }
      }
      // every plant group has an ALL_PLANTS row
      let missing = 0;
      for (const g of groups.values()) if (!g.all && g.plants.length) missing++;
      if (missing && !isKpi) bad(f, `${name}: ${missing} plant group(s) have no ALL_PLANTS row`);
      if (isKpi) {
        const have = new Set();
        for (const r of arr) if (r.plantId === ALL) have.add(`${r.month}|${r.kpiCode}|${r.scenario}`);
        const want = new Set(arr.filter((r) => r.plantId !== ALL).map((r) => `${r.month}|${r.kpiCode}|${r.scenario}`));
        const gone = [...want].filter((x) => !have.has(x));
        if (gone.length) bad(f, `kpis rows: ${gone.length} month/KPI combination(s) have no ALL_PLANTS row, e.g. ${gone[0]}`);
        for (const r of arr) if (r.plantId === ALL && !["sum_of_plants", "ratio_from_totals", "source_published"].includes(r.basis)) bad(f, `ALL_PLANTS row with unknown basis ${r.basis}`);
      }
      // percentages are recomputed from totals, never summed or averaged
      for (const r of arr) {
        const pairs = [["variancePct", "varianceInr", "planValueInr"], ["consumptionVariancePct", "consumptionVarianceInr", "consumptionBudgetInr"], ["prVariancePct", "prVarianceInr", "prBudgetInr"]];
        for (const [p, v, b] of pairs) {
          if (num(r[p]) && num(r[v]) && num(r[b]) && r[b] !== 0 && Math.abs(r[p] - (r[v] / r[b]) * 100) > 0.02) {
            bad(f, `${name}: ${p} ${r[p]} is not ${v}/${b} (${r.plantId} ${r.month || r.fiscalYear})`);
            break;
          }
        }
      }
    }
  }

  // 5. units of measure
  const matUom = new Map();
  for (const r of parsed["materials.json"]?.rows || []) {
    if (matUom.has(r.materialId) && matUom.get(r.materialId) !== r.uom) bad("materials.json", `${r.materialId} has two units of measure`);
    matUom.set(r.materialId, r.uom);
  }
  for (const [f, d] of Object.entries(parsed)) {
    for (const [name, arr] of arraysOf(d)) {
      const qtyKeys = Object.keys(arr[0]).filter((k) => /qty|quantity/i.test(k) && !/ByUom$|Pct$/.test(k));
      const hasByUom = Object.keys(arr[0]).some((k) => /ByUom$/.test(k));
      if (qtyKeys.length && !("uom" in arr[0]) && !hasByUom) bad(f, `${name}: quantity field(s) ${qtyKeys.join(", ")} without a uom (sums across units are not allowed)`);
      if ("uom" in arr[0] && "materialId" in arr[0] && matUom.size) {
        const off = arr.find((r) => r.materialId && matUom.has(r.materialId) && r.uom !== matUom.get(r.materialId));
        if (off) bad(f, `${name}: ${off.materialId} uom ${off.uom} differs from materials.json ${matUom.get(off.materialId)}`);
      }
    }
  }
  const cd = parsed["consumption_daily.json"];
  if (cd) {
    if (cd.uom !== null) bad("consumption_daily.json", "uom must be null (mixed units); use uomByMaterial");
    const ids = new Set(cd.rows.map((r) => r.materialId));
    for (const id of ids) if (!cd.uomByMaterial?.[id]) bad("consumption_daily.json", `${id} missing from uomByMaterial`);
    for (const [id, u] of Object.entries(cd.uomByMaterial || {})) if (matUom.has(id) && matUom.get(id) !== u) bad("consumption_daily.json", `${id} uom ${u} differs from materials.json`);
    const series = new Set(cd.rows.map((r) => `${r.plantId}|${r.materialId}`)).size;
    const days = Math.round((Date.parse(cd.to) - Date.parse(cd.from)) / 86400000) + 1;
    if (cd.rows.length !== series * days) bad("consumption_daily.json", `not a dense daily spine: ${cd.rows.length} rows != ${series} series x ${days} days`);
  }
  // per-uom totals reconcile with the rows they summarise
  const reconcile = (file, totalsKey, rowsOf, groupBy, fields) => {
    const d = parsed[file];
    if (!d || !d[totalsKey]) return;
    const sums = new Map();
    for (const r of rowsOf(d)) {
      for (const p of [r.plantId, ALL]) {
        const k = [p, ...groupBy.map((g) => r[g])].join("|");
        const s = sums.get(k) || Object.fromEntries(fields.map((x) => [x[0], 0]));
        for (const [tf, rf] of fields) s[tf] += rf === 1 ? 1 : r[rf] || 0;
        sums.set(k, s);
      }
    }
    for (const t of d[totalsKey]) {
      const s = sums.get([t.plantId, ...groupBy.map((g) => t[g])].join("|"));
      if (!s) {
        bad(file, `${totalsKey}: no rows behind ${JSON.stringify(t).slice(0, 100)}`);
        continue;
      }
      for (const [tf] of fields) if (!close(t[tf], s[tf])) bad(file, `${totalsKey}: ${t.plantId} ${groupBy.map((g) => t[g]).join("/")} ${tf} ${t[tf]} != rows ${s[tf]}`);
    }
  };
  reconcile("inventory_summary.json", "totals", (d) => d.rows, ["uom"], [["materials", "materials"], ["availableQty", "availableQty"], ["valueInr", "valueInr"]]);
  reconcile("reorder.json", "totals", (d) => d.rows, ["uom"], [["recommendations", 1], ["recommendedQty", "recommendedQty"], ["estimatedValueInr", "estimatedValueInr"]]);
  reconcile("pipeline.json", "totals", (d) => d.rows, ["recordType", "uom"], [["lines", 1], ["openQty", "openQty"], ["openValueInr", "openValueInr"]]);
  const inv = parsed["inventory_summary.json"], mats = parsed["materials.json"];
  if (inv && mats) {
    const byPlantUom = new Map();
    for (const r of mats.rows) {
      const k = `${r.plantId}|${r.uom}`;
      byPlantUom.set(k, (byPlantUom.get(k) || 0) + r.availableQty);
    }
    for (const t of inv.totals.filter((x) => x.plantId !== ALL)) {
      const s = byPlantUom.get(`${t.plantId}|${t.uom}`);
      if (s === undefined || !close(s, t.availableQty)) bad("inventory_summary.json", `${t.plantId} ${t.uom} availableQty ${t.availableQty} != materials.json ${s}`);
    }
  }

  // distinct counts are re-derived from rows, not summed
  const hi = parsed["hzl_initiatives.json"];
  if (hi) {
    for (const t of hi.totals) {
      const rs = hi.rows.filter((r) => r.effect === t.effect && (t.plantId === ALL || r.plantId === t.plantId));
      const n = new Set(rs.map((r) => r.initiativeId)).size;
      if (n !== t.initiatives || rs.length !== t.rows) bad("hzl_initiatives.json", `totals ${t.plantId}/${t.effect}: initiatives ${t.initiatives}/rows ${t.rows} != ${n}/${rs.length} from rows`);
    }
  }

  // 6b. T2 forecast files: 12 months per series, intervals, horizon totals reconcile, quality gates in the manifest
  const fc = parsed["forecast.json"], rq = parsed["requirement_forecast.json"], mf = parsed["manifest.json"];
  if (fc && fc.available) {
    const per = new Map();
    for (const x of fc.rows) {
      if (!(x.predicted >= 0)) bad("forecast.json", `${x.seriesId} ${x.month}: predicted must be a non-negative number`);
      if (!(x.lower >= 0 && x.lower <= x.predicted && x.predicted <= x.upper)) bad("forecast.json", `${x.seriesId} ${x.month}: interval must satisfy 0 <= lower <= predicted <= upper`);
      (per.get(x.seriesId) || per.set(x.seriesId, []).get(x.seriesId)).push(x);
    }
    for (const [id, l] of per) {
      const ms = l.map((x) => x.monthAhead).sort((a, b) => a - b).join(",");
      if (l.length !== 12 || ms !== "1,2,3,4,5,6,7,8,9,10,11,12") bad("forecast.json", `${id}: expected 12 months with monthAhead 1..12`);
      if (l.find((x) => x.monthAhead === 1)?.month !== fc.forecastFrom) bad("forecast.json", `${id}: first month is not forecastFrom ${fc.forecastFrom}`);
    }
    for (const t of fc.totals) {
      const want = (per.get(t.seriesId) || []).filter((x) => x.monthAhead <= t.months).reduce((s, x) => s + x.predicted, 0);
      if (!close(want, t.predicted)) bad("forecast.json", `totals ${t.seriesId} ${t.months}m predicted ${t.predicted} != sum of rows ${want}`);
    }
    for (const t of fc.totalsByPlantUom) {
      const want = fc.totals.filter((x) => `${x.months} months` === t.horizon && x.uom === t.uom && (t.plantId === ALL || x.plantId === t.plantId)).reduce((s, x) => s + x.predicted, 0);
      if (!close(want, t.predicted)) bad("forecast.json", `totalsByPlantUom ${t.plantId}/${t.uom}/${t.horizon} ${t.predicted} != totals ${want}`);
    }
    if (mf?.forecast) {
      const f = mf.forecast;
      if (f.available !== true || f.forecastAssetId !== fc.assetId || f.futureAssetId !== fc.futureAssetId) bad("manifest.json", "forecast block does not match forecast.json (available, forecastAssetId, futureAssetId)");
      if (f.forecastFrom !== fc.forecastFrom || f.forecastTo !== fc.forecastTo) bad("manifest.json", "forecast block months differ from forecast.json");
      const g = f.qualityGates || {};
      for (const k of ["accuracyVs90", "adjustmentCoverage", "intervalPresence", "simulatedLabel"]) if (!g[k] || !["met", "not met", "partial"].includes(g[k].status)) bad("manifest.json", `forecast.qualityGates.${k} missing or without a status`);
      if (g.accuracyVs90 && g.accuracyVs90.met !== (g.accuracyVs90.actual >= g.accuracyVs90.target)) bad("manifest.json", "qualityGates.accuracyVs90.met contradicts actual vs target");
      if (g.accuracyVs90 && !g.accuracyVs90.met && !(f.verdict === "not met" && f.verdictReasons?.length)) bad("manifest.json", "accuracy gate not met but verdict is not 'not met' with verdictReasons");
      if (g.intervalPresence && g.intervalPresence.rowsWithInterval !== fc.rows.filter((x) => x.method !== "zero").length) bad("manifest.json", "qualityGates.intervalPresence.rowsWithInterval differs from forecast.json live rows");
    }
  }
  if (rq) {
    for (const x of rq.rows) {
      if (!close(x.grossQty, x.forecastQty + x.projectQty)) bad("requirement_forecast.json", `${x.materialId}|${x.plantId} ${x.months}m: grossQty != forecastQty + projectQty`);
      const net = Math.max(0, x.grossQty + x.safetyStockQty - x.availableQty - x.openPoDueQty);
      if (!close(net, x.netQty)) bad("requirement_forecast.json", `${x.materialId}|${x.plantId} ${x.months}m: netQty ${x.netQty} != ${net}`);
      if (!close(x.netQty * x.unitCostInr, x.netValueInr)) bad("requirement_forecast.json", `${x.materialId}|${x.plantId} ${x.months}m: netValueInr != netQty x unitCostInr`);
    }
    reconcile("requirement_forecast.json", "totals", (d) => d.rows.map((x) => ({ ...x, horizon: `${x.months} months` })), ["uom", "horizon"], [["materials", 1], ["forecastQty", "forecastQty"], ["projectQty", "projectQty"], ["grossQty", "grossQty"], ["netQty", "netQty"], ["netValueInr", "netValueInr"]]);
  }

  // 7. no source-system names in published data or repository text
  const scan = (base) => {
    for (const name of readdirSync(base)) {
      if (["node_modules", ".git", "dist", "package-lock.json"].includes(name)) continue;
      const p = join(base, name);
      if (statSync(p).isDirectory()) scan(p);
      else if (/\.(json|md|mjs|js|ts|yml|yaml|sql|txt|html|css|template|example)$|^Dockerfile$|^\.env\.example$/.test(name) && statSync(p).size < 30e6) {
        const hit = BANNED.exec(readFileSync(p, "utf8"));
        if (hit) bad(relative(root, p) || p, `names a source system ("${hit[1]}")`);
      }
    }
  };
  scan(root);
  if (relative(root, dir).startsWith("..") || !relative(root, dir)) scan(dir);

  return { problems, stats };
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const dir = process.env.DATA_DIR || "public/data";
  const { problems, stats } = validate(dir);
  if (problems.length) {
    console.error(`data validation FAILED (${problems.length} problem(s)):`);
    console.error(problems.map((p) => `  - ${p}`).join("\n"));
    process.exit(1);
  }
  console.log(`data validation ok: ${stats.files} JSON files in ${dir} against manifest.json and SCHEMA.md; ${stats.arrays} row sets, ${stats.additive} ALL_PLANTS rows checked`);
}
