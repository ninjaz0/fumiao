import type { Sql } from "@fumiao/platform/db.js";
import { requireValue } from "@fumiao/platform/security.js";
import { parseBody } from "./validation.js";

// Phase timestamps precede commit. The worker does provider I/O and downloads
// outside the phase writes, so allow five seconds for SQL and short lock waits.
export const JOB_CURSOR_LAG_SECONDS = 5;

export type JobLookup =
  { id: number } | { uid: string } | { since?: unknown; limit?: unknown };

export async function selectJobs(
  sql: Sql,
  workspace: string,
  owner: string,
  lookup: JobLookup,
) {
  if ("uid" in lookup || "id" in lookup) {
    const byUid = "uid" in lookup;
    const { rows } = await sql.query(
      `SELECT id FROM jobs WHERE workspace_id=$1 AND deleted_at IS NULL
        AND ${byUid ? "owner_id=$2 AND studio_client_uid=$3" : "public_id=$2"} LIMIT 2`,
      byUid
        ? [workspace, owner, parseBody(lookup, { uid: { kind: "uuid" } }).uid]
        : [workspace, lookup.id],
    );
    requireValue(
      rows.length < 2,
      409,
      "该 UID 对应多个模型的任务，请按任务编号查询",
    );
    return { ids: rows.map((r) => r.id), next_cursor: null, order: undefined };
  }

  const { since, limit } = lookup;
  const paged = since !== undefined || limit !== undefined;
  requireValue(
    limit === undefined ||
      (typeof limit === "string" && /^(?:[1-9]\d?|100)$/.test(limit)),
    400,
    "limit 须为 1–100 的整数",
  );
  const cursor =
    typeof since === "string" &&
    /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z)_(\d{1,19})$/.exec(since);
  requireValue(
    since === undefined ||
      since === "" ||
      (cursor &&
        Number.isFinite(Date.parse(cursor[1])) &&
        new Date(cursor[1]).toISOString().slice(0, 23) ===
          cursor[1].slice(0, 23) &&
        !cursor[1].startsWith("0000") &&
        BigInt(cursor[2]) <= 9223372036854775807n),
    400,
    "since 游标无效",
  );
  // Keep PostgreSQL microseconds. JS Date truncation can repeat the final row forever.
  // The full list reads all jobs separately, but its cursor also seeds incremental reads.
  const { rows } = await sql.query(
    `SELECT j.id, j.public_id, to_char(j.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS stamp
       FROM jobs j LEFT JOIN plugin_versions v ON v.id=j.plugin_id AND v.version=j.plugin_version
      WHERE j.workspace_id=$1 AND j.deleted_at IS NULL AND j.kind IN ('image','video','audio')
        AND (j.plugin_id='legacy-archive' OR v.endpoint IS NULL OR j.original_uid IS NOT NULL)
        AND (j.updated_at,j.public_id)>($2::timestamptz,$3::bigint)
        AND j.updated_at <= (SELECT clock_timestamp() - $5 * interval '1 second')
      ORDER BY ${paged ? "j.updated_at, j.public_id" : "j.updated_at DESC, j.public_id DESC"} LIMIT $4`,
    [
      workspace,
      cursor ? cursor[1] : "-infinity",
      cursor ? cursor[2] : 0,
      paged ? Number(limit ?? 50) : 1,
      JOB_CURSOR_LAG_SECONDS,
    ],
  );
  const last = rows.at(-1);
  return {
    order: paged
      ? new Map(rows.map((r, i) => [Number(r.public_id), i]))
      : undefined,
    ids: paged ? rows.map((r) => r.id) : undefined,
    next_cursor: last ? last.stamp + "_" + last.public_id : since || null,
  };
}
