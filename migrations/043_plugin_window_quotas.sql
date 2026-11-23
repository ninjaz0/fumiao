-- Timed quotas are independent of an installation's enabled/removing flags.
-- Keep the same counters across package updates, restarts and reinstallations.
CREATE TABLE studio_plugin_quota_policy (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  window_seconds integer NOT NULL CHECK (window_seconds BETWEEN 1 AND 86400),
  cpu_ms bigint NOT NULL CHECK (cpu_ms >= 0),
  host_calls bigint NOT NULL CHECK (host_calls >= 0),
  http_bytes bigint NOT NULL CHECK (http_bytes >= 0)
);
INSERT INTO studio_plugin_quota_policy VALUES (true,3600,60000,10000,268435456);

CREATE TABLE studio_plugin_quota_windows (
  plugin_id text PRIMARY KEY,
  started_at timestamptz NOT NULL,
  resets_at timestamptz NOT NULL CHECK (resets_at > started_at),
  cpu_ms numeric(24,3) NOT NULL DEFAULT 0 CHECK (cpu_ms >= 0),
  host_calls bigint NOT NULL DEFAULT 0 CHECK (host_calls >= 0),
  http_bytes bigint NOT NULL DEFAULT 0 CHECK (http_bytes >= 0),
  paused_for text CHECK (paused_for IN ('cpu','calls','http')),
  paused_at timestamptz,
  CHECK ((paused_for IS NULL)=(paused_at IS NULL))
);
CREATE INDEX studio_plugin_quota_due ON studio_plugin_quota_windows(resets_at)
  WHERE paused_for IS NOT NULL;

CREATE INDEX studio_plugin_quota_audit ON studio_plugin_audit(plugin_id,id DESC)
  WHERE page_id='quota' AND kind IS NULL;

-- A single UPDATE wins the transition, even when several workers or a new
-- request discover the expired window at the same time.
CREATE FUNCTION studio_plugin_resume_quotas(only_plugin text DEFAULT NULL, observed timestamptz DEFAULT clock_timestamp())
RETURNS void LANGUAGE SQL AS $$
  WITH due AS (
    SELECT plugin_id,paused_for FROM studio_plugin_quota_windows
    WHERE paused_for IS NOT NULL AND resets_at<=observed AND (only_plugin IS NULL OR plugin_id=only_plugin)
    ORDER BY plugin_id FOR UPDATE SKIP LOCKED
  ), resumed AS (
    UPDATE studio_plugin_quota_windows q SET paused_for=NULL,paused_at=NULL FROM due
    WHERE q.plugin_id=due.plugin_id
    RETURNING q.plugin_id,q.started_at,q.resets_at,due.paused_for,q.cpu_ms,q.host_calls,q.http_bytes
  )
  INSERT INTO studio_plugin_audit(plugin_id,page_id,action_id,outcome,detail)
    SELECT plugin_id,'quota','resumed','succeeded',to_jsonb(resumed)::text FROM resumed
$$;

CREATE FUNCTION studio_plugin_charge_quota(
  plugin text,cpu_delta numeric,calls_delta bigint,http_delta bigint,observed timestamptz DEFAULT clock_timestamp()
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  policy studio_plugin_quota_policy%ROWTYPE;
  usage studio_plugin_quota_windows%ROWTYPE;
  first_at timestamptz;
  reason text;
BEGIN
  IF cpu_delta<0 OR calls_delta<0 OR http_delta<0 THEN RAISE EXCEPTION 'negative resource usage'; END IF;
  SELECT * INTO STRICT policy FROM studio_plugin_quota_policy WHERE singleton;
  first_at := to_timestamp(floor(extract(epoch FROM observed)/policy.window_seconds)*policy.window_seconds);
  INSERT INTO studio_plugin_quota_windows(plugin_id,started_at,resets_at)
    VALUES(plugin,first_at,first_at+make_interval(secs=>policy.window_seconds))
    ON CONFLICT(plugin_id) DO NOTHING;
  SELECT * INTO STRICT usage FROM studio_plugin_quota_windows WHERE plugin_id=plugin FOR UPDATE;
  IF usage.resets_at<=observed THEN
    PERFORM studio_plugin_resume_quotas(plugin,observed);
    UPDATE studio_plugin_quota_windows SET started_at=first_at,resets_at=first_at+make_interval(secs=>policy.window_seconds),
      cpu_ms=0,host_calls=0,http_bytes=0 WHERE plugin_id=plugin;
  END IF;
  UPDATE studio_plugin_quota_windows SET cpu_ms=cpu_ms+cpu_delta,host_calls=host_calls+calls_delta,http_bytes=http_bytes+http_delta
    WHERE plugin_id=plugin RETURNING * INTO usage;
  reason := CASE WHEN usage.cpu_ms>policy.cpu_ms THEN 'cpu'
                 WHEN usage.host_calls>policy.host_calls THEN 'calls'
                 WHEN usage.http_bytes>policy.http_bytes THEN 'http' END;
  IF usage.paused_for IS NULL AND reason IS NOT NULL THEN
    UPDATE studio_plugin_quota_windows SET paused_for=reason,paused_at=observed WHERE plugin_id=plugin RETURNING * INTO usage;
    INSERT INTO studio_plugin_audit(plugin_id,page_id,action_id,outcome,detail)
      VALUES(plugin,'quota','paused','succeeded',to_jsonb(usage)::text);
  END IF;
END $$;
