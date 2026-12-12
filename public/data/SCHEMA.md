# Data contract (schemaVersion 5)

> **All data here is simulated.** Plants, materials, movements, purchasing records, KPIs and values are generated demo data, not actual company performance and not a claim of realised savings. Every file carries `simulated: true`, a `label` and a `source` (Context Flow sync ids and the exact SQL, or the script that derived it). Source: Neon `neondb`, schema `public`, read through Context Flow only.

Conventions: numbers are JSON numbers, dates `YYYY-MM-DD`, months `YYYY-MM`, missing values `null`. Real plants are `HZL_DEMO_01` and `HZL_DEMO_02`. **All Plants = the sum of the real plants**; ratios come from summed numerators and denominators. Quantities are in the material's base unit (`uom`: EA, L, SET) and are **never summed across units**; INR values may be summed. The financial year is April-March. Thresholds are in `config.json`; values marked `*` are assumed (HZL to confirm).

## Slice 1 files (this change)

### manifest.json
`{schemaVersion: 5, generatedAt, asOf, simulated, label, disclaimer, backcastIncluded, status, files: [{name, rows, generatedAt, source: {integrationId, syncId, assetId, sql} | {script}}], forecast: null}`.
`asOf` is a data date (`inventory_classification.as_of_date`), never the run date. `backcastIncluded` is false: no row has `is_backcast_period = 'Y'`.

### dims.json
`{asOf, simulated, label, source, plants: [{plantId, name, type, region}], allPlants: {plantId: "ALL_PLANTS", name, plantIds, definition}, materialGroups: [{code, name, uom}], materialTypes: [{code, name}], unitsOfMeasure: [{code, name}], criticality: [{code, name, serviceLevelPct}], movementClasses: [string], inventoryStatuses: [string], storageLocations: [{storageLocationId, code, plantId, active}], disclaimer}`.
`plants` lists real plants only. Sources: `dim_plant`, `ref_material_group`, `dim_material`, `ref_criticality`, `inventory_classification`, `dim_storage_location`.

### config.json
`{asOf, simulated, label, source, fiscalYear: {startMonth: 4, endMonth: 3}, scope, thresholds: {...}, unitsOfMeasure, disclaimer}`. Each threshold is `{value | rule | ..., status}` where `status` is `"SOW"` or `"* (assumed, HZL to confirm)"`. Covers movement-class idle days (Active 0-90, SM 91-180, NM 181-365, Obsolete > 365), overstock (> 1.5 x max stock), high holding (> 180 days on hand), understock, critical shortage, service levels per criticality, holding cost 8% a year, accuracy target 90%, reduction target 10%, auto-adjust 20%, duplicate threshold 0.85, PR match window (+/-15 days, +/-20% quantity), ROP review tolerance 10%, MRP eligibility (9 of 12 months).

### inventory_summary.json
`{asOf, simulated, label, source, note, totals: [{plantId, uom, materials, availableQty, valueInr}], rows: [{plantId, materialGroup, materialType, criticality, movementClass, inventoryStatus, abcClass, uom, materials, availableQty, valueInr}]}`.
`rows`: real plants only, one row per dimension combination (`materials` counts material x plant pairs). `totals`: per real plant and `ALL_PLANTS` (sum of plants), one row per `uom`. Source: `inventory_classification` (storage locations summed to material x plant) joined to `dim_material` and `ref_material_group`.

### materials.json
`{asOf, simulated, label, source, rows: [{materialId, plantId, description, materialGroup, materialType, criticality, insuranceSpare, abcClass, xyzClass, movementClass, inventoryStatus, uom, availableQty, valueInr, unitCostInr, daysOnHand, daysSinceLastConsumption, lastConsumptionDate, obsoleteSinceDate, safetyStockQty, reorderPointQty, maxStockQty, trailing12mDemandQty, storageLocations: [{storageLocationId, availableQty}]}]}`.
One row per material x plant, real plants only. `obsoleteSinceDate` is `dim_material.obsolete_since_date` (null when not obsolete); `insuranceSpare` is `dim_material.insurance_spare_flag = 'Y'`; `storageLocations` splits `availableQty` by location.

## Slice 2 files (kpis, reorder, plan_vs_actual, consumption_daily)

All carry `simulated: true`, `label` and `source: {integrationId, syncId, assetId, sql}`; the SQL is also in `scripts/sql/`. Built by `scripts/build-t1b-data.mjs` from the downloaded sync assets.

