-- Only tickets issued with per-target prices can prove unadmitted historical charges.
ALTER TABLE canvas_precheck_tickets ADD COLUMN IF NOT EXISTS target_quotes jsonb;
