-- Local email is optional. Existing username-only users are not backfilled from
-- an external provider. Even a verified provider email is never a login key.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email text;
CREATE INDEX users_oliverbuild_email ON users (lower(btrim(email))) WHERE email IS NOT NULL;

-- A detached subject keeps a tombstone so the next assertion cannot silently
-- create a second account. Explicit linking can claim the subject again.
CREATE TABLE oliverbuild_identities (
  id uuid PRIMARY KEY,
  issuer text NOT NULL,
  subject text NOT NULL,
  user_id uuid UNIQUE REFERENCES users,
  email_hint_hash text,
  linked_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (issuer, subject)
);
CREATE INDEX oliverbuild_email_hint ON oliverbuild_identities(email_hint_hash) WHERE email_hint_hash IS NOT NULL;

-- Local password sessions remain independent of OIDC sessions.
ALTER TABLE sessions ADD COLUMN oliverbuild_identity_id uuid REFERENCES oliverbuild_identities;
CREATE INDEX sessions_oliverbuild_identity ON sessions(oliverbuild_identity_id) WHERE oliverbuild_identity_id IS NOT NULL;

-- One-use browser flows. Only the initiating browser has the PKCE verifier.
CREATE TABLE oliverbuild_flows (
  state_hash text PRIMARY KEY,
  verifier_hash text NOT NULL,
  nonce text NOT NULL,
  session_hash text REFERENCES sessions(token) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX oliverbuild_flows_expiry ON oliverbuild_flows(expires_at);

-- Unique across API replicas, including assertions rejected after verification.
CREATE TABLE oliverbuild_assertions (
  replay_hash text PRIMARY KEY,
  expires_at timestamptz NOT NULL
);
CREATE INDEX oliverbuild_assertions_expiry ON oliverbuild_assertions(expires_at);

-- One row per client grant. Rotation replaces the only active access token.
-- Retain all refresh hashes until the grant is revoked or expires, so replay
-- of any ancestor can delete the entire family in one transaction.
CREATE TABLE oliverbuild_grants (
  id uuid PRIMARY KEY,
  identity_id uuid NOT NULL REFERENCES oliverbuild_identities,
  audience text NOT NULL,
  workspace_id uuid NOT NULL REFERENCES workspaces,
  access_hash text UNIQUE NOT NULL,
  access_expires_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX oliverbuild_grants_identity ON oliverbuild_grants(identity_id);
CREATE INDEX oliverbuild_grants_expiry ON oliverbuild_grants(expires_at);
CREATE TABLE oliverbuild_refresh_tokens (
  token_hash text PRIMARY KEY,
  grant_id uuid NOT NULL REFERENCES oliverbuild_grants ON DELETE CASCADE,
  used_at timestamptz
);
CREATE INDEX oliverbuild_refresh_grant ON oliverbuild_refresh_tokens(grant_id);