### kpis.json
`{asOf, simulated, label, source, note, recompute, catalog: [{code, label, uom, direction: "higher_is_better" | "lower_is_better" | "neutral", definition}], rows: [{month, plantId, kpiCode, value, scenario, basis}], consumptionByType: {source, rows: [{month, plantId, materialType, uom, consumptionQty}]}}`.
`rows` has the 25 source KPI codes for `HZL_DEMO_01`, `HZL_DEMO_02` and `ALL_PLANTS` (kept, 3,138 rows, same count as the source). `basis` says how a row was made: `source` (plant row as published), `sum_of_plants` (additive KPI: values, counts, quantities), `ratio_from_totals` (shares, turnover and days on hand recomputed from the summed numerator and denominator, never averaged: share = value / gross inventory value x 100; turnover = T12M consumption value / 12-month average inventory value; days on hand = gross inventory value / T12M consumption value x 365), `source_published` (`CRITICAL_SPARE_AVAILABILITY_PCT`: the published line counts do not reproduce it in 11 plant-months, so the published value is kept). The recomputed `ALL_PLANTS` rows match the rows published by the source (additive: max relative deviation 3.5e-16; ratios: 3.0e-6, rounding of the published value).
The source KPI table has no material type. `consumptionByType` adds net consumption quantity (261 minus 262) per month, plant, material type (ZSPR, ZSPN) and uom from the movements; `ALL_PLANTS` is the sum of plants per type and uom. Its total (40,357,781) equals the sum of `CONSUMPTION_QTY` over the plants. Quantities are never added across uom. Other KPIs by material type are not published by the source and are not derived here.

### reorder.json
`{asOf, simulated, label, source, note, totals: [{plantId, uom, recommendations, recommendedQty, estimatedValueInr}], rows: [{recommendationId, materialId, plantId, materialGroup, materialType, criticality, uom, priority, recommendedPrDate, recommendedQty, estimatedValueInr, availableQty, openPrQty, openPoQty, safetyStockQty, reorderPointQty, reason, shutdownId}]}`.
One row per source recommendation (58), real plants only, joined to the material master for group, type and criticality. `totals` per plant and `ALL_PLANTS` (sum of plants), split by uom. `shutdownId` is null when none.

### plan_vs_actual.json
`{simulated, label, source, note, monthlyTotals: [{month, plantId, planValueInr, actualPoValueInr, actualGrValueInr, varianceInr, variancePct}], rows: [{month, plantId, materialGroup, materialType, shutdownDriven, planValueInr, actualPoValueInr, actualGrValueInr, varianceInr, variancePct}]}`.
`varianceInr = planValueInr - actualPoValueInr` (positive = under plan; verified on all 1,351 rows). `variancePct` is null when the plan is 0 (132 rows). 2024-01 to 2025-12. `monthlyTotals`: per plant and `ALL_PLANTS` (sum of plants, percentage from totals). INR only.

### consumption_daily.json
`{from, to, uom: null, uomNote, uomByMaterial: {materialId: uom}, simulated, label, source, note, rows: [{date, plantId, materialId, netConsumption}]}`.
Dense daily spine: every day 2022-01-01 to 2025-12-31 (1,461) x 100 plant-material series = 146,100 rows, days without movements 0. Net consumption = 261 minus 262 in the material's base unit; `uom` is null because EA, L and SET are mixed (look up `uomByMaterial`). Reconciled with the sparse sync asset: 106,531 rows matched, total 40,357,781 on both sides. Compact JSON, 13.5 MB (under the 15 MB limit); not reduced to plant-day rows.

## Slice 3 files (lead_times, pipeline, storage_locations)

All carry `simulated: true`, `label` and `source: {integrationId, syncId, assetId, sql}`; the SQL is also in `scripts/sql/`. Built by `scripts/build-t1c-data.mjs` from the downloaded sync assets (fresh syncs of this run). Days are calendar days; quantities are in the material's base unit (`uom`) and never summed across units.

