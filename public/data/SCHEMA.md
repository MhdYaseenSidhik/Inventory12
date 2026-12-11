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

## Contract files still to come (later T1 slices; contract unchanged)
The remaining Module A drill-down files: shutdown events 2022-2026 with PR type, maintenance and project requirements, seasonality, ROP history, budgets, HZL initiatives, criticality and insurance flags (already on `materials.json` and `dims.json`), obsolete-since dates (already on `materials.json`).
