-- Submission receipts survive job deletion so an old retry cannot freeze funds twice.
CREATE TABLE studio_plugin_job_submissions (
  plugin_id text NOT NULL REFERENCES studio_packages(id),
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  request_key text NOT NULL,
  fingerprint text NOT NULL,
  job_public_id bigint NOT NULL UNIQUE,
  PRIMARY KEY(plugin_id, workspace_id, actor_id, request_key)
);
