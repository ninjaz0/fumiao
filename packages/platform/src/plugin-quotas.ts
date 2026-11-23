import { one, type Sql } from "./db.js";
import { DomainError } from "./security.js";

export const quotaLabels = {
  cpu: "CPU 时间",
  calls: "宿主调用次数",
  http: "HTTP 流量",
} as const;

export async function admitPluginWork(sql: Sql, plugin: string) {
  if (
    !(
      await one(
        sql,
        "SELECT to_regclass('studio_plugin_quota_windows') AS available",
      )
    ).available
  )
    return;
  const row = await one(
    sql,
    "SELECT paused_for,resets_at<=clock_timestamp() AS expired FROM studio_plugin_quota_windows WHERE plugin_id=$1 AND paused_for IS NOT NULL",
    [plugin],
  );
  if (!row) return;
  // The new request is eligible immediately. The worker or the next charge
  // records recovery, without holding a quota row lock in the business transaction.
  if (row.expired) return;
  throw new DomainError(
    429,
    "插件超过" +
      quotaLabels[row.paused_for as keyof typeof quotaLabels] +
      "配额，新任务将在窗口重置后自动恢复",
  );
}
