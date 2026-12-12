# Data profile: stores and spares (ZSPR / ZSPN), Neon `neondb`

> **All data in this database is simulated.** Plants, materials, movements, purchasing records, KPIs and values are generated demo data. They are not actual performance of any company and are not a claim of realised savings. The source's own KPI disclaimer says the same ("Simulated POC figure ... not a claim of realised savings"). Every dashboard and report built from it must carry that disclaimer.

Profiled on 2026-12-11 (run time 20:52-20:55 UTC) through the Context Flow connector (Neon integration `6b1c57ecd15d95afbf8a7929`, database `neondb`, schema `public`). Read-only `query_preview` statements only. Nothing was synced, written or trained in this ticket. `test_case_labels` was not read.

## 1. Scope

| Item | Finding |
|---|---|
| Real plants | `HZL_DEMO_01` (MINE, North Demo Cluster), `HZL_DEMO_02` (SMELTER, North Demo Cluster) |
| Aggregate | `ALL_PLANTS` ("All Demo Plants", type AGGREGATE) exists in `dim_plant` and `inventory_kpi_monthly` only. Movements, snapshots and classification hold the two real plants only. |
| Material types in scope | `ZSPR` (spares, 32 materials in `dim_material`), `ZSPN` (23). 55 materials in total. |
| Materials with activity | 50 per plant (ZSPN 21 + ZSPR 29). The count of distinct materials across both plants is 50 in the movement and snapshot tables, so the plants share one material list. |
| Criticality | VITAL 6, ESSENTIAL 19, DESIRABLE 30 materials (`dim_material`). |
| History | Movements 2022-01-01 to 2025-12-31. Month-end snapshots 2022-01-31 to 2025-12-31. KPIs 2022-01 to 2025-12. Plan vs actual and budget 2024-01 to 2025-12. |
| Backcast | `is_backcast_period = 'Y'` count in movements is 0. Published data contains no backcast rows (`backcastIncluded = false`). |
| Dashboard as-of date | 2025-12-31 (`inventory_classification.as_of_date`). The calendar date of this run is not a data date. |

"All Plants" below means HZL_DEMO_01 plus HZL_DEMO_02, which is how the aggregate is defined. For KPIs it is the `ALL_PLANTS` rows published by the source.

## 2. Table inventory (public, 46 tables)

| Group | Tables | Est. rows |
|---|---|---|
| Movements (3 parts) | `fact_material_movement_part_001..003` | 42,479 / 36,016 / 33,212 |
| Snapshots (4 parts, one per year) | `fact_inventory_snapshot_part_001..004` | 1,200 each (50 materials x 2 plants x 12 month-ends) |
| Current classification | `inventory_classification`, `material_plant_classification` | 100 each |
| Purchasing | `fact_purchase_requisition` (2,292), `fact_purchase_requisition_v2` (125), `fact_purchase_order` (2,232), `fact_goods_receipt` (2,307), `reorder_recommendation` (58), `fact_rop_change_history` (131) | |
| Demand drivers | `fact_maintenance_requirement` (1,235), `dim_maintenance_order` (1,436), `dim_equipment` (48), `dim_shutdown_event`, `fact_shutdown_schedule` (192), `fact_project_requirement`, `seasonality_input` (288), `seasonality_monthly` (1,440) | |
| Plan and KPI | `inventory_kpi_monthly` (3,138), `business_plan_vs_actual` (1,351), `budget_consumption_pr` (1,112), `fact_hzl_initiative` | |
| Dimensions and refs | `dim_material`, `dim_plant`, `dim_supplier` (48), `dim_storage_location`, `dim_pr_type`, `ref_*`, `category_map` | |
| Metadata | `data_dictionary` (411), `table_metadata` (158), `schema_original_columns` (570), a field-mapping reference table (60) | |
| Labels | `test_case_labels` | Reserved for POC label scoring (T-validation) only. Not read here. |

Important: the connector's `estimatedRows` come from statistics. Exact counts below come from queries.

## 3. Movements (ZSPR and ZSPN, parts 001-003 combined)

| Plant | Type | Movements | Materials | First | Last | Net consumption (261 - 262) |
|---|---|---|---|---|---|---|
| HZL_DEMO_01 | ZSPN | 22,518 | 21 | 2022-01-01 | 2025-12-31 | 8,286,209 |
| HZL_DEMO_01 | ZSPR | 33,402 | 29 | 2022-01-01 | 2025-12-31 | 11,766,652 |
| HZL_DEMO_02 | ZSPN | 22,481 | 21 | 2022-01-01 | 2025-12-31 | 8,398,649 |
| HZL_DEMO_02 | ZSPR | 33,306 | 29 | 2022-01-01 | 2025-12-31 | 11,906,271 |
| **All Plants** | | **111,707** | **50** | 2022-01-01 | 2025-12-31 | **40,357,781** |

