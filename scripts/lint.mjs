// Minimal lint: syntax-check every .mjs script with `node --check`.
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

let failed = false;
for (const dir of ["scripts", "tests"]) {
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".mjs"))) {
    const r = spawnSync(process.execPath, ["--check", `${dir}/${f}`], { encoding: "utf8" });
    if (r.status !== 0) {
      failed = true;
      console.error(r.stderr);
    }
  }
}
if (failed) process.exit(1);
console.log("lint ok");
