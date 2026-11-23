import { one, type Sql } from "./db.js";
import { DomainError } from "./security.js";

export const quotaLabels = {
  cpu: "CPU 时间",
  calls: "宿主调用次数",
  http: "HTTP 流量",
} as const;

export const capacityLabels: Record<string, string> = {
  data_bytes: "数据容量",
  data_keys: "数据键数量",
  schedules: "定时任务数量",
};

export async function admitPluginWork(sql: Sql, plugin: string) {
  const tables = await one(
    sql,
    `SELECT to_regclass('studio_plugin_active_pauses') AS combined,
    to_regclass('studio_plugin_quota_windows') AS timed`,
  );
  if (!tables.timed) return;
  const query = tables.combined
    ? "SELECT reason FROM studio_plugin_active_pauses WHERE plugin_id=$1 ORDER BY resets_at NULLS FIRST,reason LIMIT 1"
    : "SELECT paused_for AS reason FROM studio_plugin_quota_windows WHERE plugin_id=$1 AND paused_for IS NOT NULL AND resets_at>clock_timestamp()";
  const pause = await one(sql, query, [plugin]);
  if (!pause) return;
  const capacity = capacityLabels[pause.reason];
  if (capacity)
    throw new DomainError(
      429,
      "插件超过" + capacity + "配额，管理员清理后自动恢复新任务",
    );
  throw new DomainError(
    429,
    "插件超过" +
      quotaLabels[pause.reason as keyof typeof quotaLabels] +
      "配额，新任务将在窗口重置后自动恢复",
  );
}
