// Build = validate the data files, then copy public/ to dist/ (static site; the dashboard is built by another ticket).
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";

const v = spawnSync(process.execPath, ["scripts/validate-data.mjs"], { stdio: "inherit" });
if (v.status !== 0) process.exit(v.status ?? 1);
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });
cpSync("public", "dist", { recursive: true });
console.log("built dist/");
