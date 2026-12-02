import { one, type Sql } from "@fumiao/platform/db.js";
import type { CanvasNode } from "./canvas-draft.js";

// Only native media carries a host-written delivery index. Existing plugin
// queries retain their historical tie-breakers.
export const nativeOutputIndex = "CASE WHEN j.plugin_id IS NULL THEN (a.metadata->>'outputIndex')::int END";

export const selectNodeJob = `SELECT j.state,a.public_id AS result,l.fallback_media_id FROM canvas_job_links l
  JOIN jobs j ON j.id=l.job_id AND j.deleted_at IS NULL
  LEFT JOIN LATERAL (SELECT a.public_id FROM job_assets r JOIN assets a ON a.id=r.asset_id
    WHERE r.job_id=j.id AND r.role='output' ORDER BY ${nativeOutputIndex},a.created_at,a.public_id LIMIT 1) a ON true`;
export async function canvasNodeMedia(
  sql: Sql,
  project: string,
  node: CanvasNode,
  adoptedOnly = false,
  fixedInput = false,
  lock = fixedInput,
): Promise<string | null> {
  if (node.use_media) return node.media_id;
  if (adoptedOnly && !node.active_job) return null;
  const row = await one(
    sql,
    `${selectNodeJob}
    WHERE l.project_id=$1 AND l.node=$2 ${node.active_job ? "AND j.public_id=$3" : "ORDER BY l.id DESC LIMIT 1"}
    ${adoptedOnly ? "AND j.kind='video' AND j.workspace_id=(SELECT workspace_id FROM documents WHERE id=$1) FOR SHARE OF j" : ""}
    ${fixedInput && node.active_job ? `AND j.state='completed'
      AND j.workspace_id=(SELECT workspace_id FROM documents WHERE id=$1)
      ${lock ? "FOR SHARE OF j" : ""}` : ""}`,
    [project, node.id, ...(node.active_job ? [node.active_job] : [])],
  );
  if (!row) return adoptedOnly || (fixedInput && node.active_job) ? null : node.media_id;
  if (row.state === "completed" && row.result) return row.result;
  return node.active_job ? null : row.fallback_media_id;
}
