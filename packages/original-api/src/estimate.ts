import { resolvePublishedRoute } from "@fumiao/platform/model-access/publication.js";
import { StudioCatalog } from "@fumiao/platform/catalog.js";
import { creditUnits } from "@fumiao/platform/credit-amount.js";
import { prepareNativeMedia } from "./native-media.js";
import type { Platform } from "@fumiao/platform/platform.js";
import { one } from "@fumiao/platform/db.js";
import { requireValue, DomainError } from "@fumiao/platform/security.js";
import { hasStudioPackages } from "@fumiao/platform/studio-plugin-profile.js";
import {
  QueueForecasts,
  type ForecastCandidate,
} from "@fumiao/platform/queue-snapshot.js";
import {
  submissionDuration,
  unobservedDuration,
} from "@fumiao/platform/submission-forecast.js";
import {
  estimateInputSchema,
  OriginalSubmissionError,
  InputPreparationError,
  type EstimateDraft,
  type OriginalReference,
} from "@fumiao/plugin-sdk/index.js";
import { OriginalIdentity, type OriginalActor } from "./identity.js";
import { referenceMediaTiming, validateH3References } from "./h3-references.js";
import { OriginalLibrary } from "./library.js";
import { parseBody } from "./validation.js";
import { estimateFields } from "./estimate-draft.js";
import { jobQuoteFields } from "./drafts.js";
import { OriginalCredits } from "./credits.js";
import { needsH3VideoDerivative } from "@fumiao/platform/h3-reference-video.js";

