# T2-FIX report: re-scored Oct-Dec 2025, rebuilt 2026 forecast and gates

All figures are **simulated** demo data from Neon (neondb) read through Context Flow. Values marked `*` are assumed (HZL to confirm). Accuracy = 1 - monthly WAPE = 1 - sum|predicted - actual| / sum actual, against the 90% SOW target. Run date 2026-12-12.

## 1. Sources (this run, no new experiment)

| Item | Id | Rows | Check |
|---|---|---|---|
| Training set sync `t2fix-training-monthly-20261212-1601` | sync `5fd57d05-1931-4f9f-a8ab-d0c88d85d315`, asset `6b1ce94baab5ca26541842dc` | 4800 (100 series x 48 months) | sha256 `eab63978...5ab9`; byte-identical to the set the experiments were trained on |
| Project requirements `t2fix-project-requirements-20261212-1605` | sync `f13b1657-6d96-4e8f-be3a-ce44e90bc0c2`, asset `6b1c6ae4aab5ca26541842d6` | 24 | identical to the published file |
| Open pipeline `t2fix-pipeline-20261212-1606` | sync `18056d28-0ea0-49a0-b44d-72227a0a6c95`, asset `6b1c6959aab5ca26541842d1` | 79 | open PO quantities identical |
| Stock `t2fix-materials-20261212-1608` | sync `611e905d-fc9f-4123-993f-67128842c9e2`, asset `6b1d2305aab5ca26541842ed` | 100 | stock, safety stock, unit cost and unit identical |
| poc3 experiment | `6b1ceca2d15d95afbf8a7ad2` (best model Naive, WAPE 0.1201) | read back | reused |
| plan12 experiment | `6b1ceca8d15d95afbf8a7ad5` (WeightedEnsemble, WAPE 0.0402) | read back | reused |
| plan12 forecast / future covariates | asset `6b1cf2f4d15d95afbf8a7b0d` / `6b1cf2b5aab5ca26541842de` | 1080 | reused, not retrained |

Every figure below comes from `scripts/t2-baselines.mjs` (champions), `scripts/t2-holdout.mjs` (Oct-Dec 2025 scoring, adjustment) and `scripts/t2-forecast.mjs` (2026 forecast, requirement forecast, gates) on those assets. `is_backcast_period` is not used; backcastIncluded stays false.

## 2. Demand class: HZL1000305 and HZL1000258

Phase-out check (S-7, thresholds assumed*): latest 1-3 months at most 30%* of the trailing-12-month average is declining, or dead when 0. Class at each cutoff:

| Material | Plant | Unit | 2024-12 | 2025-09 | 2025-12 | Last 6 months (Jul-Dec 2025) |
|---|---|---|---|---|---|---|
| HZL1000305 | HZL_DEMO_01 | L | smooth | **declining** | **dead** | 11626, 7568, 0, 0, 0, 0 |
| HZL1000305 | HZL_DEMO_02 | L | smooth | **declining** | **dead** | 11491, 7397, 0, 0, 0, 0 |
| HZL1000258 | HZL_DEMO_01 | SET | smooth | **declining** | **declining** | 6390, 5615, 3473, 3866, 2916, 2206 |
| HZL1000258 | HZL_DEMO_02 | SET | smooth | **declining** | **declining** | 6347, 5532, 3489, 3774, 2870, 2180 |

None is smooth at the 2025-09 cutoff (the one used for Oct-Dec scoring) or at 2025-12 (the 2026 forecast). Gate `phaseOutClasses`: met.

## 3. Champion per class against all six baselines (Jan-Sep 2025 only)

Rolling 1-3-month-ahead backtests, origins 2024-12 to 2025-08, targets 2025-01 to 2025-09 (2160 series-month rows). No Oct-Dec 2025 value reaches selection (`tests/t2-champions.test.mjs`).

| Class | Series | Champion | cf | seasonal_growth | run_rate | sba | naive | ma3 |
|---|---|---|---|---|---|---|---|---|
| smooth | 84 | **seasonal_growth** | 0.0750 | 0.1149 | 0.1903 | 0.2030 | 0.1883 | 0.1919 |
| declining | 14 | **run_rate** (SOW rule) | 1.1153 | 59.4911 | 29.8458 | 94.5950 | 1.0000 | 23.1020 |
| intermittent | 6 | **run_rate** (lowest absolute error) | n/a | n/a | n/a | n/a | n/a | n/a |
| dead | 4 | **zero** (rule) | n/a | n/a | n/a | n/a | n/a | n/a |

- cf only covers Jan-Mar 2025 rows. On those rows smooth scores cf 0.0750 against seasonal_growth 0.0686, so seasonal_growth is lowest either way.
- Declining: naive scored lowest (1.0000) but the SOW rule fixes run_rate. This rule is the main remaining error source (section 6).
- Intermittent: no consumption in Jan-Sep 2025, so WAPE is undefined. Absolute error: run_rate 4829, ma3 5205, naive 5610, seasonal_growth 5906.

