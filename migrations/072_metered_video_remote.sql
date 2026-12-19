-- Extracting even one field of jobs.input can decode an unrelated \u0000 (see 023).
ALTER TABLE jobs ADD COLUMN metered_by_second boolean NOT NULL DEFAULT false;

-- A remote video can back only one order on the same connection, including manual recovery.
CREATE UNIQUE INDEX jobs_metered_video_remote ON jobs(connection_id, remote_id)
  WHERE kind='video' AND remote_id IS NOT NULL AND metered_by_second;
