-- End the external sign-in flow without invalidating local password sessions.
DELETE FROM sessions
WHERE oliverbuild_identity_id IS NOT NULL
   OR user_id IN (SELECT id FROM users WHERE password = '!oliverbuild');

DROP TABLE oliverbuild_refresh_tokens;
DROP TABLE oliverbuild_grants;
DROP TABLE oliverbuild_assertions;
DROP TABLE oliverbuild_flows;
ALTER TABLE sessions DROP COLUMN oliverbuild_identity_id;
DROP TABLE oliverbuild_identities;
DROP INDEX users_oliverbuild_email;

-- Some installations have local contact details. Preserve them on upgrade.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users WHERE email IS NOT NULL) THEN
    ALTER TABLE users DROP COLUMN email;
  END IF;
END $$;

-- Users with no local password may still own media, credit or workspaces.
UPDATE users SET password = '!disabled', active = false WHERE password = '!oliverbuild';