## 4. Oct-Dec 2025 accuracy (champions, baselines recomputed with cutoff 2025-09)

**Overall 88.9%** (88.90%) against the 90% target: **not met**. Context Flow poc3 mean forecast on the same rows: 88.2% (reference only). The S-5 reproduction before the fix was 80.44%.

### By class (before the >20%* adjustment)
| Class | Series | Method | Accuracy | Actual | Abs. error |
|---|---|---|---|---|---|
| smooth | 63 | seasonal_growth | **97.0%** | 2,152,349 | 64,468 |
| declining | 19 | run_rate | -186.5% | 63,170 | 180,974 |
| intermittent | 4 | run_rate | undefined (actual 0, 418 predicted) | 0 | 418 |
| dead | forecast 0 | zero | not scored | | |

### By plant and month
| Plant | Oct | Nov | Dec | Oct-Dec |
|---|---|---|---|---|
| HZL_DEMO_01 | 91.3% | 89.9% | 89.3% | **90.2%** |
| HZL_DEMO_02 | 86.9% | 88.2% | 87.8% | **87.6%** |
| All Plants | 89.1% | 89.1% | 88.6% | **88.9%** |

### By unit (never summed across units in the 2026 totals; this table sums errors of the series of one unit)
| Unit | Series | Accuracy | Smooth | Declining |
|---|---|---|---|---|
| EA | 78 | 90.7% | 97.0% | -186.3% |
| SET | 4 | 83.4% | 97.8% | 26.8% |
| L | 4 | 42.6% | 97.9% | undefined (actual 0, 38,082 predicted) |

## 5. Before and after the >20%* adjustment

Rule: after each actual month, if |actual / forecast in force - 1| > 20%*, scale the remaining months by actual / forecast (clipped 0.5-2). It is the monthly operating rule for 2026.

**Adjustments made: 54 series-months triggered, 18 series adjusted.** 240 of 258 live series-months could be checked (the rest forecast 0 and cannot be scaled).

| View | Before | After |
|---|---|---|
| **Overall** | **88.9%** | **93.0%** (target met only after adjustment) |
| smooth | 97.0% | 97.5% |
| declining | -186.5% | -58.0% |
| HZL_DEMO_01 | 90.2% | 94.6% |
| HZL_DEMO_02 | 87.6% | 91.5% |
| Oct | 89.1% | 89.1% (no month precedes it) |
| Nov | 89.1% | 94.1% |
| Dec | 88.6% | 96.0% |
| EA / SET / L | 90.7 / 83.4 / 42.6% | 94.0 / 91.5 / 65.6% |

Series adjusted (original -> adjusted for the months that changed):
- Fell to zero (actual 0, scaled 0.5 per month, the clip): HZL1000305, HZL1003549, HZL1004467, HZL1003336 in both plants; HZL1002214 (intermittent) in both plants.
- Fell about 25%: HZL1000258, HZL1003777, HZL1004102 in both plants, HZL1001544 in HZL_DEMO_02.
- HZL1001544 in HZL_DEMO_01 (smooth): actual 3773, 2840, 2135 against forecast 8734, 8399, 8722.

## 6. Series that cause the error (still below 90% before the adjustment)

Total absolute error 245,860. The eight largest series carry 69.7% of it. Without them accuracy would be 95.5% (indicative only; nothing is excluded from the published figure).

| Series | Class | Unit | Actual Oct-Dec | Predicted | Abs. error | After adjustment | Share |
|---|---|---|---|---|---|---|---|
| HZL1004467 / HZL_DEMO_01 | declining | EA | 0 | 26,724 | 26,724 | 15,589 | 10.9% |
| HZL1004467 / HZL_DEMO_02 | declining | EA | 0 | 26,420 | 26,420 | 15,412 | 10.8% |
| HZL1000305 / HZL_DEMO_01 | declining | L | 0 | 19,194 | 19,194 | 11,197 | 7.8% |
| HZL1000305 / HZL_DEMO_02 | declining | L | 0 | 18,888 | 18,888 | 11,018 | 7.7% |
| HZL1001544 / HZL_DEMO_01 | smooth | EA | 8,748 | 25,855 | 17,107 | 7,135 | 7.0% |
| HZL1003549 / HZL_DEMO_01 | declining | EA | 0 | 15,755 | 15,755 | 9,190 | 6.4% |
| HZL1003549 / HZL_DEMO_02 | declining | EA | 0 | 15,476 | 15,476 | 9,028 | 6.3% |
| HZL1001544 / HZL_DEMO_02 | declining | EA | 8,845 | 15,930 | 7,085 | 3,162 | 2.9% |

