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

## Contract files still to come (later T1 slices; contract unchanged)
kpis.json (ALL_PLANTS rows kept), reorder.json, plan_vs_actual.json, consumption_daily.json, then the Module A drill-down files (lead times, pipeline of open PRs and POs, shutdown events 2022-2026 with PR type, maintenance and project requirements, seasonality, ROP history, budgets, HZL initiatives). `manifest.json` lists only files that exist.