Movement types present: 101 (2,307 lines), 102 (185), 261 (108,319), 262 (889), 701 (4), 702 (3). Quantities are always positive; direction comes from the movement type. Net consumption by type is 40,363,403 (261) minus 5,622 (262) = 40,357,781, which equals the sum of the four rows above. Consumption is not a daily series for every material: some move almost daily, some in lumps.

## 4. Current stock position (`inventory_classification`, as of 2025-12-31)

One row per material x plant (50 per plant, 6 storage locations in the table). Days since last consumption ranges 0 to 1,402, never null.

| Plant | Class | Status | Materials | Available qty | Value (INR) |
|---|---|---|---|---|---|
| HZL_DEMO_01 | ACTIVE | CRITICAL_SHORTAGE | 1 | 6,818 | 32,652,425 |
| HZL_DEMO_01 | ACTIVE | NORMAL | 24 | 571,392 | 3,556,931,301 |
| HZL_DEMO_01 | ACTIVE | OVERSTOCK | 5 | 474,223 | 3,147,829,241 |
| HZL_DEMO_01 | ACTIVE | UNDERSTOCK | 6 | 21,864 | 154,465,645 |
| HZL_DEMO_01 | SLOW_MOVING | NORMAL | 5 | 152,676 | 656,103,402 |
| HZL_DEMO_01 | NON_MOVING | NORMAL | 4 | 97,550 | 623,867,334 |
| HZL_DEMO_01 | OBSOLETE | NORMAL | 5 | 171,951 | 1,531,922,333 |
| HZL_DEMO_02 | ACTIVE | NORMAL | 30 | 626,067 | 3,959,277,995 |
| HZL_DEMO_02 | ACTIVE | OVERSTOCK | 5 | 474,084 | 3,132,563,986 |
| HZL_DEMO_02 | ACTIVE | UNDERSTOCK | 1 | 6,704 | 42,147,176 |
| HZL_DEMO_02 | SLOW_MOVING | NORMAL | 5 | 161,774 | 683,553,676 |
| HZL_DEMO_02 | NON_MOVING | NORMAL | 4 | 107,134 | 558,274,580 |
| HZL_DEMO_02 | OBSOLETE | NORMAL | 5 | 186,545 | 1,630,554,828 |

| Totals | Materials | Available qty | Value (INR) |
|---|---|---|---|
| HZL_DEMO_01 | 50 | 1,496,474 | 9,703,771,681 |
| HZL_DEMO_02 | 50 | 1,562,308 | 10,006,372,241 |
| **All Plants** | **100** | **3,058,782** | **19,710,143,922** |
| of which ACTIVE | 72 | 2,181,152 | 14,025,867,769 |
| SLOW_MOVING | 10 | 314,450 | 1,339,657,078 |
| NON_MOVING | 8 | 204,684 | 1,182,141,914 |
| OBSOLETE | 10 | 358,496 | 3,162,477,161 |

Observations
- The quantity total (3,058,782) equals the maximum `GROSS_INVENTORY_QTY` in the KPI table. The KPI table's maximum gross value is 19,722,685,565, against 19,710,143,922 here. These were not compared month by month, so a small difference between the two sources is possible. A later ticket must reconcile them and say which source each figure uses.
- 7 items sit below safety stock in HZL_DEMO_01 and 1 in HZL_DEMO_02 by a direct qty comparison. The classification marks 7 and 1 as understock or critical shortage, which agrees.
- Obsolete value is about 16% of the total, overstock about 32%, which gives the reduction story plenty to find.

## 5. KPI table (`inventory_kpi_monthly`)

3,138 rows: 1,046 for each of HZL_DEMO_01, HZL_DEMO_02 and ALL_PLANTS, 25 KPI codes, 2022-01 to 2025-12. Counts, shares and ratios cannot be summed across plants, so the All Plants view must use the `ALL_PLANTS` rows. Every row carries the simulated-data disclaimer.

- 48 months: `CONSUMPTION_QTY` (538,339 to 974,060), `CONSUMPTION_VALUE_INR`, `GROSS_INVENTORY_QTY/VALUE_INR`, `UNRESTRICTED_INVENTORY_VALUE_INR`, `ON_ORDER_VALUE_INR`, `RECEIPT_VALUE_INR`, `PR_COUNT` (24 to 88), `STOCK_LINES`, maintenance and shutdown consumption value.
- 37 months only (first 11 months empty): `DAYS_ON_HAND` (68.5 to 126.6), `INVENTORY_TURNOVER` (3.89 to 4.84), `ACTIVE`, `SLOW_MOVING`, `NON_MOVING` and `OBSOLETE` value and share, `STOCKOUT_LINES` (0 to 2), `T12M_CONSUMPTION_VALUE_INR`, `AVG_INVENTORY_VALUE_12M_INR`, `VITAL_LINES_WITH_DEMAND` (12).
- `CRITICAL_SPARE_AVAILABILITY_PCT` is 100 in every row, so it cannot discriminate and needs a derived measure for KPI 8.
- Non-moving, slow-moving and obsolete values are 0 in the early months and rise later, which looks like how the simulation was built. Trends before 2023 should be read with care.

