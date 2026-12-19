CREATE INDEX jobs_workspace_updated_live ON jobs(workspace_id, updated_at, public_id)
  WHERE deleted_at IS NULL AND kind IN ('image','video','audio');
CREATE INDEX jobs_workspace_client_uid_live ON jobs(workspace_id, owner_id, studio_client_uid)
  WHERE deleted_at IS NULL AND studio_client_uid IS NOT NULL;

-- Some worker and recovery paths change phase without advancing updated_at.
CREATE FUNCTION advance_job_phase_time() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := greatest(clock_timestamp(), OLD.updated_at + interval '1 microsecond');
  RETURN NEW;
END;
$$;
CREATE TRIGGER jobs_phase_time BEFORE UPDATE OF state ON jobs
  FOR EACH ROW WHEN (NEW.state IS DISTINCT FROM OLD.state)
  EXECUTE FUNCTION advance_job_phase_time();
