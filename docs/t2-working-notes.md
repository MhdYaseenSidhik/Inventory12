# T2 working notes: monthly training set (step 1, ticket S-4)

All data is simulated. Source: Neon `neondb`, schema `public`, read only through Context Flow (integration `6b1c57ecd15d95afbf8a7929`). `repo_note` was unavailable ("Retrieval is unavailable in this environment"), so these notes live here.

## Fresh sync (run 2026-12-12, started 06:26Z)
| Dataset | syncId | assetId | rows | truncated |
|---|---|---|---|---|
| t2-training-monthly-20261212-1157 | fa4fc674-13b6-4f13-b819-870ad1840890 | 6b1ce94baab5ca26541842dc | 4800 | no |

SQL: `scripts/sql/t2_training_monthly.sql` (tested with query_preview first). Asset downloaded and checked against the size and sha256 reported by Context Flow.

## Grain and checks
- Grain: series (`material_id|plant_id`) x calendar month; `ds` = first day of the month. 100 series x 48 months = 4800 rows, 2022-01-01 to 2025-12-01 (MIN and MAX `posting_date` of the 261/262 rows are 2022-01-01 and 2025-12-31, so December 2025 is complete). Dense spine: months without movements are 0; every series has all 48 months, none twice.
- Target `net_consumption` = 261 minus 262 over `fact_material_movement_part_001..003` (UNION ALL of every part the tables action listed). Scope: `dim_material.material_type` ZSPR/ZSPN, real plants only (`ALL_PLANTS` excluded).
- Reconciled against a separate query over the raw movement partitions: all 48 monthly totals match and the grand total is 40,357,781 (mixes EA, L and SET: a check figure only, never a business quantity). 109,208 movement rows, `is_backcast_period = 'Y'`: 0 (so `backcastIncluded` is false). No negative months.
- Units of measure per series from `ref_material_group.base_uom`: EA 92 series, SET 4, L 4. Quantities are never summed across units.
- Fiscal year April-March (FY named by the year it ends): the history holds 3 months of FY2022 (Jan-Mar 2022), 12 each of FY2023-FY2025 and 9 of FY2026 (Apr-Dec 2025). `training_checks.json` `fiscalYear` has months per FY and net consumption by FY and unit.

## Known covariates (all known for future months)
- `shutdown_days`: distinct days of the month inside a `dim_shutdown_event` of the series' plant (each event expanded with generate_series over its days). Total 9300 series-days.
- `planned_maintenance_qty`: sum of `fact_maintenance_requirement.required_qty` per material and plant in the month of `dim_maintenance_order.requirement_date` (plant from `dim_equipment`), else 0.
- `season_index`: `seasonality_monthly.season_factor` by plant, material group and month; never defaulted to 1 (0 defaults).
- No whole-history columns (nm_sm_class, avg_daily_demand, safety stock, ROP, ABC/XYZ, demand_class, forecast_method) are in the training set.

## Demand classes (`data/intermediate/t2/demand_classes.json`)
Per series and cutoff, using only months up to the cutoff; thresholds from `public/data/config.json` `thresholds.demandClass`, all marked `* (assumed, HZL to confirm)`: dead = no consumption in the last 12 months; new = fewer than 25 months of history; declining = last 6 months below 50% of the same 6 months a year earlier; ADI 1.32 and CV2 0.49 for smooth / erratic / intermittent / lumpy.

| Cutoff | smooth | erratic | intermittent | lumpy | declining | new | dead |
|---|---|---|---|---|---|---|---|
| poc3 (2025-09) | 78 | 0 | 4 | 0 | 8 | 0 | 10 |
| plan12 (2024-12) | 84 | 0 | 3 | 0 | 3 | 0 | 10 |
| full (2025-12) | 62 | 0 | 3 | 0 | 25 | 0 | 10 |

The 10 dead series last consumed in 2022-2023 and stay in the training CSV as zero series; they must be left out of both experiments (forecast 0 plus planned needs). No erratic, lumpy or new series exist in this data.

## Commands
`node scripts/build-t2-training.mjs /tmp/t2/training.csv /tmp/t2/reconcile.json` (re-creates `data/intermediate/t2/`), `npm run ci` (61 tests pass). Tests: `tests/t2-training.test.mjs`.

## Left for the next steps of T2
Two experiments (poc3, plan12), baselines, champions on Jan-Sep 2025, accuracy, auto-adjustment, intervals, 2026 future dataset and forecast, requirement forecast, and the four published files with quality-gate flags. Nothing in `public/data/` is published by this step except the new `thresholds.demandClass` block in `config.json`.
