CREATE TABLE studio_plugin_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plugin_id text NOT NULL REFERENCES studio_packages(id),
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  key text NOT NULL CHECK(length(key) BETWEEN 1 AND 120),
  interval_seconds integer NOT NULL CHECK(interval_seconds BETWEEN 60 AND 31536000),
  next_at timestamptz NOT NULL,
  UNIQUE(plugin_id,workspace_id,key)
);
CREATE INDEX studio_plugin_schedules_due ON studio_plugin_schedules(next_at);
ALTER TABLE studio_event_deliveries ADD COLUMN schedule_id uuid;
CREATE UNIQUE INDEX studio_one_pending_tick ON studio_event_deliveries(schedule_id)
  WHERE schedule_id IS NOT NULL AND NOT dead;

CREATE TABLE studio_plugin_capacity_pauses (
  plugin_id text NOT NULL, reason text NOT NULL CHECK(reason IN ('data_bytes','data_keys','schedules')),
  paused_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  used bigint NOT NULL, ceiling bigint NOT NULL, PRIMARY KEY(plugin_id,reason)
);
CREATE VIEW studio_plugin_active_pauses AS
 SELECT plugin_id,paused_for AS reason,paused_at,resets_at FROM studio_plugin_quota_windows
 WHERE paused_for IS NOT NULL AND resets_at>clock_timestamp()
 UNION ALL SELECT plugin_id,reason,paused_at,NULL::timestamptz FROM studio_plugin_capacity_pauses;

CREATE FUNCTION studio_plugin_capacity_used(plugin text, metric text) RETURNS bigint
LANGUAGE plpgsql AS $$
BEGIN
  IF metric='schedules' THEN RETURN (SELECT count(*) FROM studio_plugin_schedules WHERE plugin_id=plugin); END IF;
  RETURN (SELECT CASE WHEN metric='data_bytes' THEN coalesce(sum(bytes),0) ELSE count(*) END
          FROM studio_plugin_data WHERE plugin_id=plugin);
END $$;

CREATE FUNCTION studio_plugin_recheck_capacity(plugin text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE pause studio_plugin_capacity_pauses%ROWTYPE; amount bigint;
BEGIN
  FOR pause IN SELECT * FROM studio_plugin_capacity_pauses WHERE plugin_id=plugin ORDER BY reason FOR UPDATE LOOP
    amount := studio_plugin_capacity_used(plugin,pause.reason);
    -- A rejected write has not consumed any space. Recovery needs a decrease
    -- in the binding metric, or a rollback of the writes that filled it.
    IF amount <= pause.ceiling AND amount < pause.used THEN
      DELETE FROM studio_plugin_capacity_pauses WHERE plugin_id=plugin AND reason=pause.reason;
      INSERT INTO studio_plugin_audit(plugin_id,page_id,action_id,outcome,detail)
       VALUES(plugin,'quota','resumed','succeeded',(to_jsonb(pause)||jsonb_build_object('remaining_usage',amount))::text);
    END IF;
  END LOOP;
END $$;

CREATE FUNCTION studio_plugin_pause_capacity(plugin text,metric text,amount bigint,cap bigint)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('studio-plugin-data:'||plugin,0));
  WITH added AS (
    INSERT INTO studio_plugin_capacity_pauses(plugin_id,reason,used,ceiling)
    VALUES(plugin,metric,amount,cap) ON CONFLICT DO NOTHING RETURNING *
  ) INSERT INTO studio_plugin_audit(plugin_id,page_id,action_id,outcome,detail)
    SELECT plugin,'quota','paused','succeeded',to_jsonb(added)::text FROM added;
  PERFORM studio_plugin_recheck_capacity(plugin);
END $$;

CREATE FUNCTION studio_plugin_capacity_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM studio_plugin_recheck_capacity(OLD.plugin_id);
  RETURN NULL;
END $$;
CREATE TRIGGER studio_plugin_data_released AFTER DELETE OR UPDATE OF bytes ON studio_plugin_data
 FOR EACH ROW EXECUTE FUNCTION studio_plugin_capacity_cleanup();
CREATE TRIGGER studio_plugin_schedule_released AFTER DELETE ON studio_plugin_schedules
 FOR EACH ROW EXECUTE FUNCTION studio_plugin_capacity_cleanup();

-- Installations created before data usage was serialized can already exceed a limit.
SELECT studio_plugin_pause_capacity(plugin_id,'data_keys',count(*),2000) FROM studio_plugin_data
 GROUP BY plugin_id HAVING count(*)>2000;
SELECT studio_plugin_pause_capacity(plugin_id,'data_bytes',sum(bytes),16777216) FROM studio_plugin_data
 GROUP BY plugin_id HAVING sum(bytes)>16777216;
