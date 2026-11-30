import {
  canvasShotOrder,
  tailParentNode,
} from "@fumiao/plugin-sdk/canvas-ports.js";
import { evaluateFormConstraints, type ModelForm, type Value } from "@fumiao/plugin-sdk/model-form.js";
import { creditUnits } from "@fumiao/platform/credit-amount.js";
import { DomainError, requireValue } from "@fumiao/platform/security.js";
import type { CanvasSubmissionModels } from "@fumiao/platform/canvas-submission.js";
import type { StudioCatalog } from "@fumiao/platform/catalog.js";
import { one, type Sql } from "@fumiao/platform/db.js";
import type { PrecheckHealth, PrecheckItem } from "./batch-precheck.js";
import type { CanvasDocument, CanvasNode } from "./canvas-draft.js";
import { readCanvasTail } from "./canvas-tail.js";
import { canvasMediaParameters } from "./canvas-values.js";
import {
  canvasTailReferences,
  canvasVisualPayload,
  canvasWithTailFrame,
  resolveCanvasSources,
  resolveCanvasVisualBase,
} from "./director-inputs.js";
import {
  validateH3References,
  type H3ReferenceValidationItem,
} from "./h3-references.js";

const referenceKind = {
  ref: "image",
  ref_video: "video",
  ref_audio: "audio",
  video: "video",
  audio: "audio",
} as const;
type ReferenceKind = (typeof referenceKind)[keyof typeof referenceKind];
const referenceLabels = { image: "图片", video: "视频", audio: "音频" };

