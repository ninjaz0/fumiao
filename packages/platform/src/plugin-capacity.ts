import { z } from "zod";
import type { Database } from "./db.js";
import { one } from "./db.js";
import { requireValue } from "./security.js";
import { lockPluginData } from "./plugin-host.js";

const selection = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("schedule"), id: z.string().uuid() }).strict(),
  z
    .object({
      kind: z.literal("data"),
      key: z.string().min(1).max(200),
      workspace: z.string().uuid().nullable(),
      revision: z.string().regex(/^\d+$/),
    })
    .strict(),
]);

export async function capacityEntries(
  db: Database,
  plugin: string,
  offset: number,
) {
  const { rows } = await db.query(
    `
    SELECT item,space FROM (
      SELECT jsonb_build_object('kind','data','key',d.key,'workspace',d.workspace_id,'revision',d.xmin::text,'bytes',d.bytes) AS item,
        coalesce(w.name,'全站') AS space,d.workspace_id,d.key,0 AS category
      FROM studio_plugin_data d LEFT JOIN workspaces w ON w.id=d.workspace_id WHERE d.plugin_id=$1
      UNION ALL
      SELECT jsonb_build_object('kind','schedule','id',s.id,'key',s.key,'interval',s.interval_seconds),
        w.name,s.workspace_id,s.key,1 FROM studio_plugin_schedules s JOIN workspaces w ON w.id=s.workspace_id WHERE s.plugin_id=$1
    ) items ORDER BY category DESC,workspace_id NULLS FIRST,key LIMIT 31 OFFSET $2`,
    [plugin, offset],
  );
  return { items: rows.slice(0, 30), more: rows.length > 30 };
}

export async function releaseCapacity(
  db: Database,
  plugin: string,
  actor: string,
  input: unknown,
) {
  const item = selection.parse(input);
  return db.transaction(async (sql) => {
    requireValue(
      await one(
        sql,
        "SELECT 1 FROM studio_packages WHERE id=$1 AND installed FOR SHARE",
        [plugin],
      ),
      404,
      "插件已移除",
    );
    await lockPluginData(sql, plugin);
    const removed =
      item.kind === "schedule"
        ? await one(
            sql,
            "DELETE FROM studio_plugin_schedules WHERE plugin_id=$1 AND id=$2 RETURNING key,workspace_id",
            [plugin, item.id],
          )
        : await one(
            sql,
            "DELETE FROM studio_plugin_data WHERE plugin_id=$1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND key=$3 AND xmin::text=$4 RETURNING key,workspace_id",
            [plugin, item.workspace, item.key, item.revision],
          );
    requireValue(removed, 409, "条目已变化，请刷新后重试");
    await sql.query(
      `INSERT INTO studio_plugin_audit(plugin_id,page_id,action_id,actor_id,workspace_id,target,outcome)
      VALUES($1,'capacity',$2,$3,$4,$5,'succeeded')`,
      [
        plugin,
        item.kind === "schedule" ? "cancel" : "delete",
        actor,
        removed.workspace_id,
        removed.key,
      ],
    );
    return { ok: true };
  });
}
