CREATE TABLE studio_plugin_notifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plugin_id text NOT NULL,
  plugin_label text NOT NULL,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delivery_key text NOT NULL,
  title text NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  read_at timestamptz,
  UNIQUE (plugin_id, workspace_id, recipient_id, delivery_key)
);
CREATE INDEX studio_plugin_notifications_inbox
  ON studio_plugin_notifications (workspace_id, recipient_id, id DESC);
CREATE INDEX studio_plugin_notifications_unread
  ON studio_plugin_notifications (workspace_id, recipient_id, id DESC) WHERE read_at IS NULL;
CREATE INDEX studio_plugin_notifications_recent
  ON studio_plugin_notifications (plugin_id, created_at DESC);

-- A separate row serializes sends across workers without upgrading the installation
-- locks held by canvas and page transactions. It also fences repeatable-read writers.
CREATE TABLE studio_plugin_notification_senders (
  plugin_id text PRIMARY KEY,
  last_sent_at timestamptz
);
CREATE FUNCTION studio_plugin_notify(
  plugin text, label text, space uuid, recipient uuid, delivery text, subject text, content text
) RETURNS TABLE(notification_id bigint, outcome text) LANGUAGE plpgsql AS $$
DECLARE
  prior studio_plugin_notifications%ROWTYPE;
  observed timestamptz;
  plugin_count integer;
  user_count integer;
BEGIN
  INSERT INTO studio_plugin_notification_senders(plugin_id) VALUES(plugin)
    ON CONFLICT DO NOTHING;
  PERFORM 1 FROM studio_plugin_notification_senders WHERE plugin_id=plugin FOR UPDATE;
  SELECT * INTO prior FROM studio_plugin_notifications
    WHERE plugin_id=plugin AND workspace_id=space AND recipient_id=recipient AND delivery_key=delivery;
  IF FOUND THEN
    RETURN QUERY SELECT prior.id, CASE WHEN prior.title=subject AND prior.message=content THEN 'sent' ELSE 'conflict' END;
    RETURN;
  END IF;
  observed := clock_timestamp();
  SELECT count(*), count(*) FILTER (WHERE recipient_id=recipient) INTO plugin_count,user_count
    FROM studio_plugin_notifications WHERE plugin_id=plugin AND created_at>observed-interval '1 minute';
  IF plugin_count>=60 OR user_count>=5 THEN
    RETURN QUERY SELECT NULL::bigint, 'limited'::text;
    RETURN;
  END IF;
  UPDATE studio_plugin_notification_senders SET last_sent_at=observed WHERE plugin_id=plugin;
  RETURN QUERY INSERT INTO studio_plugin_notifications
    (plugin_id,plugin_label,workspace_id,recipient_id,delivery_key,title,message,created_at)
    VALUES(plugin,label,space,recipient,delivery,subject,content,observed) RETURNING id, 'sent'::text;
END $$;
