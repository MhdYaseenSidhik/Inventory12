# S-5: smooth misclassification and the Oct-Dec 2025 accuracy gap (root cause)

Simulated data (Neon neondb via Context Flow); assumed values are marked * (HZL to confirm). Written here because `repo_note` was unavailable ("Retrieval is unavailable in this environment").

## Reproduce with one command

1. Fresh sync of the monthly training set (SQL: `scripts/sql/t2_training_monthly.sql`): integration `6b1c57ecd15d95afbf8a7929`, sync `cbefe83a-e7cd-4d7f-a06c-bbe7979be673`, asset `6b1ce94baab5ca26541842dc`, 4,800 rows (100 series x 48 months, 2022-01..2025-12), sha256 `eab63978254669ebd672d1ce0a9ac6ece13981657d274e6001f4bbbf3de55ab9`. It is byte-identical to the committed `data/intermediate/t2/training_monthly.csv`.
2. Download the asset (`prepare_download` on `/api/v1/assets/<assetId>/dataset`), then from the repo root:

```
node scripts/t2-repro-s5.mjs <downloaded training csv>
```

It prints, for HZL1000305 and HZL1000258 in HZL_DEMO_01 and HZL_DEMO_02, the demand class at every 2025 cutoff with the trailing-12-month average and the latest 1-3 months; then the Oct-Dec 2025 accuracy (1 - monthly WAPE) by class, plant, month and unit with the committed rule; then the series that cause the error.

## What it shows

Class at each cutoff (current `classify()`):

| Series | smooth until | first `declining` | at 2025-09: last month vs t12 avg | last 3 months vs t12 avg | last6 / same 6 a year earlier |
|---|---|---|---|---|---|
| HZL1000305 HZL_DEMO_01 | 2025-11 | 2025-12 | 0 (0%) | 66% | 87% |
| HZL1000305 HZL_DEMO_02 | 2025-10 | 2025-11 | 0 (0%) | 64% | 86% |
| HZL1000258 HZL_DEMO_01 | 2025-10 | 2025-11 | 3,473 (42%) | 63% | 63% |
| HZL1000258 HZL_DEMO_02 | 2025-10 | 2025-11 | 3,489 (42%) | 62% | 62% |

Oct-Dec 2025 accuracy with the committed rule (class at cutoff 2025-09, champion per class, baselines at cutoff 2025-09): overall **80.44%** vs 90% target. HZL_DEMO_01 82.23%, HZL_DEMO_02 78.63%. Oct 81.22%, Nov 80.65%, Dec 79.44%. Smooth 80.52%, declining 0.00% (8 series, 692 units actual), intermittent undefined (actual 0). By unit (a quantity accuracy): EA 83.83%, SET 58.02%, L 7.57%. After the >20%* adjustment the PR #4 comments report 88.84% (not re-run here).

## Root cause

`classify()` in `scripts/build-t2-training.mjs` has one phase-out test: last 6 months < `decliningRatio` (50%*) of the same 6 months a year earlier. It never looks at the latest 1-3 months. A series that stops or collapses a few months before the cutoff has five or four healthy months inside the 6-month window, so the ratio stays above 50% for another 1-3 months (HZL1000305: 87% at 2025-09, 69.5% at 2025-10, 50.5% at 2025-11). The series is therefore **smooth** at 2025-09, the cutoff of the Oct-Dec backtest.

`smooth` has the champion `seasonal_growth` (same month a year earlier x growth clipped to 0.5-2). The clip means a series that fell to 0 is still forecast at about half of last year: HZL1000305 predicted 31,185 L (HZL_DEMO_01) and 30,983 L (HZL_DEMO_02) for Oct-Dec against actual 0; HZL1000258 predicted 26,701 and 26,442 SET against actual 8,988 and 8,824.

Error concentration (committed rule): 10 series with actual 0 in Oct-Dec but a forecast above 0 carry 244,432 of 433,397 total absolute error (56.4%). Eight of them are smooth at 2025-09: HZL1000305, HZL1004467, HZL1003549 and HZL1003336 in both plants. HZL1000305 + HZL1000258 in both plants alone carry 22.5%. The champion choice (Jan-Sep 2025) cannot fix this, because in Jan-Sep these series were still healthy; the miss is in the class assigned at the cutoff.

Secondary: class, plant and overall ratios add EA, SET and L, so they are unit-mixed; the per-unit figures are the quantity view.

## CI evidence

No Actions run exists for PR #4 (`github_workflow_runs` returns none): the workflow is at `docs/ci/ci.yml` because the token has no workflow scope. The evidence is therefore the sync output and the script log above, plus the PR #4 comments (80.44%, 88.84% after adjustment), which match the reproduced figures.

## Regression test

`tests/t2-s5-repro.test.mjs` pins today's behaviour (the four series are smooth at 2025-09). T2-FIX step 1 must flip those expectations to `declining`.