// These are original protocol defaults, not provider dispatch branches.
const defaults = { video: "MiniMax H3", image: "gpt-image-2.6-sunburst" };
const candidateId = "00000000-0000-4000-8000-000000000001";
const virtualConnectionId = "00000000-0000-4000-8000-000000000002";
export class OriginalEstimates {
  constructor(readonly p: Platform) {}
  async quoteJob(user: OriginalActor, value: unknown, selected?: string) {
    const {
      kind,
      model,
      ratio,
      resolution,
      image_quality,
      quality,
      seconds,
      params,
      reference_count,
    } = parseBody(value, jobQuoteFields, true);
    return this.p.db.transaction(async (sql) => {
      await sql.query(
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      const workspace = await new OriginalIdentity(this.p).activeWorkspace(
        sql,
        user,
        selected,
      );
      const entry = await one(
        sql,
        `SELECT c.source_kind, f.forms->c.id->'parameterObject' AS parameter_object
         FROM studio_catalog c LEFT JOIN plugin_model_forms f
           ON (f.plugin_id,f.plugin_version)=(c.plugin_id,c.plugin_version)
         WHERE c.id=$1 AND c.descriptor->>'kind'=$2`,
        [model, kind],
      );
      requireValue(entry, 400, "未知生成模型或任务类型不匹配");
      let pricing: Record<string, unknown>;
      if (entry.source_kind === "builtin") {
        // Like prepareNativeMedia, let the route choose its default duration.
        pricing = Object.hasOwn(value as object, "seconds") ? { seconds } : {};
      } else if (entry.parameter_object) {
        pricing = params ?? {};
      } else {
        pricing =
          kind === "image"
            ? { ratio, resolution, image_quality }
            : { ratio, quality, seconds };
      }
      const quote = await new StudioCatalog(this.p.db).quoteReadOnly(
        sql,
        model,
        workspace.id,
        pricing,
        { kind, nativeParams: params, referenceCount: reference_count },
      );
      requireValue(
        quote.allowed && quote.priced,
        400,
        quote.reason ?? "该模型当前无法报价",
      );
      const maxCharge = quote.exactAmount ?? String(quote.amount);
      const result = {
        kind,
        model,
        credits: quote.amount,
        max_charge: maxCharge,
        price_revision: quote.revision,
        ...(quote.route_revision && {
          route_revision: quote.route_revision,
          price_revision_id: quote.price_revision_id,
        }),
      };
      if (user.tokenId && !user.tokenScopes?.includes("credits:read"))
        return result;
      const wallet = await new OriginalCredits(this.p).wallet(
        sql,
        Number(workspace.public_id),
      );
      return {
        ...result,
        available_credits: wallet.available,
        exact_available_credits: wallet.exact.available,
        sufficient:
          creditUnits(wallet.exact.available) >= creditUnits(maxCharge),
      };
    });
  }
  async read(user: OriginalActor, value: unknown, selected?: string) {
    const draft = parseBody(value, estimateFields) as EstimateDraft & {
      params?: Record<string, unknown>;
    };
    try {
      return await this.p.db.transaction(async (sql) => {
        await sql.query(
          "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
        );
        const route =
          draft.model && (await resolvePublishedRoute(sql, draft.model));
        if (route) {
          const workspace = await new OriginalIdentity(this.p).activeWorkspace(
            sql,
            user,
            selected,
          );
          const prepared = await prepareNativeMedia(
            this.p,
            sql,
            user,
            workspace.id,
            route,
            {
              kind: draft.kind,
              refs: draft.refs,
              params: draft.params,
              seconds: draft.seconds,
              provided: Object.keys(value as object),
            },
          );
          const policy = await one(
            sql,
            "SELECT price_revision FROM studio_policy",
          );
          return {
            duration: { ...unobservedDuration },
            queue: null,
            price_revision: Number(policy.price_revision),
            route_revision: route.routeRevisionId,
            price_revision_id: route.priceRevisionId,
            max_charge: prepared.amount,
          };
        }
        const hasPackages = await hasStudioPackages(sql);
        const pluginPaused = async (pluginId: string) =>
          hasPackages &&
          !(
            await one(sql, "SELECT studio_plugin_accepts($1) AS ok", [pluginId])
          ).ok;
        const paused = {
          duration: { ...unobservedDuration },
          queue: { source: "none", reason: "model_paused", ahead: 0 } as const,
        };
        const unobserved = draft.model
          ? await one(
              sql,
              `SELECT c.plugin_id FROM studio_catalog c
          JOIN plugin_versions v ON v.id=c.plugin_id AND v.version=c.plugin_version
          WHERE c.id=$1 AND c.descriptor->>'kind'=$2 AND (v.manifest->'originalSubmission'->>'version' IN ('2','3') OR (v.manifest->'originalSubmission'->>'version'='5' AND v.manifest->'originalEstimate' IS NULL))`,
              [draft.model, draft.kind],
            )
          : undefined;
        if (unobserved) {
          await new OriginalIdentity(this.p).activeWorkspace(
            sql,
            user,
            selected,
          );
          return (await pluginPaused(unobserved.plugin_id))
            ? paused
            : { duration: { ...unobservedDuration }, queue: null };
        }
        const fallback =
          draft.kind === "image" && !draft.h3 ? defaults.image : defaults.video;
        const requested =
          draft.h3 || draft.kind === "audio"
            ? fallback
            : draft.model || fallback;
        const catalog =
          (await one(
            sql,
            "SELECT c.*,v.manifest FROM studio_catalog c JOIN plugin_versions v ON v.id=c.plugin_id AND v.version=c.plugin_version WHERE c.id=$1 AND c.descriptor->>'kind'<>'chat'",
            [requested],
          )) ||
          (await one(
            sql,
            "SELECT c.*,v.manifest FROM studio_catalog c JOIN plugin_versions v ON v.id=c.plugin_id AND v.version=c.plugin_version WHERE c.id=$1",
            [fallback],
          ));
        if (catalog && (await pluginPaused(catalog.plugin_id))) {
          await new OriginalIdentity(this.p).activeWorkspace(
            sql,
            user,
            selected,
          );
          return paused;
        }
        requireValue(
          catalog?.manifest.originalEstimate,
          503,
          "原估时适配器尚未启用",
        );
        const plugin = await this.p.registry.resolve(
          sql,
          catalog.plugin_id,
          catalog.plugin_version,
        );
        requireValue(plugin.originalEstimate, 503, "原估时适配器尚未启用");
        let workspace: any;
        const authorize = async () => {
          workspace ??= await new OriginalIdentity(this.p).activeWorkspace(
            sql,
            user,
            selected,
          );
        };
        const authorized = new Map<string, OriginalReference>();
        const prepared = estimateInputSchema.parse(
          await plugin.originalEstimate.prepare(draft, {
            authorize,
            references: async (
              ids,
              roles = ["ref"],
              missing = { status: 404, message: "内容不存在或无权访问" },
            ) => {
              await authorize();
              requireValue(ids.length <= 12, 500, "插件估时引用无效");
              const h3RefMode = Boolean(
                draft.h3?.mode === "reference" && catalog.plugin_id === "gpu",
              );
              const acceptedRoles = h3RefMode
                ? [...new Set([...roles, "video", "audio"])]
                : roles;
              const refs: OriginalReference[] = [];
              for (const publicId of ids) {
                const row = await one(
                  sql,
                  `SELECT a.*, r.seconds, r.fps, r.has_audio, r.name,
                          drv.seconds AS drv_seconds, drv.fps AS drv_fps, drv.has_audio AS drv_has_audio
                   FROM assets a
                   LEFT JOIN asset_reference_media r ON r.asset_id = a.id
                   LEFT JOIN LATERAL (
                     SELECT r2.seconds, r2.fps, r2.has_audio
                     FROM assets d
                     JOIN asset_reference_media r2 ON r2.asset_id = d.id
                     WHERE d.workspace_id = $2
                       AND d.state = 'ready'
                       AND d.metadata->>'derived_from' = a.public_id
                       AND d.metadata->>'derivation' IN ('h3_ref_video', 'h3_ref_audio')
                     ORDER BY d.created_at DESC, d.id DESC
                     LIMIT 1
                   ) drv ON a.original_kind IN ('video', 'audio')
                   WHERE a.public_id = $1 AND a.state = 'ready'`,
                  [publicId, workspace.id],
                );
                requireValue(
                  row && acceptedRoles.includes(row.original_kind),
                  missing.status,
                  missing.message,
                );
                const globalPackRead =
                  row.original_kind === "ref" &&
                  Boolean(
                    await one(
                      sql,
                      `SELECT 1 FROM document_assets da
                       JOIN documents d ON d.id=da.document_id
                       JOIN asset_pack_meta m ON m.pack_id=d.id
                       WHERE da.asset_id=$1 AND d.kind='pack' AND NOT d.deleted AND m.scope='global'
                       LIMIT 1`,
                      [row.id],
                    ),
                  );
                if (!globalPackRead) {
                  await new OriginalLibrary(this.p).access(
                    sql,
                    user,
                    { kind: "asset", row },
                    workspace.id,
                  );
                }
                const { seconds, fps, hasAudio } = referenceMediaTiming(row);
                const normalizedRole =
                  row.original_kind === "video"
                    ? "ref_video"
                    : row.original_kind === "audio"
                      ? "ref_audio"
                      : row.original_kind;
                const ref: OriginalReference = {
                  id: row.id,
                  publicId,
                  role: normalizedRole,
                  mime:
                    normalizedRole === "ref_audio" ? "audio/wav" : row.mime,
                  size: Number(row.size),
                  width: Number(row.metadata.width || 0),
                  height: Number(row.metadata.height || 0),
                  ...(seconds === null
                    ? {}
                    : {
                        reference: {
                          seconds,
                          fps: fps ?? 0,
                          has_audio: hasAudio ?? false,
                          name: String(row.name ?? ""),
                        },
                      }),
                };
                authorized.set(ref.id, ref);
                refs.push(ref);
              }
              if (draft.h3 && catalog.plugin_id === "gpu") {
                const roleKind = {
                  ref: "image",
                  ref_video: "video",
                  ref_audio: "audio",
                } as const;
                validateH3References(
                  {
                    mode: draft.h3.mode,
                    targetSeconds: draft.seconds,
                    videoAudio: draft.h3.video_audio ?? [],
                  },
                  refs.map((ref) => ({
                    id: ref.publicId,
                    kind:
                      roleKind[ref.role as keyof typeof roleKind] ?? "image",
                    width: ref.width,
                    height: ref.height,
                    seconds: ref.reference?.seconds ?? null,
                    fps: ref.reference?.fps ?? null,
                    hasAudio: ref.reference?.has_audio ?? null,
                  })),
                );
                if (draft.h3.mode === "reference") {
                  return refs.map((ref) => {
                    if (
                      ref.role !== "ref_video" ||
                      !ref.reference ||
                      !needsH3VideoDerivative({
                        fps: ref.reference.fps,
                        width: ref.width,
                        height: ref.height,
                      })
                    ) {
                      return ref;
                    }
                    const scale = Math.min(
                      1,
                      1280 / Math.max(ref.width || 1, ref.height || 1),
                    );
                    const width = ref.width
                      ? Math.max(2, Math.floor((ref.width * scale) / 2) * 2)
                      : 0;
                    const height = ref.height
                      ? Math.max(2, Math.floor((ref.height * scale) / 2) * 2)
                      : 0;
                    return {
                      ...ref,
                      width,
                      height,
                      reference: { ...ref.reference, fps: 24 },
                    };
                  });
                }
              }
              return refs;
            },
          }),
        );
        await authorize();
        requireValue(
          prepared.references.every((id) => authorized.has(id)) &&
            plugin.manifest.models.some(
              (m) => m.id === prepared.model && m.kind === prepared.kind,
            ),
          500,
          "插件估时输入无效",
        );
        const connections = (
          await sql.query(
            `SELECT c.id,c.plugin_id,c.plugin_version,c.config,c.enabled,c.revision,c.concurrency,c.queue_health,c.queue_health_revision,COALESCE(p.enabled,true) AS allowed FROM connections c JOIN models m ON m.connection_id=c.id LEFT JOIN model_permissions p ON p.model_id=m.id AND p.workspace_id=$2 WHERE m.catalog_id=$1 ${hasPackages ? "AND studio_service_selected(m.catalog_id,c.id)" : ""} AND c.plugin_id=$3 AND c.plugin_version=$4 ORDER BY c.id`,
            [
              prepared.model,
              workspace.id,
              catalog.plugin_id,
              catalog.plugin_version,
            ],
          )
        ).rows;
        const enabled = connections.filter((c) => c.enabled);
        requireValue(
          enabled.length <= 1,
          503,
          "该模型配置了多个执行连接，请指定唯一原站连接",
        );
        const connection =
          enabled[0] ||
          (connections.length === 1
            ? connections[0]
            : {
                id: virtualConnectionId,
                plugin_id: catalog.plugin_id,
                plugin_version: catalog.plugin_version,
                enabled: true,
                revision: 0,
                queue_health: {},
                queue_health_revision: null,
                allowed: true,
              });
        const policy = await one(
          sql,
          "SELECT studio_model_allowed($1,$2) AS allowed",
          [prepared.model, workspace.id],
        );
        const candidate: ForecastCandidate = {
          connection: connection as ForecastCandidate["connection"],
          job: {
            id: candidateId,
            public_id: 2 ** 62,
            workspace_id: workspace.id,
            connection_id: connection.id,
            plugin_id: catalog.plugin_id,
            plugin_version: catalog.plugin_version,
            config_snapshot: connection.config,
            provider_model: prepared.model,
            kind: prepared.kind,
            state: "queued",
            remote_id: null,
            allowed: policy.allowed && connection.allowed,
            input: {
              prompt: "",
              params: prepared.params,
              references: prepared.references,
            },
          },
        };
        const snapshot = await new QueueForecasts(this.p).read(
          sql,
          workspace.id,
          { candidate },
        );
        const queue = snapshot.jobs[candidateId].eta;
        const duration = await submissionDuration(
          this.p,
          sql,
          candidate.job,
          queue,
          snapshot.candidateEligible,
        );
        return { duration, queue };
      });
    } catch (error) {
      if (error instanceof OriginalSubmissionError)
        throw new DomainError(error.status, error.message);
      if (error instanceof InputPreparationError)
        throw new DomainError(400, error.message);
      throw error;
    }
  }
}
