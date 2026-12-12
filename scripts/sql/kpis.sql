SELECT posting_month AS month, plant_id, kpi_code, kpi_value, kpi_uom, scenario_label AS scenario FROM public.inventory_kpi_monthly ORDER BY posting_month, plant_id, kpi_code, scenario_label