### lead_times.json
`{asOf, simulated, label, source, note, definitions, overall, rows, byMaterial, bySupplier, poLines}`.
Every statistics object has: `receivedLines, leadTimeDaysMean, leadTimeDaysSd, leadTimeDaysMedian, leadTimeDaysP90, leadTimeDaysMin, leadTimeDaysMax, delayVsPromisedDaysMean, delayVsPromisedDaysSd, lateLines, lateShare, poLines, linesWithoutGr`. `leadTimeDays*` is PO-to-GR (first goods-receipt posting date minus PO date); `delayVsPromisedDays*` is first goods-receipt date minus the promised delivery date (positive = late). `Sd` is the sample standard deviation, `null` with fewer than 2 received lines. Open orders without a goods receipt count in `poLines` and `linesWithoutGr` only.
- `rows` (847): material x plant x supplier: `{materialId, plantId, supplierId, supplierName, materialType, materialGroup, criticality, uom, standardLeadTimeDays, <statistics>}`.
- `byMaterial` (50): per material across plants and suppliers (`suppliers` = distinct suppliers): `{materialId, materialType, materialGroup, criticality, uom, suppliers, <statistics>}`. This is the material lead time for reorder planning (mean and spread); `standardLeadTimeDays` on `rows` and `bySupplier` is the supplier's contractual lead time, the fallback where a material has no receipts.
- `bySupplier` (48): `{supplierId, supplierName, standardLeadTimeDays, materials, <statistics>}`.
- `poLines` (2,232): one row per PO line: `{poNumber, poItem, prNumber, materialId, plantId, materialType, materialGroup, criticality, uom, supplierId, supplierName, standardLeadTimeDays, poDate, promisedDate, firstGrDate, lastGrDate, poStatus, expedited, orderedQty, receivedQty, rejectedQty, grLines, poToGrDays, promisedLeadDays, delayVsPromisedDays}` (`poToGrDays` and `delayVsPromisedDays` are `null` without a goods receipt). The three groupings each add up to these 2,232 lines (checked by the build script).
`manifest.json` counts `rows` (847).

### pipeline.json
`{asOf, simulated, label, source, note, totals, rows}`. Open requisitions and purchase orders at the as-of date, real plants only. `rows` (79: 58 PO + 21 PR): `{recordType: "PO" | "PR", docNumber, docItem, prNumber, prItem, materialId, plantId, materialType, materialGroup, criticality, uom, status, supplierId, supplierName, docDate, promisedDate, requiredDate, dueDate, dueDateBasis, prType, priority, shutdownId, orderedQty, receivedQty, openQty, unitPriceInr, priceBasis, openValueInr, standardLeadTimeDays, daysToDue, overdue}`.
- `PO`: status OPEN, OPEN_DELAYED or PARTIALLY_RECEIVED; `promisedDate` is the supplier's promise; `orderedQty` is the approved requisition quantity, `openQty = orderedQty - receivedQty` (min 0); valued at the PO unit price.
- `PR`: status OPEN (raised, awaiting approval and order): quantity is *on request*, never added to open PO quantity; `promisedDate` is `null`, `dueDate` is the PR required date (`dueDateBasis` says so); valued at the material unit cost (`priceBasis`).
- `shutdownId` is the direct shutdown link, else the inferred one; `prType` is the requisition type (ZSDN = shutdown-driven, ZMNT = maintenance, ZSTD/ZSPR = standard/spares).
- `totals`: `{plantId, recordType, uom, lines, openQty, openValueInr, overdueLines}` per real plant and `ALL_PLANTS` (sum of plants), split by record type and uom.

### storage_locations.json
`{asOf, simulated, label, source, note, totals, rows}`. `rows` (100, one per material x plant that holds stock in one location): `{materialId, plantId, materialType, materialGroup, criticality, uom, storageLocationId, storageLocationCode, locationDescription, criticalStore, active, availableQty, valueInr, locationStatus}`. `locationStatus` is `"available"`, or `"not available"` (location, quantity and value `null`) where the source has no storage location for a material x plant; the build script adds such a row for every material x plant in `materials.json` that is missing, and the current run needed none. `totals`: per plant and `ALL_PLANTS`, by location code and uom. Quantities per plant and uom reconcile with `materials.json` (also the `storageLocations` split there).

## Slice 4 files (shutdown_events, maintenance_requirements, project_requirements, seasonality, rop_history)

All carry `simulated: true`, `label` and `source: {integrationId, syncId, assetId, sql}`; the SQL is also in `scripts/sql/`. Built by `scripts/build-t1d-data.mjs` from the downloaded sync assets (fresh syncs of this run, 2026-12-12). The financial year is April-March, named by the year it ends in (`FY2023` = 2022-04-01 to 2023-03-31); `fyMonthNo` 1 = April ... 12 = March. Quantities are in the material's base unit (`uom`) and are never summed across units; INR values (second) = quantity x unit cost. `ALL_PLANTS` in a totals block = sum of the two real plants, split by uom.

