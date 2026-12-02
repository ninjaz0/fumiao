import { one, type Sql } from "@fumiao/platform/db.js";
import { parseCanvasDocument, type CanvasNode } from "./canvas-draft.js";
import { canvasDocumentJson } from "./canvas-values.js";
import { nativeOutputIndex } from "./job-output.js";

export const activeCanvasJobStates = [
  "queued",
  "dispatching",
  "running",
  "finalizing",
  "uncertain",
];

type Tail =
  | { state: "pending"; job: string }
  | {
      state: "completed";
      source: { id: string; public_id: string; object_key: string };
      frame: string | null;
    };

async function findDerivedTailFrame(
  sql: Sql,
  workspace: string,
  sourcePublicId: string,
  refs: string[],
  packs: string[],
) {
  const frame = await one(
    sql,
    `SELECT public_id FROM assets a WHERE workspace_id=$1 AND state='ready'
    AND metadata->>'derivation'='tail_frame' AND metadata->>'derived_from'=$2
    ORDER BY (public_id=ANY($3::text[]) OR EXISTS (
      SELECT 1 FROM documents d WHERE d.public_id=ANY($4::text[]) AND d.kind='pack' AND NOT d.deleted
        AND (d.body->'assets') ? a.id::text)) DESC,created_at DESC,id DESC LIMIT 1`,
    [workspace, sourcePublicId, refs, packs],
  );
  return frame?.public_id ?? null;
}

async function resolveVideoAssetByPublicId(
  sql: Sql,
  workspace: string,
  publicId: string | null | undefined,
) {
  if (!publicId) return null;
  const asset = await one(
    sql,
    `SELECT id, public_id, object_key FROM assets
     WHERE workspace_id=$1 AND public_id=$2 AND state='ready'
       AND original_kind IN ('video', 'ref_video')`,
    [workspace, publicId],
  );
  if (!asset) return null;
  return {
    id: String(asset.id),
    public_id: String(asset.public_id),
    object_key: String(asset.object_key),
  };
}

/** Inspect an inherited frame without extracting bytes or scheduling work. */
export async function readCanvasTail(
  sql: Sql,
  project: string,
  workspace: string,
  parent: string | CanvasNode,
  refs: string[],
  packs: string[] = [],
): Promise<Tail | null> {
  let parentNode: CanvasNode | undefined =
    typeof parent === "string" ? undefined : parent;
  const parentId = typeof parent === "string" ? parent : parent.id;
  if (!parentNode) {
    const docRow = await one(
      sql,
      "SELECT document FROM canvas_documents WHERE project_id=$1",
      [project],
    );
    if (docRow?.document) {
      parentNode = parseCanvasDocument(
        canvasDocumentJson(docRow.document),
      ).nodes.find((n) => n.id === parentId && n.type === "video");
    }
  }
  if (parentNode?.use_media) {
    const source = await resolveVideoAssetByPublicId(
      sql,
      workspace,
      parentNode.media_id,
    );
    if (!source) return null;
    return {
      state: "completed",
      source,
      frame: await findDerivedTailFrame(
        sql,
        workspace,
        source.public_id,
        refs,
        packs,
      ),
    };
  }
  const job = await one(
    sql,
    `SELECT j.id, j.state, l.fallback_media_id, output.id AS asset_id, output.public_id, output.object_key
    FROM canvas_job_links l JOIN jobs j ON j.id=l.job_id
    LEFT JOIN LATERAL (SELECT a.id,a.public_id,a.object_key FROM job_assets ja JOIN assets a ON a.id=ja.asset_id
      WHERE ja.job_id=j.id AND ja.role='output' AND a.state='ready'
      ORDER BY ${nativeOutputIndex},a.created_at,a.public_id LIMIT 1) output ON TRUE
    WHERE l.project_id=$1 AND l.node=$2 AND j.kind='video' AND j.deleted_at IS NULL
      ${parentNode?.active_job ? "AND j.public_id=$3" : ""}
    ORDER BY l.id DESC LIMIT 1`,
    [project, parentId, ...(parentNode?.active_job ? [parentNode.active_job] : [])],
  );
  if (!job) {
    if (parentNode && !parentNode.active_job && parentNode.media_id) {
      const source = await resolveVideoAssetByPublicId(
        sql,
        workspace,
        parentNode.media_id,
      );
      if (source) {
        return {
          state: "completed",
          source,
          frame: await findDerivedTailFrame(
            sql,
            workspace,
            source.public_id,
            refs,
            packs,
          ),
        };
      }
    }
    return null;
  }
  if (activeCanvasJobStates.includes(job.state))
    return { state: "pending", job: job.id };
  if (job.state !== "completed" || !job.asset_id) {
    if (!parentNode?.active_job && job.fallback_media_id) {
      const source = await resolveVideoAssetByPublicId(
        sql,
        workspace,
        String(job.fallback_media_id),
      );
      if (source) {
        return {
          state: "completed",
          source,
          frame: await findDerivedTailFrame(
            sql,
            workspace,
            source.public_id,
            refs,
            packs,
          ),
        };
      }
    }
    return null;
  }
  return {
    state: "completed",
    source: {
      id: job.asset_id,
      public_id: job.public_id,
      object_key: job.object_key,
    },
    frame: await findDerivedTailFrame(
      sql,
      workspace,
      job.public_id,
      refs,
      packs,
    ),
  };
}

export function withTailCount(refs: Set<string>, tail: Tail | null) {
  if (!tail) return refs.size;
  return (
    refs.size +
    Number(tail.state === "pending" || !tail.frame || !refs.has(tail.frame))
  );
}
