// S-5 reproduction (read-only, simulated data). One command:
//   node scripts/t2-repro-s5.mjs <training csv from a fresh Context Flow sync on Neon>
// Prints (1) the demand class at every 2025 cutoff for HZL1000305 and HZL1000258 in both plants with the
// trailing-12-month average and the latest 1-3 months, (2) the Oct-Dec 2025 accuracy (1 - monthly WAPE) with the
// CURRENT rule (classify() as committed + champion per class from data/intermediate/t2/champions.json,
// baselines recomputed at cutoff 2025-09), by class, plant and month, and (3) the series that cause the error.
import { readFileSync } from "node:fs";
import { classify, parseCsv, DEMAND_THRESHOLDS } from "./build-t2-training.mjs";
import { runRate, seasonalGrowth, sba } from "./t2-baselines.mjs";

const INP = process.argv[2] || "data/intermediate/t2/training_monthly.csv";
const T = "data/intermediate/t2";
const th = DEMAND_THRESHOLDS;
const sum = (a) => a.reduce((s, v) => s + v, 0);
const f = (x, d = 1) => (x == null ? "n/a" : (+x).toFixed(d));
const pc = (x) => (x == null ? "n/a" : (x * 100).toFixed(2) + "%");
const addMonths = (ym, n) => { const [y, m] = ym.split("-").map(Number); const t = y * 12 + (m - 1) + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`; };

const rows = parseCsv(readFileSync(INP, "utf8"));
const by = new Map();
for (const r of rows) { if (!by.has(r.series_id)) by.set(r.series_id, { id: r.series_id, plantId: r.plant_id, uom: r.uom, months: [], vals: [] }); const s = by.get(r.series_id); s.months.push(r.ds.slice(0, 7)); s.vals.push(Number(r.net_consumption)); }
console.log(`input ${INP}: ${rows.length} rows, ${by.size} series, ${[...by.values()][0].months[0]}..${[...by.values()][0].months.at(-1)}\n`);

// ---- (1) class at each 2025 cutoff
console.log("== Demand class by 2025 cutoff (current classify()) ==");
const WATCH = ["HZL1000305", "HZL1000258"];
for (const mat of WATCH) for (const plant of ["HZL_DEMO_01", "HZL_DEMO_02"]) {
  const s = by.get(`${mat}|${plant}`);
  console.log(`${mat} ${plant} (${s.uom})`);
  for (let m = 1; m <= 12; m++) {
    const cut = `2025-${String(m).padStart(2, "0")}`;
    const i = s.months.indexOf(cut), h = s.vals.slice(0, i + 1);
    const t12 = sum(h.slice(-12)) / 12, l1 = h.at(-1), l3 = sum(h.slice(-3)) / 3;
    const c = classify(s.months.slice(0, i + 1).map((mm, k) => ({ month: mm, qty: h[k] })), cut, th);
    console.log(`  ${cut}  class=${c.demandClass.padEnd(9)} t12avg=${f(t12).padStart(8)}  last1=${f(l1).padStart(7)} (${f((l1 / t12) * 100)}% of t12avg)  last3avg=${f(l3).padStart(7)} (${f((l3 / t12) * 100)}%)  last6/prior6=${c.prior6 ? f((c.last6 / c.prior6) * 100) + "%" : "n/a"}`);
  }
}

// ---- (2) Oct-Dec 2025 accuracy, current rule
const champ = Object.fromEntries(JSON.parse(readFileSync(`${T}/champions.json`, "utf8")).table.map((t) => [t.demandClass, t.champion]));
const BASE = { seasonal_growth: seasonalGrowth, run_rate: runRate, sba };
const POC = ["2025-10", "2025-11", "2025-12"];
const out = [];
for (const s of by.values()) {
  const ci = s.months.indexOf("2025-09");
  const c = classify(s.months.slice(0, ci + 1).map((m, k) => ({ month: m, qty: s.vals[k] })), "2025-09", th).demandClass;
  if (c === "dead") continue;
  const m = champ[c];
  if (!m) throw new Error(`no champion for class ${c}`);
  const p = BASE[m](s.vals.slice(0, ci + 1), 3);
  POC.forEach((month, h) => out.push({ id: s.id, plantId: s.plantId, uom: s.uom, cls: c, method: m, month, actual: s.vals[s.months.indexOf(month)], pred: Math.max(0, p[h]) }));
}
const acc = (l) => { const a = sum(l.map((x) => x.actual)); return a > 0 ? 1 - sum(l.map((x) => Math.abs(x.pred - x.actual))) / a : null; };
const grp = (l, k) => { const g = new Map(); for (const x of l) (g.get(k(x)) || g.set(k(x), []).get(k(x))).push(x); return [...g].sort((a, b) => (a[0] < b[0] ? -1 : 1)); };
console.log(`\n== Oct-Dec 2025 accuracy, current rule (class at cutoff 2025-09 -> champion ${JSON.stringify(champ)}) ==`);
console.log(`overall ${pc(acc(out))}  (target 90%)`);
for (const [k, l] of grp(out, (x) => x.cls)) console.log(`  class ${k.padEnd(12)} series=${new Set(l.map((x) => x.id)).size}  accuracy ${pc(acc(l))}  abs error ${f(sum(l.map((x) => Math.abs(x.pred - x.actual))), 0)} on actual ${f(sum(l.map((x) => x.actual)), 0)}`);
for (const [k, l] of grp(out, (x) => x.plantId)) console.log(`  plant ${k}  accuracy ${pc(acc(l))}`);
for (const [k, l] of grp(out, (x) => x.month)) console.log(`  month ${k}  accuracy ${pc(acc(l))}`);
for (const [k, l] of grp(out, (x) => x.uom)) console.log(`  unit  ${k.padEnd(3)}  accuracy ${pc(acc(l))}  (class/plant/overall ratios mix units)`);
console.log("\n== Class assigned at 2025-09 (cutoff of the Oct-Dec backtest) to the watched series ==");
for (const mat of WATCH) for (const plant of ["HZL_DEMO_01", "HZL_DEMO_02"]) { const l = out.filter((x) => x.id === `${mat}|${plant}`); console.log(`  ${mat} ${plant}: ${l[0].cls} -> ${l[0].method}; Oct-Dec predicted ${f(sum(l.map((x) => x.pred)), 0)} vs actual ${f(sum(l.map((x) => x.actual)), 0)}`); }
console.log("\n== Top 8 series by absolute error Oct-Dec 2025 (current rule) ==");
const ser = grp(out, (x) => x.id).map(([k, l]) => ({ id: k, cls: l[0].cls, uom: l[0].uom, method: l[0].method, err: sum(l.map((x) => Math.abs(x.pred - x.actual))), act: sum(l.map((x) => x.actual)), pred: sum(l.map((x) => x.pred)) })).sort((a, b) => b.err - a.err);
const tot = sum(ser.map((x) => x.err));
for (const x of ser.slice(0, 8)) console.log(`  ${x.id.padEnd(26)} ${x.cls.padEnd(10)} ${x.uom.padEnd(3)} ${x.method.padEnd(16)} err ${f(x.err, 0).padStart(7)} (${f((x.err / tot) * 100)}% of total error)  actual ${f(x.act, 0)} predicted ${f(x.pred, 0)}`);

// concentration of the error: series that stopped (Oct-Dec actual 0) but were forecast > 0 under the current rule
const dead0 = ser.filter((x) => x.act === 0 && x.pred > 0);
console.log(`\n== Series with actual 0 in Oct-Dec but forecast > 0 (current rule): ${dead0.length} series, ${f(sum(dead0.map((x) => x.err)), 0)} of ${f(tot, 0)} total abs error (${f((sum(dead0.map((x) => x.err)) / tot) * 100)}%) ==`);
for (const x of dead0.filter((x) => x.cls === "smooth")) console.log(`  smooth at 2025-09: ${x.id} (${x.uom}) predicted ${f(x.pred, 0)}`);
const share = (ids) => { const l = ser.filter((x) => ids.includes(x.id.split("|")[0])); return sum(l.map((x) => x.err)) / tot; };
console.log(`error share of HZL1000305+HZL1000258 (both plants): ${f(share(WATCH) * 100)}%`);
