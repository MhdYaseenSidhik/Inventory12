# T1 working notes (data refresh, contract v5)

All data is simulated. Source: Neon `neondb`, schema `public`, read only through Context Flow (integration `6b1c57ecd15d95afbf8a7929`).

## Commands
`npm run lint`, `npm test`, `npm run validate:data`, `npm run build`, `npm start`. Node 20, no dependencies. Config is env only (`PORT`, `DATA_DIR`). `validate-data.mjs` checks a manifest row count only for files whose body has a `rows` array.

## State of `public/data/`
Only `.gitkeep`. No v5 file exists yet.

## Fresh syncs (run started 2026-12-11T21:02Z, all succeeded, none truncated)
| Dataset | syncId | assetId | rows |
|---|---|---|---|
| dims | 9c98208f-6d6e-427e-a8b2-c349c35a7ff6 | 6b1c648caab5ca26541842c4 | 29 |
| kpis (ALL_PLANTS kept) | deb7bb54-26c0-4225-b52a-66f6489c8b16 | 6b1c64a9aab5ca26541842c5 | 3138 |
| inventory_summary | 179c4d10-74be-4b38-b19b-a51c5a47e374 | 6b1c64c0aab5ca26541842c6 | 96 |
| materials | 572f5fb1-7a16-44eb-bb9c-071e7d539dbc | 6b1c64f6aab5ca26541842c7 | 100 |
| reorder | 186c363c-c89f-42e1-ad0b-dc9f95700412 | 6b1c6507aab5ca26541842c8 | 58 |
| plan_vs_actual | 89be411b-973b-4c7e-84fc-21a20cf53128 | 6b1c650caab5ca26541842c9 | 1351 |
| consumption (sparse daily, 261 minus 262) | 634bcc27-a1da-4e63-9369-507e21619c69 | 6b1c651caab5ca26541842ca | 106531 |

Assets are downloaded with `prepare_download` on `/api/v1/assets/<assetId>/dataset`. Syncs dated 2026-11-25 in the integration list come from another source and must not be reused.

## Tables
All tables T1 needs are present (46 in `public`). `test_case_labels` exists and has not been read (T6 only).
Useful columns: `dim_material.obsolete_since_date`, `insurance_spare_flag`, `criticality`; `dim_supplier.standard_lead_time_days`; `fact_purchase_order.promised_delivery_date`; `fact_goods_receipt.posting_date`; `fact_rop_change_history` (2025-07 to 2025-12 only); `dim_storage_location`; `inventory_classification.storage_location_id` (sum to material x plant).
PO has no material, plant or quantity: join `fact_purchase_requisition` on `pr_number`, `pr_item`. Use `coalesce(pr.shutdown_id, v2.shutdown_id_inferred)`.
Never publish the provenance columns (`source_*`, `generation_*`, `data_origin`).

## Remaining syncs (not yet run)
Lead times; open PR and PO pipeline; shutdown events 2022-2026 with PR type; maintenance and project requirements; seasonality; ROP history; `budget_consumption_pr`; `fact_hzl_initiative`; criticality and insurance flags; obsolete-since dates; storage location.
