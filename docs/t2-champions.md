# T2 step 2 - experiments and champion table

Run 2026-12-12 (UTC). Source: Neon neondb via Context Flow; training asset `6b1ceb11aab5ca26541842dd` (`t2-experiment-train-20261212-0634`, 90 non-dead series x 48 months = 4,320 rows, monthly, target `net_consumption`).

## Experiments (preset balanced, engine onprem, primary metric WAPE, target transform log1p)

| Experiment | Id | Horizon | Status read back | Best model | WAPE (Context Flow validation) |
|---|---|---|---|---|---|
| poc3 `t2-demand-poc3-20261212-1213` | `6b1ceca2d15d95afbf8a7ad2` | 3 | succeeded (read back 06:55Z) | Naive (ETS 0.1339, Theta 0.1360; WeightedEnsemble 4th 0.1427) | 0.1201 |
| plan12 `t2-demand-plan12-20261212-1213` | `6b1ceca8d15d95afbf8a7ad5` | 12 | succeeded | WeightedEnsemble | 0.0402 (ETS 0.0453, Theta 0.0655) |

Covariates: material_type; known covariates shutdown_days, planned_maintenance_qty, season_index. The 10 dead series are left out (forecast 0 plus planned needs).
Two other experiments named `t2-stores-spares-*-20261212-0636` exist in Context Flow from an earlier attempt in this run (poc3 succeeded, plan12 queued); they are not used.

## Champion per demand class - Jan-Sep 2025 only

Fit on data to 2024-12 (plan12 cutoff); class assigned at 2024-12; WAPE = sum|pred-actual| / sum actual over series-months Jan-Sep 2025. `cf` = Context Flow plan12 holdout mean forecast. Oct-Dec 2025 is not used in selection or fitting.

| Demand class | Series | Champion | WAPE cf | WAPE seasonal_growth | WAPE run_rate | WAPE sba | Rule |
|---|---|---|---|---|---|---|---|
| declining | 3 | **run_rate** | 1.0831 | 1.4807 | 1 | 96.739 | declining series always use run_rate (SOW B step 14) |
| intermittent | 3 | **seasonal_growth** | 1.3088 | 1.2665 | 3.1025 | 78.4813 | lowest Jan-Sep 2025 WAPE among cf, seasonal_growth, run_rate, sba |
| smooth | 84 | **seasonal_growth** | 0.1483 | 0.1376 | 0.1931 | 0.224 | lowest Jan-Sep 2025 WAPE among cf, seasonal_growth, run_rate, sba |

Caveats: smooth mixes units (EA, L, SET), so the ratio is a selection score only. Declining and intermittent have 3 series each and near-zero 2025 actuals, so their WAPE is above 100% for every method; this is not a quality claim, and sba is very large there because it keeps projecting the old rate. No erratic, lumpy or new series exist.

## Reproduce

1. Training set: scripts/sql/t2_experiment_training_monthly.sql through a Context Flow sync (asset above); see docs/t2-working-notes.md.
2. Context Flow auto_ml create_experiment on that asset: problemType time_series, targetColumn net_consumption, timestampColumn ds, itemIdColumn series_id, engine onprem, preset balanced, primaryMetric WAPE, predictionLength 3 (poc3) and 12 (plan12), covariateColumns [material_type, shutdown_days, planned_maintenance_qty, season_index], knownCovariateColumns [shutdown_days, planned_maintenance_qty, season_index].
3. Download /api/v1/automl/experiments/6b1ceca8d15d95afbf8a7ad5/forecast-evaluation to data/intermediate/t2/plan12_forecast_evaluation.csv.
4. Download /api/v1/automl/experiments/6b1ceca2d15d95afbf8a7ad2/forecast-evaluation to data/intermediate/t2/poc3_forecast_evaluation.csv.
5. node scripts/t2-baselines.mjs data/intermediate/t2/experiment_training_monthly.csv data/intermediate/t2/plan12_forecast_evaluation.csv

poc3 holdout downloaded to data/intermediate/t2/poc3_forecast_evaluation.csv (270 rows = 90 series x Oct-Dec 2025, sha256 420a4dd4...); it is not used for selection.

Left: Oct-Dec accuracy, adjustment, intervals, future dataset and forecast, requirement forecast, published files.
