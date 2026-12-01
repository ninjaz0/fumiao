-- Track the latest explicit retry on the original card's completed batch receipt.
ALTER TABLE canvas_batch_runs ADD COLUMN IF NOT EXISTS assistant_retry_uid UUID;
