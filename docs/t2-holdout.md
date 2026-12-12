# T2 step 3 - Oct-Dec 2025 holdout, auto-adjustment, intervals

Simulated data only. Reproduce: `node scripts/t2-holdout.mjs` (reads data/intermediate/t2/*, public/data/config.json, materials.json; writes public/data/forecast_holdout.json, forecast_adjustment.json, updates manifest.json; summary in data/intermediate/t2/holdout_summary.json).

- Champion per class was chosen on Jan-Sep 2025 only (docs/t2-champions.md); baselines recomputed with history to 2025-09.
- Accuracy = 1 - sum|pred - actual| / sum actual (monthly series-months); All Plants from summed totals. Class and plant ratios mix EA, SET and L; byUom is the quantity view.
- Auto-adjustment: >20%* deviation scales the remaining months by actual/forecast (0.5-2).
- Intervals: point x P10/P90 of actual/predicted per class on Jan-Sep 2025; classes with <30 ratios use the pooled ratio; cap 5x largest history month (not reached).
- The Context Flow poc3 forecast is kept as a reference (accuracy 0.8824) and was not used to choose anything.
