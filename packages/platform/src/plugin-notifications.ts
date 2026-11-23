import { notificationInput } from "@fumiao/plugin-sdk/notifications.js";
import { one, type Sql } from "./db.js";
import { requireValue } from "./security.js";
import type { HostGrant } from "./plugin-host.js";

export async function sendPluginNotification(
  sql: Sql,
  grant: HostGrant,
  actor: string | undefined,
  args: unknown[],
) {
  const parsed = notificationInput.safeParse(args[0]);
  requireValue(args.length === 1 && parsed.success, 400, "通知参数无效");
  const input = parsed.data;
  requireValue(actor || input.recipient, 400, "请指定通知接收者");
  // The invocation supplies the workspace and actor. An explicitly addressed user
  // must belong to it, including when the call originates from a background event.
  const target = await one(
    sql,
    `SELECT recipient.id,release.package->>'label' AS label
    FROM studio_packages p JOIN studio_package_releases release USING(id,version)
    JOIN workspaces w ON w.id=$2 JOIN users recipient ON
      (CASE WHEN $4::bigint IS NULL THEN recipient.id=$3::uuid ELSE recipient.public_id=$4 END)
    WHERE p.id=$1 AND p.installed AND p.enabled AND NOT p.removing
      AND release.package->'contributes'->'hostCapabilities' ? 'notify'
      AND recipient.active AND recipient.deleted_at IS NULL
      AND ((w.kind='personal' AND w.owner_id=recipient.id) OR (w.kind='team' AND
        ((recipient.id=$3 AND recipient.role='admin') OR EXISTS
          (SELECT 1 FROM members WHERE workspace_id=w.id AND user_id=recipient.id FOR SHARE))))
      AND ($3 IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id=$3 AND u.active AND u.deleted_at IS NULL
        AND ((w.kind='personal' AND w.owner_id=u.id) OR (w.kind='team' AND (u.role='admin' OR EXISTS
          (SELECT 1 FROM members WHERE workspace_id=w.id AND user_id=u.id FOR SHARE)))) FOR SHARE))
    FOR SHARE OF p,w,recipient`,
    [grant.pluginId, grant.workspace, actor ?? null, input.recipient ?? null],
  );
  requireValue(target, 403, "此工作区不可向该用户发送通知");
  const result = await one(
    sql,
    "SELECT notification_id::float8 AS id,outcome FROM studio_plugin_notify($1,$2,$3,$4,$5,$6,$7)",
    [
      grant.pluginId,
      target.label,
      grant.workspace,
      target.id,
      input.key,
      input.title,
      input.message,
    ],
  );
  requireValue(result.outcome !== "conflict", 409, "通知编号已用于其他内容");
  requireValue(
    result.outcome !== "limited",
    429,
    "插件通知发送过于频繁，请稍后重试",
  );
  return { id: result.id };
}