/** Price a document or an unapplied preview using the same references and prospective parent frames. */
export async function canvasMediaQuotes(
  sql: Sql,
  doc: CanvasDocument,
  targets: CanvasNode[],
  options: {
    projectId: string;
    workspaceId: string;
    catalog: StudioCatalog;
    bindings: CanvasSubmissionModels;
    includesImages: boolean;
    requireConnection?: boolean;
  },
) {
  const {
    projectId,
    workspaceId,
    catalog,
    bindings,
    includesImages,
    requireConnection,
  } = options;
  const targetIds = new Set(targets.map(({ id }) => id));
  const forms = new Map<string, ModelForm | null>();
  async function formFor(model: string) {
    if (!forms.has(model)) {
      const row = await one(sql, `SELECT f.forms->c.id AS form FROM studio_catalog c
        JOIN plugin_model_forms f ON f.plugin_id=c.plugin_id AND f.plugin_version=c.plugin_version
        WHERE c.id=$1`, [model]);
      forms.set(model, row?.form ?? null);
    }
    return forms.get(model);
  }
  // Check referenced AssetPack revisions once.
  const packPublicIds = [
    ...new Set(targets.flatMap((n) => n.asset_packs.map((p) => p.id))),
  ];
  const livePackRevisions = new Map<
    string,
    { revision: number; name: string; media: string[] }
  >();
  if (packPublicIds.length) {
    const pRows = (
      await sql.query(
        `SELECT d.public_id, d.title, d.revision, d.pack_text,
         ARRAY(SELECT a.public_id FROM jsonb_array_elements_text(d.body->'assets') AS ids(id) JOIN assets a ON a.id=ids.id::uuid) AS media
         FROM documents d
         LEFT JOIN asset_pack_meta m ON m.pack_id=d.id
         WHERE d.public_id = ANY($1::text[]) AND d.kind='pack' AND NOT d.deleted
         AND (d.workspace_id=$2 OR COALESCE(m.scope,'workspace')='global')`,
        [packPublicIds, workspaceId],
      )
    ).rows;
    for (const r of pRows) {
      livePackRevisions.set(r.public_id, {
        revision: Number(r.revision),
        name: r.pack_text?.name ?? r.title,
        media: r.media,
      });
    }
  }

  const shotOrder = new Map(canvasShotOrder(doc).map((id, i) => [id, i]));
  const plannedVideos = new Set<string>();
  // Evaluate parent video stages in dispatch order, then restore the request's display order.
  const executionOrder = [...targets].sort(
    (a, b) =>
      (shotOrder.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
      (shotOrder.get(b.id) ?? Number.MAX_SAFE_INTEGER),
  );
  async function quote(
    node: CanvasNode,
    stage: "image" | "video",
    busy = false,
  ) {
    const issues: string[] = [];
    let status: PrecheckHealth = "ready";
    let units = 0n;
    let model = "";
    let routeQuote:
      Pick<PrecheckItem, "price_revision_id" | "route_revision"> | undefined;
    if (busy) {
      issues.push("该节点当前有运行中的任务");
      status = "blocked";
    }
    const pending = new Map<string, ReferenceKind>();
    const linked = (await resolveCanvasSources(sql, projectId, doc, node.id)).map((source) => {
      if (source.kind === "text" || source.value) return source;
      const src = source.node;
      if (source.kind === "image" && includesImages && targetIds.has(src.id)) {
        issues.push(`依赖上游图片「${src.title || src.id}」，将按顺序先生成图片`);
        if (status === "ready") status = "warning";
      } else {
        issues.push(`上游参考${referenceLabels[source.kind]}「${src.title || src.id}」尚未就绪`);
        status = "blocked";
      }
      const value = "pending:" + src.id;
      pending.set(value, source.kind);
      return { ...source, value };
    });

    const packMedia: string[] = [];
    for (const sel of node.asset_packs) {
      const live = livePackRevisions.get(sel.id);
      if (!live) {
        issues.push(`绑定的素材包已删除或不可访问 (${sel.id.slice(0, 6)})`);
        status = "blocked";
      } else {
        packMedia.push(...live.media);
        if (live.revision !== sel.revision) {
          issues.push(`素材包「${live.name}」已有新版本，请重新选择`);
          status = "blocked";
        }
      }
    }
    model = node.params.model || "";
    if (!model) {
      try {
        model = bindings.default(stage);
      } catch {
        issues.push(
          stage === "image" ? "未配置默认生图模型" : "未配置默认视频模型",
        );
        status = "blocked";
      }
    }
    if (model) {
      let referenceCount = 0;
      try {
        let base = await resolveCanvasVisualBase(sql, projectId, doc, node, bindings, linked);
        const tailNodeId = stage === "video" && node.tail_inherited && tailParentNode(doc, node.id);
        const planned = Boolean(tailNodeId && plannedVideos.has(tailNodeId));
        const tail = tailNodeId && !planned
          ? await readCanvasTail(sql, projectId, workspaceId, tailNodeId, canvasTailReferences(node, base.refs), node.asset_packs.map(({ id }) => id))
          : null;
        const futureFrame = "pending:tail:" + tailNodeId;
        const pendingTail = planned || tail?.state === "pending";
        if (tail?.state === "completed" && !base.native?.first_frame) {
          const frame = tail.frame ?? futureFrame;
          if (!tail.frame) pending.set(frame, "image");
          base = canvasWithTailFrame(base, frame);
        }
        const payload = canvasVisualPayload(node, base);
        const h3 = "h3" in payload ? payload.h3 : null;
        if (h3?.mode === "frames") {
          requireValue(!node.asset_packs.length, 400, "首尾帧模式请在槽位中直接选择图片");
          requireValue(!h3.video_audio.length, 400, "首尾帧模式只接收图片");
        }
        const refs = new Set([...payload.refs, ...packMedia]);
        if (pendingTail) {
          refs.add(futureFrame);
          pending.set(futureFrame, "image");
        }
        referenceCount = refs.size;
        // Pack expansion still uses the shared original pack limits.
        requireValue(!node.asset_packs.length || referenceCount <= 9, 400, "参考图片合计最多 9 张");
        if (!base.builtin) {
          const values = Object.fromEntries(Object.entries({ ...node.params, ...payload.params }).filter(
            (entry): entry is [string, Value] => ["string", "number", "boolean"].includes(typeof entry[1]),
          ));
          const form = await formFor(model);
          const limits = form ? evaluateFormConstraints(form, values).references : { min: 0, max: 9 };
          const max = h3 ? limits.max : Math.min(9, limits.max);
          requireValue(referenceCount >= limits.min, 400, `至少选择 ${limits.min} 个参考素材`);
          requireValue(referenceCount <= max, 400, `参考素材合计 ${referenceCount} 个，超过上限 ${max} 个`);
          if (h3 && (refs.size || h3.video_audio.length)) {
            const nonPending = [...refs].filter((id) => !pending.has(id));
            const allowedKinds =
              h3.mode === "reference"
                ? ["ref", "ref_video", "ref_audio", "video", "audio"]
                : ["ref", "ref_video", "ref_audio"];
            const { rows } = nonPending.length
              ? await sql.query<{
                  public_id: string;
                  original_kind: keyof typeof referenceKind;
                  metadata: { width?: number; height?: number; duration?: number; audio?: boolean } | null;
                  seconds: number | null;
                  fps: number | null;
                  has_audio: boolean | null;
                  drv_seconds: number | null;
                  drv_fps: number | null;
                  drv_has_audio: boolean | null;
                }>(
                  `SELECT a.public_id, a.original_kind, a.metadata, r.seconds, r.fps, r.has_audio,
                          drv.seconds AS drv_seconds, drv.fps AS drv_fps, drv.has_audio AS drv_has_audio
                   FROM assets a
                   LEFT JOIN asset_reference_media r ON r.asset_id = a.id
                   LEFT JOIN LATERAL (
                     SELECT r2.seconds, r2.fps, r2.has_audio
                     FROM assets d
                     JOIN asset_reference_media r2 ON r2.asset_id = d.id
                     WHERE d.workspace_id = $1
                       AND d.state = 'ready'
                       AND d.metadata->>'derived_from' = a.public_id
                       AND d.metadata->>'derivation' IN ('h3_ref_video', 'h3_ref_audio')
                     ORDER BY d.created_at DESC, d.id DESC
                     LIMIT 1
                   ) drv ON a.original_kind IN ('video', 'audio')
                   WHERE (a.workspace_id = $1 OR a.public_id = ANY($4::text[]))
                     AND a.public_id = ANY($2::text[])
                     AND a.state = 'ready'
                     AND a.original_kind = ANY($3::text[])`,
                  [workspaceId, nonPending, allowedKinds, packMedia],
                )
              : { rows: [] };
            const byId = new Map(rows.map((row) => [row.public_id, row]));
            const items: H3ReferenceValidationItem[] = [...refs].map((id) => {
              const pendingKind = pending.get(id);
              if (pendingKind) return { id, kind: pendingKind, pending: true };
              const row = byId.get(id);
              requireValue(row, 400, "参考素材不存在或格式不受支持");
              const rawDuration = Number(row.metadata?.duration);
              const resolvedSeconds =
                row.seconds ??
                row.drv_seconds ??
                (Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : null);
              const resolvedFps =
                row.fps ??
                row.drv_fps ??
                (row.original_kind === "video" ? 24 : null);
              const resolvedHasAudio =
                row.has_audio ??
                row.drv_has_audio ??
                (row.original_kind === "video"
                  ? row.metadata?.audio !== undefined
                    ? Boolean(row.metadata.audio)
                    : true
                  : row.original_kind === "audio"
                    ? true
                    : null);
              return {
                id,
                kind: referenceKind[row.original_kind],
                width: Number(row.metadata?.width || 0),
                height: Number(row.metadata?.height || 0),
                seconds: resolvedSeconds === null ? null : Number(resolvedSeconds),
                fps: resolvedFps === null ? null : Number(resolvedFps),
                hasAudio:
                  resolvedHasAudio === null ? null : Boolean(resolvedHasAudio),
              };
            });
            validateH3References(
              {
                mode: h3.mode,
                targetSeconds: Number(
                  ("seconds" in payload ? payload.seconds : undefined) ??
                    node.params.seconds,
                ),
                videoAudio: h3.video_audio,
                limits,
              },
              items,
            );
          }
        }
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
        issues.push(error.message);
        status = "blocked";
      }
      const q = await catalog.quoteReadOnly(
        sql,
        model,
        workspaceId,
        stage === "image"
          ? {
              resolution: node.params.resolution,
              image_quality: node.params.image_quality,
              ratio: node.params.ratio,
            }
          : {
              seconds: node.params.seconds,
              quality: node.params.quality,
              ratio: node.params.ratio,
            },
        {
          kind: stage,
          requireConnection,
          nativeParams: canvasMediaParameters(node.extra_params),
          referenceCount,
        },
      );
      if (!q.allowed || !q.priced) {
        issues.push(
          `节点「${node.title || node.id}」：${q.reason || "当前模型不可用或未定价"}`,
        );
        status = "blocked";
      } else {
        units = creditUnits(String(q.exactAmount ?? q.amount));
        if (q.route_revision && q.price_revision_id)
          routeQuote = {
            route_revision: q.route_revision,
            price_revision_id: q.price_revision_id,
          };
      }
    }
    if (stage === "video" && status !== "blocked") plannedVideos.add(node.id);
    return { model, status, issues, units, routeQuote };
  }
  return { executionOrder, quote };
}