## 6. Purchasing, plan and supply

| Table | Finding |
|---|---|
| Purchase requisitions | HZL_DEMO_01: 1,128 approved, 24 cancelled, 11 open. HZL_DEMO_02: 1,104 approved, 36 cancelled, 10 open. Dates 2022-01-01 to 2025-12-31. Open PRs are all dated 2025-12-24 to 2025-12-31 (the PR stage of the pipeline). |
| Purchase orders and goods receipts | 2,232 POs (2022-01-06 to 2025-12-29, 48 suppliers) and 2,307 receipt lines (2022-02-03 to 2025-12-31). POs hold no material, plant or quantity, so they join through the PR. |
| Reorder recommendations | HZL_DEMO_01: 13 high, 14 medium, 1 low. HZL_DEMO_02: 18 high, 9 medium, 3 low. Dates 2025-12-31 to 2026-02-01 for high and medium, with a few low ones later in 2026. 58 rows in total. |
| ROP change history | 69 changes in HZL_DEMO_01, 62 in HZL_DEMO_02, dated 2025-07-01 to 2025-12-15. Only the last six months are covered. |
| Project requirements | 12 per plant, required dates 2026-02-15 to 2026-11-25 (future-dated). |
| Shutdown events | 10 per plant, from 2022-03 to 2026-09, so some are planned future shutdowns. 192 schedule rows over 13 materials. |
| Maintenance requirements | 1,235 rows over 42 materials. |
| Plan vs actual | 687 rows (HZL_DEMO_01) and 664 (HZL_DEMO_02), 2024-01 to 2025-12, 12 material groups. |
| Budget, consumption and PR | 556 rows per plant, 2024-01 to 2025-12. |
| Equipment and storage | 24 equipment and 6 storage locations per plant. |

## 7. Traps for later tickets

1. Real plants are `HZL_DEMO_01` and `HZL_DEMO_02` only. Exclude `ALL_PLANTS` from every join, group and sum except the published KPI rows.
2. Combine every partition with UNION ALL: movements 001-003, snapshots 001-004 (one per year). Read the table list each run, do not rely on a remembered count.
3. `movement_type` is a number. Use `261` and `262`, not quotes.
4. Quantities are positive. Consumption = 261 minus 262. Receipts = 101 minus 102.
5. `dim_material.avg_daily_demand` and the other precomputed class columns (`nm_sm_class`, `demand_class`, `forecast_method`, `safety_stock_qty`, `reorder_point_qty`, `max_stock_qty`, `last_consumption_date`, `abc_class`, `xyz_class`) do not match the movements and leak the answer for forecasting. Never use them as training inputs.
6. `inventory_classification` has 50 rows per plant, one per material, while 6 distinct `storage_location_id` values appear. Aggregate to material x plant (sum quantity and value) before publishing, so a future extra storage-location row cannot double count.
7. A data history of four years gives 48 monthly points. A 12-month horizon needs more than 24 rows per series, which the 48-month spine meets.
8. Shutdown and project dates run into 2026, after the last history day (2025-12-31). They are valid future covariates, not history.
9. The dictionary values are UPPER CASE (`DIM_MATERIAL`), while the real tables and columns are lower case. Write lower-case SQL and never quote identifiers.
10. The workspace holds another, non-Neon database integration in error status. It was not used. This work reads only the Neon integration.

## 8. How this was produced

All statements ran as `query_preview` through Context Flow against integration `6b1c57ecd15d95afbf8a7929`. The queries behind this document:

- plants: `SELECT plant_id, plant_name, plant_type, region_label FROM public.dim_plant`
- materials: `SELECT material_type, criticality, count(*), count(DISTINCT material_group) FROM public.dim_material GROUP BY 1,2`
- movements: UNION ALL of parts 001-003 joined to `dim_material`, grouped by plant and type (counts, min/max date, net consumption, backcast flag count)
- stock: `inventory_classification` grouped by plant, movement class and status
- KPIs, plan, budget, purchasing, shutdown and snapshot tables: grouped counts and min/max dates per plant, plus `information_schema.columns` for column types

Re-run them to refresh this profile. Figures here are not published as dashboard data. The data refresh ticket will create synced assets and the `public/data/` files.
