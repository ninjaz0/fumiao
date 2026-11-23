export const scopeTables = `FROM studio_packages p JOIN studio_package_releases release USING(id,version)
 CROSS JOIN workspaces w CROSS JOIN users u`;
export const capabilityPermission = (
  capability: "assets" | "jobs",
  lock = false,
) => `p.installed AND p.enabled AND NOT p.removing AND u.active AND u.deleted_at IS NULL
 AND release.package->'contributes'->'hostCapabilities' ? '${capability}'
 AND ((w.kind='personal' AND w.owner_id=u.id) OR (w.kind='team' AND (u.role='admin'
 OR EXISTS(SELECT 1 FROM members m WHERE m.workspace_id=w.id AND m.user_id=u.id ${lock ? "FOR SHARE" : ""}))))`;
export const capabilityAccessQuery = (
  capability: "assets" | "jobs",
  lock = false,
) => `SELECT p.revision,u.public_id AS actor,w.public_id AS workspace ${scopeTables}
  WHERE p.id=$1 AND w.id=$2 AND u.id=$3 AND ${capabilityPermission(capability, lock)} ${lock ? "FOR SHARE OF p,w,u" : ""}`;