### shutdown_events.json
`{asOf, simulated, label, source, scheduleSource, note, fiscalYearRule, totals, rows, schedule}`.
- `rows` (20, 2022-2026, real plants): `{shutdownId, plantId, plannedStartDate, plannedEndDate, year, fiscalYear, status, durationDays, isBackcastPeriod, shutdownPrType, shutdownPrTypeDescription, linkedPrCount, linkedPrByType: {ZSDN, ZSPR, ZMNT, ZSTD}, linkedOpenPrCount, scheduleLines, scheduleMaterials, scheduleRequiredQtyByUom: {uom: qty}, scheduleRequiredValueInr}`. `status` is `COMPLETED` (held, up to 2025-12) or `PLANNED` (the four 2026 events). `shutdownPrType` is the shutdown-driven PR type from the PR-type reference (`ZSDN`); `linkedPrByType` counts the PRs linked to the event (direct link, else the inferred link) by their own PR type, so the event-level type and the PR-level mix are separate facts (some linked PRs are standard `ZSPR`). Future events have no PRs yet (count 0).
- `schedule` (192 lines, source `scheduleSource`): `{shutdownId, plantId, plannedStartDate, plannedEndDate, shutdownStatus, equipmentId, equipmentType, equipmentCriticality, materialId, materialType, materialGroup, criticality, insuranceSpare, uom, requiredQty, unitCostInr, requiredValueInr, prType, inMaterialsJson}`: material needs per shutdown x equipment.
- `totals`: `{plantId, fiscalYear, uom, lines, qty, valueInr}` of the schedule per real plant and `ALL_PLANTS`.

### maintenance_requirements.json
`{asOf, simulated, label, source, note, fiscalYearRule, totalsByMonth, totalsByFiscalYear, rows}`. `rows` (1,235, planned months 2022-01 to 2026-12): `{maintenanceOrderId, plantId, equipmentId, equipmentType, equipmentCriticality, maintenanceType, priority, plannedStartDate, plannedEndDate, requirementDate, month, fiscalYear, fyMonthNo, materialId, materialType, materialGroup, criticality, insuranceSpare, uom, requiredQty, unitCostInr, requiredValueInr, prType, status}`. `prType` is `ZMNT`; `status` COMPLETED (to 2025-12) or PLANNED (2026). Past maintenance issues are already in the consumption history; do not add them to a forecast again. Totals: `{plantId, month | fiscalYear, uom, lines, qty, valueInr}`.

### project_requirements.json
`{asOf, simulated, label, source, note, totals, rows}`. `rows` (24, 6 projects, 2026-02-15 to 2026-11-25): `{projectId, projectName, plantId, materialId, materialType, materialGroup, criticality, insuranceSpare, uom, requiredQty, unitCostInr, requiredValueInr, requiredDate, month, fiscalYear, inMaterialsJson}`. Project needs are not in the consumption history (a forecast adds them). `totals`: `{plantId, fiscalYear, uom, lines, qty, valueInr}`.

### seasonality.json
`{asOf, simulated, label, source, note, basis, fiscalYearRule, fyProfile, rows}`. `rows` (1,440 = 2 plants x 12 material groups x 60 months, 2022-01 to 2026-12): `{plantId, materialGroup, month, calendarMonthNo, fiscalYear, fyMonthNo, seasonFactor, trendFactor, expectedLevelFactor, isForecastPeriod, seasonIndexDerived, manualOverrideIndex}`; `isForecastPeriod` is true for 2026. `manualOverrideIndex` is null (no manual override in the source). `fyProfile` (288 = 2 x 12 x 12): `{plantId, materialGroup, fyMonthNo, monthName, yearsAveraged, seasonFactorMean, trendFactorMean, expectedLevelFactorMean}` ordered April to March, mean over the history months. Factors are unitless ratios; `basis` is the source's own description of how they were derived.

