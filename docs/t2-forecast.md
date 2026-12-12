# T2 - 2026 forecast and requirement forecast (simulated data)

Built by `scripts/t2-forecast.mjs` (re-run: `node scripts/t2-forecast.mjs`) from this run's Neon syncs via Context Flow.

- Future covariates: sync `8cca32d0-ba10-4d62-9942-d5e54a47452b`, asset `6b1cf2b5aab5ca26541842de` (1,080 rows = 90 series x 12 months; SQL in `scripts/sql/t2_future_covariates.sql`).
- Context Flow forecast on plan12 `6b1ceca8d15d95afbf8a7ad5`: asset `6b1cf2f4d15d95afbf8a7b0d` (1,080 rows, 2026-01..2026-12). Carried as the reference column `cfPredicted`.
- Method per demand class (champion on Jan-Sep 2025): smooth and intermittent seasonal_growth, declining run_rate, dead 0.
- Requirement forecast: gross = forecast + project needs; net = max(0, gross + safety stock - available - open PO due); INR = net x unit cost. Totals per unit of measure, never summed across units.
- Quality gates are in `manifest.json` `forecast.qualityGates`; the accuracy gate is **not met** before the adjustment (88.9% vs 90%; 93.0% after the >20%* adjustment).