Root cause: these series stopped consuming in Sep-Oct 2025 (for example HZL1004467 / HZL_DEMO_01: 12,374 in Aug, 1,981 in Sep, then 0). At the 2025-09 cutoff the phase-out check classes them declining, but the SOW rule forces run_rate, the mean of the last 3 months (8,908 a month, the Jul-Sep mean, which still includes two full months), so it keeps predicting a month that has already ended. The check fixed the class; it cannot fix a method that averages through the drop. HZL1000305 is the reverse problem: 2025-09 class declining, forecast 6,398 a month, actual 0 (it became dead in Oct).

## 7. Quality gates (manifest `forecast.qualityGates`, `verdict`: not met)

| Gate | Status | Detail |
|---|---|---|
| accuracyVs90 | **not met** | 88.9% vs 90%; 93.0% after the adjustment |
| adjustmentCoverage | partial | 240 of 258 live series-months checkable (93.0%) |
| intervalPresence | met | 960/960 live 2026 rows carry lower and upper; the 80% band covers 83.7% of Oct-Dec 2025 series-months |
| phaseOutClasses | met | HZL1000305 and HZL1000258 not smooth at 2025-09 or 2025-12, both plants |
| championSelection | met | window 2025-01..2025-09, six candidates, no Oct-Dec leakage |
| errorDrivers | not met | eight series named above; 95.5% without them |
| simulatedLabel | met | every file, the manifest and SCHEMA.md carry the label |

Further flags in `forecast_holdout.json` gates and `verdictReasons` (9): selection-window forecast outside 0.5x-2x for HZL1002097 (dead, both plants, 2.82x and 2.69x), HZL1002214 (intermittent, 28.33x and 2.58x) and HZL1002945 (predicted 0, actual 398); unit L accuracy 42.6% below the 80%* floor; intermittent accuracy undefined; declining accuracy negative; overall below 90%.

## 8. 2026 forecast and requirement forecast (Jan-Dec 2026, per unit, never summed across units)

Classes at the 2025-12 cutoff: smooth 62, declining 15, dead 20, intermittent 3 series. Dead series forecast 0 plus planned needs. Methods: smooth seasonal_growth, declining and intermittent run_rate. The Context Flow plan12 forecast is carried as a reference column (`contextFlowPredicted`).

| Unit | 3 months | 6 months | 12 months |
|---|---|---|---|
| EA forecast | 1,926,909 | 4,064,879 | 8,360,569 |
| L forecast | 64,096 | 140,158 | 281,518 |
| SET forecast | 84,573 | 174,847 | 354,953 |

Requirement forecast, All Plants (gross = forecast + project needs; net = max(0, gross + safety stock - available - open PO due)):

| Unit | Horizon | Materials | Forecast | Project | Gross | Net | Net value (INR) |
|---|---|---|---|---|---|---|---|
| EA | 3 | 92 | 1,926,909 | 20,169 | 1,947,078 | 389,008 | 2,354,282,408 |
| EA | 6 | 92 | 4,064,879 | 54,212 | 4,119,091 | 2,059,642 | 13,127,744,084 |
| EA | 12 | 92 | 8,360,569 | 93,912 | 8,454,481 | 5,963,727 | 39,318,100,255 |
| L | 3 | 4 | 64,096 | 0 | 64,096 | 37,108 | 13,568,821 |
| L | 6 | 4 | 140,158 | 0 | 140,158 | 113,170 | 41,381,594 |
| L | 12 | 4 | 281,518 | 2,288 | 283,806 | 256,818 | 93,907,948 |
| SET | 3 | 4 | 84,573 | 0 | 84,573 | 28,326 | 10,892,078 |
| SET | 6 | 4 | 174,847 | 0 | 174,847 | 100,789 | 38,755,381 |
| SET | 12 | 4 | 354,953 | 3,000 | 357,953 | 245,271 | 94,311,457 |

INR is quantity x current unit cost. Per-plant rows are in `requirement_forecast.json`.

## 9. What is left

1. **Accuracy is still 88.9% before the adjustment** (93.0% after). Most of the gap is eight phase-out series. The SOW rule forces run_rate for declining series; a faster-decay method (naive scored lowest on Jan-Sep 2025 for declining) or HZL confirmation of the rule is needed to close it. I did not change the rule or choose on Oct-Dec.
2. Phase-out thresholds (30%*, 1-3 months), the 20%* adjustment trigger, the 80%* unit floor and the 0.5x-2x gates are assumed*, HZL to confirm.
3. Declining class has only 14 series and 95 selection rows; its WAPE (29.8 for run_rate) is dominated by near-zero actuals.
4. Intermittent champion rests on absolute error, not WAPE (no consumption in the window).
5. cf is scored on Jan-Mar 2025 only, so it is reported but not ranked against the baselines.
6. CI: no workflow is active (no workflow-scoped credential); the evidence is the local `npm run ci`: 110 tests, 110 passing, data validation ok.
7. PR #8 (S-7) and PR #9 (S-8) target stacked branches and are not merged; this branch contains the S-8 work (`da3ecf7`), which includes S-7.
