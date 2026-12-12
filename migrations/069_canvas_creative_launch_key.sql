CREATE UNIQUE INDEX documents_creative_launch_key
  ON documents (workspace_id, owner_id, (COALESCE(body->>'launchKey', public_id)))
  WHERE kind = 'canvas' AND body ? 'launchHash';