### rop_history.json
`{asOf, simulated, label, source, note, totals, rows}`. `rows` (131 changes on 100 material x plant pairs, 2025-07-01 to 2025-12-15): `{materialId, plantId, materialType, materialGroup, criticality, insuranceSpare, uom, changeDate, fiscalYear, mrpType, changeReason, oldReorderPointQty, newReorderPointQty, changeQty, changePct, avgDailyDemandAtChange, leadTimeDays, unitCostInr, oldReorderPointValueInr, newReorderPointValueInr, currentReorderPointQty, currentSafetyStockQty, newEqualsCurrent}`. `totals`: `{plantId, uom, changes, materialPlantPairs, latestReorderPointQtyTotal, latestReorderPointValueInr}` (latest reorder point per pair, summed by uom only).

## Slice 5 files (budgets, hzl_initiatives, material_flags) and the manifest

### budgets.json
`{asOf, simulated, label, source, note, fiscalYearRule, totalsByFiscalYear, totalsByMonth, rows}`. `rows` (1,112 = 2 plants x 12 material groups x 2 material types x 24 months, 2024-01 to 2025-12): `{month, fiscalYear, fyMonthNo, plantId, materialGroup, materialType, consumptionBudgetInr, actualConsumptionInr, consumptionVarianceInr, prBudgetInr, actualPrInr, prVarianceInr}`. Value budgets in INR (no quantity, so no unit of measure). Variance = budget - actual (positive = under budget). Totals: `{plantId, fiscalYear + materialType | month, rows, consumptionBudgetInr, actualConsumptionInr, consumptionVarianceInr, consumptionVariancePct, prBudgetInr, actualPrInr, prVarianceInr, prVariancePct}` per real plant and `ALL_PLANTS` (= the sum of the plants; percentages computed from the summed totals). FY2024 covers 2024-01 to 2024-03 only and FY2026 2025-04 to 2025-12 only (the data ends 2025-12). Budgets are simulated plans.

### hzl_initiatives.json
`{asOf, simulated, label, source, note, totals, rows}`. `rows` (6, three initiatives, 2025-08-11 to 2025-11-15): `{initiativeId, initiativeName, plantId, materialId, materialType, materialGroup, criticality, insuranceSpare, uom, effectiveDate, fiscalYear, effect (INCREASE | DECREASE), inventoryValueImpactInr, unitCostInr, impliedQty, signedValueImpactInr, excludedFromIncentive}`. The value impact is excluded from the incentive calculation by the source definition (used by a later item, not applied here). `impliedQty` = value impact / unit cost (derived by script, in the material's uom). `totals`: `{plantId, effect, rows, initiatives, valueImpactInr, impliedQtyByUom}` per real plant and `ALL_PLANTS`.

### material_flags.json
`{asOf, simulated, label, source, note, summary, rows}`. `rows` (55, every ZSPR/ZSPN material in the master, 5 of them with no stock row today): `{materialId, description, materialType, materialGroup, uom, criticality, serviceLevelPct, insuranceSpare, vitalOrInsurance, obsoleteSinceDate, obsoleteStatus, movementClassCode, plantMovementClasses, lastConsumptionDate, firstUseDate, active, inMaterialsJson}`. `obsoleteSinceDate` is the master's own date, `null` where the source has none (never derived): 5 materials have a date; HZL1900003 is marked OBSOLETE with no date and no stock row, so its date is blank and `obsoleteStatus` = "obsolete, date not recorded". `summary` holds counts by criticality, insurance spares, vital-or-insurance, obsolete with and without date, and obsolete by fiscal year of the date. Criticality, insurance flag and obsolete-since date also sit on `materials.json` rows (agreement checked by script).

### manifest.json (final)
`{schemaVersion: 5, generatedAt, asOf, simulated, label, disclaimer, backcastIncluded, status, fiscalYear, scope, forecast, files}`. `files` lists every v5 data file (19) in a fixed order with `{name, rows, generatedAt, simulated, label, source, builtBy}`; `source` is `{integrationId, syncId, assetId, sql}` for a synced dataset (`additionalSources` where a file used two syncs, `config.json` is built by script `source: {script}`), `builtBy` is the build script in `scripts/`. The last entry is `SCHEMA.md` (documentation, `rows` null). `rows` equals the length of the file's `rows` array (`config.json` = 1 document). Every file's `asOf` is 2025-12-31, a data date. `forecast` is null: no forecast is part of T1.

## Not in this ticket
The forecast, insight and scoring files (forecast*, requirement_forecast, inventory_projection, stock_status, movement_risk, pr_recommendations, rop_review, alerts, duplicates, savings, budget_vs_actual, kpi_scorecard, variable_pay, poc_validation, label_scores) belong to T2-T7. `test_case_labels` is not read in T1.
