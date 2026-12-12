// Shared helpers for the T1 acceptance tests. Read-only: nothing here writes to public/data.
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const DIR = process.env.DATA_DIR || "public/data";
export const PLANTS = ["HZL_DEMO_01", "HZL_DEMO_02"];
export const ALL = "ALL_PLANTS";
export const UOMS = ["EA", "L", "SET"];

// Contract v5 file list (the ticket's deliverables plus the extra data files).
export const CORE = ["dims", "kpis", "inventory_summary", "materials", "reorder", "plan_vs_actual", "consumption_daily", "config"];
export const EXTRA = [
  "lead_times", "pipeline", "shutdown_events", "maintenance_requirements", "project_requirements",
  "seasonality", "rop_history", "budgets", "hzl_initiatives", "material_flags", "storage_locations",
];

const cache = new Map();
export function rd(name) {
  const f = name.endsWith(".json") ? name : `${name}.json`;
  if (!cache.has(f)) cache.set(f, JSON.parse(readFileSync(join(DIR, f), "utf8")));
  return cache.get(f);
}
export const text = (name) => readFileSync(join(DIR, name), "utf8");
export const has = (name) => existsSync(join(DIR, name));
export const dataFiles = () => readdirSync(DIR).filter((n) => n.endsWith(".json"));

// Group rows by a key function and sum a numeric field.
export function sumBy(rows, keyFn, valFn) {
  const o = new Map();
  for (const r of rows) o.set(keyFn(r), (o.get(keyFn(r)) || 0) + valFn(r));
  return o;
}
// Relative closeness with an absolute floor (INR values are rounded to paise).
export const close = (a, b, rel = 1e-6, abs = 0.51) => Math.abs(a - b) <= Math.max(abs, rel * Math.max(Math.abs(a), Math.abs(b)));

// Financial year, April-March, named by the year it ends in.
export function fy(month) {
  const [y, m] = month.split("-").map(Number);
  return { fiscalYear: `FY${m >= 4 ? y + 1 : y}`, fyMonthNo: m >= 4 ? m - 3 : m + 9 };
}
