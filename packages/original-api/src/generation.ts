import { requirePackInputCapacity } from "@fumiao/platform/packs.js";
import { resolvePublishedRoute } from "@fumiao/platform/model-access/publication.js";
import { creditUnits, formatCredits } from "@fumiao/platform/credit-amount.js";
import { acceptNativeMedia, prepareNativeMedia } from "./native-media.js";
import { hasStudioPackages } from "@fumiao/platform/studio-plugin-profile.js";
import { pythonStrip } from "@fumiao/plugin-sdk/python-text.js";
import { randomUUID } from "node:crypto";
import { directorBasis } from "@fumiao/web-compat/director.js";
import type { Platform } from "@fumiao/platform/platform.js";
import { one, type Sql } from "@fumiao/platform/db.js";
import { requireValue, DomainError, hash } from "@fumiao/platform/security.js";
import { validator } from "@fumiao/plugin-sdk/json-schema.js";
import { canonical } from "@fumiao/platform/plugins.js";
import { PriceRevisionChangedError, StudioCatalog } from "@fumiao/platform/catalog.js";
import { capacity, JOB_RESERVE } from "@fumiao/platform/capacity.js";
import { executableJob } from "@fumiao/platform/retired-jobs.js";
import { expandOriginalPacks, originalTask } from "./generation-inputs.js";
import { acceptTask, type AcceptTaskMeta } from "@fumiao/platform/accept.js";
import { enforceAgentPolicyInTx } from "@fumiao/platform/agent-policy.js";
import {
  ensureH3ReferenceAudioAsset,
  ensureH3ReferenceVideoAsset,
  needsH3VideoDerivative,
  type H3DerivedMediaAsset,
} from "@fumiao/platform/h3-reference-video.js";
import { saveSubmissionForecast } from "@fumiao/platform/submission-forecast.js";
import { OriginalIdentity, type OriginalActor } from "./identity.js";
import { validateH3References } from "./h3-references.js";
import { OriginalLibrary } from "./library.js";
import { parseDraft } from "./drafts.js";
import {
  InputPreparationError,
  preparedInputSchema,
  OriginalSubmissionError,
  type OriginalDraft,
  type OriginalReference,
  type OriginalTask,
} from "@fumiao/plugin-sdk/index.js";

/** Snapshot resolved by the director before preparing the provider request. */
export type CheckedDirectorVisual = {
  expanded: Awaited<ReturnType<typeof expandOriginalPacks>>;
  source?: NonNullable<Awaited<ReturnType<typeof originalTask>>>;
};
export type DirectorGenerationQuote = {
  amount: number;
  exactAmount?: string;
  key: string | null;
  binding: string;
  routeRevision?: string;
  priceRevisionId?: string;
};

type SubmissionMeta = AcceptTaskMeta & { expectedRefs?: readonly string[] };

function verifyConfirmedRefs(meta: SubmissionMeta | undefined, refs: readonly string[]) {
  const expected = meta?.expectedRefs;
  if (expected === undefined) return;
  requireValue(
    !meta?.tailParentJobId && expected.length === refs.length && expected.every((ref, index) => ref === refs[index]),
    409,
    "参考素材已变更，请重新核对后生成",
  );
}

async function hasGlobalPackImageRead(sql: Sql, row: Record<string, any>) {
  if (row.original_kind !== "ref") return false;
  return Boolean(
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
}

export class OriginalGeneration {
  constructor(readonly p: Platform) {}
  async parse(kind: OriginalDraft["kind"], value: unknown) {
    return parseDraft(
      kind,
      value,
      await new StudioCatalog(this.p.db).catalog(),
    );
  }
  private async task(
    sql: Sql,
    user: OriginalActor,
    workspace: string,
    id?: number | null,
    continuation = false,
  ): Promise<OriginalTask | undefined> {
    if (!id) return undefined;
    const resource = await originalTask(sql, workspace, id, continuation);
    if (!resource) return;
    await new OriginalLibrary(this.p).access(
      sql,
      user,
      { kind: "job", row: resource.row },
      workspace,
    );
    return resource.task;
  }
  async prewarmH3DerivedVideos(
    user: OriginalActor,
    value: {
      uid?: string;
      kind: OriginalDraft["kind"];
      model: string;
      prompt?: string;
      seconds?: number;
      refs: string[];
      asset_packs?: OriginalDraft["asset_packs"];
      h3?: OriginalDraft["h3"];
    },
    selected?: string,
  ) {
    if (
      value.kind !== "video" ||
      value.h3?.mode !== "reference" ||
      !["", "MiniMax H3"].includes(value.model)
    )
      return;
    const modelId = value.model || "MiniMax H3";
    const workspace = await new OriginalIdentity(this.p).activeWorkspace(
      this.p.db,
      user,
      selected,
    );
    if (user.tokenId || user.agentAction) {
      try {
        await enforceAgentPolicyInTx(this.p.db, String(workspace.id), {
          approvedProposalId: user.agentAction?.approvedProposalId ?? null,
        });
      } catch {
        return;
      }
    }
    if (value.uid) {
      const existing = await one(
        this.p.db,
        `SELECT id FROM jobs
         WHERE deleted_at IS NULL
           AND (original_uid = $1 OR (owner_id = $2 AND catalog_id = $3 AND studio_client_uid = $4))
         LIMIT 1`,
        [`${user.public_id}-${value.uid}`, user.id, modelId, value.uid],
      );
      if (existing) return;
    }
    const catalog = (await new StudioCatalog(this.p.db).catalog(this.p.db))[modelId];
    if (!catalog) return;
    if (await hasStudioPackages(this.p.db)) {
      const pluginAccepts = await one(
        this.p.db,
        "SELECT studio_plugin_accepts($1) AS ok",
        [catalog.plugin_id],
      );
      if (!pluginAccepts?.ok) return;
    }
    const modelAllowed = await one(
      this.p.db,
      "SELECT studio_model_allowed($1,$2) AS allowed",
      [modelId, workspace.id],
    );
    if (!modelAllowed?.allowed) return;
    let effectiveRefs = value.refs;
    const packAuthorized = new Set<string>();
    if (value.asset_packs?.length) {
      try {
        const expanded = await expandOriginalPacks(
          this.p.db,
          workspace.id,
          {
            prompt: value.prompt ?? "",
            refs: [...value.refs],
            asset_packs: [...value.asset_packs],
          } as OriginalDraft,
          false,
        );
        effectiveRefs = expanded.refs;
        for (const s of expanded.snapshots) {
          for (const m of s.media) packAuthorized.add(m.toLowerCase());
        }
      } catch {
        return;
      }
    }
    const ids = [...new Set(effectiveRefs.map((id) => id.toLowerCase()))];
    if (!ids.length) return;
    const { rows } = await this.p.db.query(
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
       WHERE a.public_id = ANY($1::text[]) AND a.state = 'ready'`,
      [ids, workspace.id],
    );
    const byPub = new Map(rows.map((row) => [String(row.public_id), row]));
    for (const id of ids) {
      const row = byPub.get(id);
      if (row && !packAuthorized.has(id) && !(await hasGlobalPackImageRead(this.p.db, row))) {
        await new OriginalLibrary(this.p).access(
          this.p.db,
          user,
          { kind: "asset", row },
          workspace.id,
        );
      }
    }
    const roleKind = {
      ref: "image",
      ref_video: "video",
      ref_audio: "audio",
      video: "video",
      audio: "audio",
    } as const;
    const items = effectiveRefs.map((rawId) => {
      const id = rawId.toLowerCase();
      const row = byPub.get(id);
      requireValue(
        row && Object.hasOwn(roleKind, row.original_kind),
        400,
        "参考素材不存在或格式不受支持",
      );
      const rawDuration = Number(row.metadata?.duration);
      const seconds =
        row.seconds ??
        row.drv_seconds ??
        (Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : null);
      const fps =
        row.fps ??
        row.drv_fps ??
        (row.original_kind === "video" ? 24 : null);
      const hasAudio =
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
        kind: roleKind[row.original_kind as keyof typeof roleKind],
        width: Number(row.metadata?.width || 0),
        height: Number(row.metadata?.height || 0),
        seconds: seconds === null ? null : Number(seconds),
        fps: fps === null ? null : Number(fps),
        hasAudio: hasAudio === null ? null : Boolean(hasAudio),
      };
    });
    validateH3References(
      {
        mode: value.h3.mode,
        targetSeconds: Number(value.seconds ?? 5),
        videoAudio: value.h3.video_audio,
      },
      items,
    );
    for (const id of ids) {
      const row = byPub.get(id)!;
      if (
        row.original_kind === "video" ||
        (row.original_kind === "ref_video" &&
          needsH3VideoDerivative({
            fps: Number(row.fps),
            width: Number(row.metadata?.width || 0),
            height: Number(row.metadata?.height || 0),
          }))
      ) {
        await ensureH3ReferenceVideoAsset(
          this.p,
          user.id,
          workspace.id,
          {
            id: row.id,
            public_id: row.public_id,
            object_key: row.object_key,
            name: row.name ?? "",
          },
          AbortSignal.timeout(90_000),
        );
      } else if (row.original_kind === "audio") {
        await ensureH3ReferenceAudioAsset(
          this.p,
          user.id,
          workspace.id,
          {
            id: row.id,
            public_id: row.public_id,
            object_key: row.object_key,
            name: row.name ?? "",
          },
          AbortSignal.timeout(90_000),
        );
      }
    }
  }
  async submit(user: OriginalActor, value: OriginalDraft, selected?: string) {
    await this.prewarmH3DerivedVideos(user, value, selected);
    return this.p.db.transaction((sql) =>
      this.submitOn(sql, user, value, selected),
    );
  }
  async lockSubmission(sql: Sql, user: OriginalActor, workspaceId: string) {
    // Global policy -> owner identity -> workspace wallet.
    await sql.query("SELECT price_revision FROM studio_policy FOR SHARE");
    await sql.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      "original-submit:" + user.id,
    ]);
    await sql.query(
      "SELECT workspace_id FROM wallets WHERE workspace_id=$1 FOR UPDATE",
      [workspaceId],
    );
  }

  async quoteDirectorOn(sql: Sql, user: OriginalActor, value: OriginalDraft, selected: string, checked?: CheckedDirectorVisual) {
    const result = await this.evaluateSubmission(sql, user, value, selected, null, undefined, { mode: "quote", checked });
    if ("id" in result) throw new Error("Unexpected director quote result");
    return result;
  }

  /** Join the caller's transaction so a candidate batch and its links/holds are atomic.
   * The canvas wire contract also accepts price revisions outside the provider draft range. */
  async submitOn(
    sql: Sql,
    user: OriginalActor,
    value: OriginalDraft,
    selected?: string,
    priceRevision: number | bigint | null = value.price_revision,
    meta?: SubmissionMeta,
    director?: { checked?: CheckedDirectorVisual; quote: DirectorGenerationQuote },
  ) {
    const result = await this.evaluateSubmission(sql, user, value, selected, priceRevision, meta,
      director && { mode: "submit", ...director });
    if (!("id" in result)) throw new Error("Unexpected original submission result");
    return result;
  }

  private async evaluateSubmission(
    sql: Sql,
    user: OriginalActor,
    value: OriginalDraft,
    selected: string | undefined,
    priceRevision: number | bigint | null,
    meta: SubmissionMeta | undefined,
    director?: { mode: "quote" | "submit"; checked?: CheckedDirectorVisual; quote?: DirectorGenerationQuote },
  ): Promise<{ id: number } | DirectorGenerationQuote> {
    const quoting = director?.mode === "quote";
    const draft = structuredClone(value);
    try {
      const catalog = await one(
        sql,
        "SELECT c.*,v.manifest FROM studio_catalog c LEFT JOIN plugin_versions v ON v.id=c.plugin_id AND v.version=c.plugin_version WHERE c.id=$1",
        [draft.model],
      );
      requireValue(
        catalog && catalog.descriptor.kind === draft.kind,
        400,
        draft.kind === "audio" ? "未知语音模型" : "未知生成模型",
      );
      const workspace = await new OriginalIdentity(this.p).activeWorkspace(
        sql,
        user,
        selected,
      );
      const native = catalog.source_kind === "builtin";
      const plugin = native
        ? undefined
        : await this.p.registry.resolve(
            sql,
            catalog.plugin_id,
            catalog.plugin_version,
          );
      const adapter = plugin?.originalSubmission;
      requireValue(
        native || (catalog.manifest.originalSubmission && adapter),
        503,
        "原生成提交适配器尚未启用",
      );
      adapter?.validate(draft, "before-packs");
      const namespace = native ? "-builtin" : adapter!.namespace(draft);
      requireValue(
        /^(?:|-[a-z0-9-]{1,80})$/.test(namespace),
        500,
        "插件请求命名空间无效",
      );
      const uid = `${user.public_id}${namespace}-${draft.uid}`;
      // Global policy -> owner identity -> workspace wallet. Configuration and
      // queue admission remain stable through acceptance; no external calls.
      const policy = await one(
        sql,
        `SELECT price_revision FROM studio_policy${quoting ? "" : " FOR SHARE"}`,
      );
      if (!quoting) {
        await sql.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
          "original-submit:" + user.id,
        ]);
        await sql.query(
          "SELECT workspace_id FROM wallets WHERE workspace_id=$1 FOR UPDATE",
          [workspace.id],
        );
      }
      if (!draft.asset_packs.length) adapter?.validate(draft, "before-retry");
      const packages = !native && (await hasStudioPackages(sql));
      const previous =
        !quoting &&
        (await one(
          sql,
          native
            ? "SELECT j.public_id,j.workspace_id,j.deleted_at,j.request_hash,j.price_revision FROM model_access_job_uids i JOIN jobs j ON j.id=i.job_id WHERE i.uid=$1"
            : packages
              ? `SELECT * FROM jobs WHERE deleted_at IS NULL AND (original_uid=$1 OR (owner_id=$2 AND catalog_id=$3 AND studio_client_uid=$4 AND EXISTS(SELECT 1 FROM studio_shared_models WHERE model_id=$3))) LIMIT 1`
              : "SELECT * FROM jobs WHERE original_uid=$1 AND deleted_at IS NULL",
          packages ? [uid, user.id, draft.model, draft.uid] : [uid],
        ));
      // A legacy draft defaults to 5 seconds. A native draft without an explicit
      // duration selects the route default, which must remain distinct on replay.
      const useRouteDuration = native && draft.kind === "video" &&
        !Object.hasOwn(draft.params ?? {}, "seconds") && !draft.provided.includes("seconds");
      // Keep the generation fingerprint compatible with receipts issued before
      // explicit native quotes. A quote authorizes the order, not its content.
      const fingerprintDraft: Record<string, unknown> = {
        ...draft,
        ...(previous && native ? { price_revision: Number(previous.price_revision) } : {}),
        ...(useRouteDuration ? { seconds: undefined } : {}),
        ...(meta?.canvasImageSize ? { canvasImageSize: meta.canvasImageSize } : {}),
        provided: undefined,
      };
      delete fingerprintDraft.route_revision;
      delete fingerprintDraft.price_revision_id;
      delete fingerprintDraft.max_charge;
      const fingerprint = native ? hash(canonical(fingerprintDraft)) : "";
      if (previous) {
        requireValue(!director, 409, "生成任务已存在，请恢复原提交回执");
        await new OriginalLibrary(this.p).access(
          sql,
          user,
          { kind: "job", row: previous },
          workspace.id,
        );
        if (native) {
          requireValue(
            !previous.deleted_at,
            409,
            "已删除作品的请求编号不能再次生成",
          );
          requireValue(
            previous.request_hash === fingerprint,
            409,
            "请求编号已用于其他生成任务",
          );
        }
        return { id: Number(previous.public_id) };
      }
      let snapshots: Awaited<ReturnType<typeof expandOriginalPacks>>["snapshots"] = [];
      if (draft.asset_packs.length) {
        await new OriginalIdentity(this.p).requireWorkspace(sql, user, Number(workspace.public_id));
        const expanded = director?.checked?.expanded ?? await expandOriginalPacks(sql, workspace.id, draft, !quoting);
        snapshots = expanded.snapshots;
        draft.prompt = expanded.prompt;
        draft.refs = expanded.refs;
        draft.asset_packs = [];
        requirePackInputCapacity(draft.refs, draft.prompt);
        adapter?.validate(draft, "before-retry");
      }
      if (native) {
        verifyConfirmedRefs(meta, draft.refs);
        const route = await resolvePublishedRoute(sql, draft.model);
        requireValue(route, 409, "模型线路已更新");
        if (draft.parent)
          requireValue(
            await this.task(sql, user, workspace.id, draft.parent),
            404,
            "来源任务不可访问",
          );
        if (director) {
          requireValue(
            await one(
              sql,
              `SELECT id FROM connections WHERE id=$1 AND enabled AND NOT removed${quoting ? "" : " FOR SHARE"}`,
              [route.connectionId],
            ),
            409,
            "当前线路已停止接单",
          );
          const prepared = await prepareNativeMedia(
            this.p,
            sql,
            user,
            workspace.id,
            route,
            draft,
            !quoting,
            Boolean(meta?.tailParentJobId),
            new Set(snapshots.flatMap((s) => s.media)),
          );
          requireValue(pythonStrip(draft.prompt), 400, "请输入提示词");
          const binding = await directorBasis({
            native: true,
            model: route.modelId,
            route: route.routeRevisionId,
            price: route.priceRevisionId,
            connection: route.connectionRevisionId,
            references: prepared.references,
          });
          const actual: DirectorGenerationQuote = {
            amount: Number(prepared.amount),
            exactAmount: prepared.amount,
            key: route.priceRevisionId,
            binding,
            routeRevision: route.routeRevisionId,
            priceRevisionId: route.priceRevisionId,
          };
          if (quoting) return actual;
          requireValue(
            director.quote?.binding === binding &&
              director.quote.key === route.priceRevisionId &&
              creditUnits(director.quote.exactAmount ?? String(director.quote.amount)) ===
                creditUnits(prepared.amount),
            409,
            "模型连接、参考素材或积分报价已变更，请重新预检",
          );
          draft.route_revision = director.quote.routeRevision ?? route.routeRevisionId;
          draft.price_revision_id = director.quote.priceRevisionId ?? route.priceRevisionId;
          draft.max_charge = prepared.amount;
        }
        if (priceRevision == null || BigInt(priceRevision) !== BigInt(policy.price_revision))
          throw new PriceRevisionChangedError();
        return acceptNativeMedia(
          this.p,
          sql,
          user,
          workspace.id,
          route,
          draft,
          uid,
          fingerprint,
          Number(policy.price_revision),
          snapshots,
          meta,
        );
      }
      requireValue(plugin && adapter, 503, "原生成提交适配器尚未启用");
      // The policy check precedes reference validation and billing in the original.
      if (packages)
        requireValue(
          (
            await one(sql, "SELECT studio_plugin_accepts($1) AS ok", [
              catalog.plugin_id,
            ])
          ).ok,
          409,
          "插件已停用",
        );
      requireValue(
        (
          await one(sql, "SELECT studio_model_allowed($1,$2) AS allowed", [
            draft.model,
            workspace.id,
          ])
        ).allowed,
        403,
        "当前空间未开放该模型，请选择其他模型",
      );
      adapter.validate(draft, "prepare");
      const plan = adapter.plan(draft);
      requireValue(plan.namespace === namespace, 500, "插件请求命名空间不一致");
      const connections = (
        await sql.query(
          `SELECT m.*,c.plugin_id,c.plugin_version,c.config,c.enabled AS connection_enabled FROM models m JOIN connections c ON c.id=m.connection_id
          LEFT JOIN model_permissions p ON p.model_id=m.id AND p.workspace_id=$2
          WHERE m.catalog_id=$1 ${(await hasStudioPackages(sql)) ? "AND studio_service_selected(m.catalog_id,c.id)" : ""} AND c.plugin_id=$3 AND c.plugin_version=$4 AND COALESCE(p.enabled,true)=true ORDER BY c.id ${quoting ? "" : "FOR SHARE OF c"}`,
          [
            draft.model,
            workspace.id,
            catalog.plugin_id,
            catalog.plugin_version,
          ],
        )
      ).rows;
      const enabled = connections.filter((c) => c.connection_enabled);
      requireValue(
        enabled.length === 1,
        503,
        plan.requireConfigured ||
          (enabled.length
            ? "该模型配置了多个执行连接，请指定唯一原站连接"
            : "模型执行连接尚未启用"),
      );
      const model = enabled[0];
      if (catalog.manifest.originalSubmission.version >= 2)
        requireValue(
          validator.validate(
            plugin.manifest.configSchema,
            this.p.vault.open(model.config),
          ),
          503,
          "模型执行连接配置无效",
        );
      if (plan.requireConfigured) {
        const config = this.p.vault.open(model.config);
        requireValue(
          plugin.manifest.originalState
            ? plugin.originalState!.configured(config)
            : !!config.baseUrl && !!config.apiKey,
          503,
          plan.requireConfigured,
        );
        if (plugin.manifest.originalState?.requiresImageEnabled)
          requireValue(
            (
              await one(
                sql,
                "SELECT image_enabled FROM original_state_settings",
              )
            ).image_enabled,
            503,
            plan.requireConfigured,
          );
      }
      const references: OriginalReference[] = [];
      const h3RefMode = Boolean(
        catalog.plugin_id === "gpu" &&
          draft.kind === "video" &&
          draft.h3?.mode === "reference",
      );
      const allowedRoles = h3RefMode
        ? [...new Set([...plan.roles, "video", "audio"])]
        : plan.roles;
      const packAuthorizedMedia = new Set(snapshots.flatMap((s) => s.media));
      // Lock authorized assets deterministically, retain request order separately.
      const rows = new Map<string, any>();
      for (const id of [...new Set(plan.refs)].sort())
        rows.set(
          id,
          await one(
            sql,
            `SELECT a.*,r.seconds,r.fps,r.has_audio,r.name FROM assets a
           LEFT JOIN asset_reference_media r ON r.asset_id=a.id
           WHERE a.public_id=$1 AND a.state='ready' ${quoting ? "" : "FOR KEY SHARE OF a"}`,
            [id],
          ),
        );
      for (const id of plan.refs) {
        const row = rows.get(id);
        requireValue(
          row && allowedRoles.includes(row.original_kind),
          plan.missing.status,
          plan.missing.message,
        );
        if (!packAuthorizedMedia.has(id) && !(await hasGlobalPackImageRead(sql, row))) {
          await new OriginalLibrary(this.p).access(
            sql,
            user,
            { kind: "asset", row },
            workspace.id,
          );
        }
        const rawDuration = Number(row.metadata?.duration);
        const fallbackSeconds =
          row.seconds ??
          (Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : null);
        references.push({
          id: row.id,
          publicId: row.public_id,
          role: row.original_kind,
          mime: row.mime,
          size: Number(row.size),
          width: Number(row.metadata.width || 0),
          height: Number(row.metadata.height || 0),
          ...(fallbackSeconds === null
            ? {}
            : {
                reference: {
                  seconds: Number(fallbackSeconds),
                  fps:
                    row.fps === null
                      ? row.original_kind === "video"
                        ? 24
                        : 0
                      : Number(row.fps),
                  has_audio:
                    row.has_audio === null
                      ? row.original_kind === "video"
                        ? row.metadata?.audio !== undefined
                          ? Boolean(row.metadata.audio)
                          : true
                        : true
                      : Boolean(row.has_audio),
                  name: String(row.name ?? ""),
                },
              }),
        });
      }
      if (plan.referenceBytes)
        requireValue(
          references.reduce((n, r) => n + r.size, 0) <= plan.referenceBytes.max,
          400,
          plan.referenceBytes.message,
        );
      const sourceReferences = [...references];
      let adapterDraft = draft;
      const derivedToSource = new Map<string, string>();
      if (catalog.plugin_id === "gpu" && draft.kind === "video" && draft.h3) {
        const roleKind = {
          ref: "image",
          ref_video: "video",
          ref_audio: "audio",
          video: "video",
          audio: "audio",
        } as const;
        if (draft.h3.mode === "reference" && !quoting) {
          const sourceToDerived = new Map<string, H3DerivedMediaAsset>();
          for (let i = 0; i < references.length; i++) {
            const ref = references[i];
            const needsVideo =
              ref.role === "video" ||
              (ref.role === "ref_video" &&
                Boolean(
                  ref.reference &&
                    needsH3VideoDerivative({
                      fps: ref.reference.fps ?? 0,
                      width: ref.width,
                      height: ref.height,
                    }),
                ));
            const needsAudio = ref.role === "audio";
            if (!needsVideo && !needsAudio) continue;
            let derived = sourceToDerived.get(ref.publicId);
            if (!derived) {
              const rawRow = rows.get(ref.publicId)!;
              derived = needsVideo
                ? await ensureH3ReferenceVideoAsset(
                    this.p,
                    user.id,
                    workspace.id,
                    {
                      id: rawRow.id,
                      public_id: rawRow.public_id,
                      object_key: rawRow.object_key,
                      name: rawRow.name ?? "",
                    },
                    AbortSignal.timeout(90_000),
                    sql,
                  )
                : await ensureH3ReferenceAudioAsset(
                    this.p,
                    user.id,
                    workspace.id,
                    {
                      id: rawRow.id,
                      public_id: rawRow.public_id,
                      object_key: rawRow.object_key,
                      name: rawRow.name ?? "",
                    },
                    AbortSignal.timeout(90_000),
                    sql,
                  );
              const locked = await one(
                sql,
                "SELECT id FROM assets WHERE id=$1 AND workspace_id=$2 AND state='ready' FOR KEY SHARE",
                [derived.id, workspace.id],
              );
              requireValue(locked, 409, "参考素材状态已变更，请重试");
              sourceToDerived.set(ref.publicId, derived);
              derivedToSource.set(derived.public_id, ref.publicId);
            }
            references[i] = {
              id: derived.id,
              publicId: derived.public_id,
              role: derived.role,
              mime: derived.mime,
              size: derived.size,
              width: derived.width,
              height: derived.height,
              reference: {
                seconds: derived.seconds,
                fps: derived.fps ?? 0,
                has_audio: derived.has_audio,
                name: derived.name,
              },
            };
          }
          if (sourceToDerived.size) {
            const mapId = (id: string) =>
              sourceToDerived.get(id.toLowerCase())?.public_id ?? id;
            adapterDraft = {
              ...draft,
              refs: draft.refs.map(mapId),
              h3: {
                ...draft.h3,
                video_audio: draft.h3.video_audio.map(mapId),
              },
            };
          }
        } else if (draft.h3.mode === "reference" && quoting) {
          for (let i = 0; i < references.length; i++) {
            const ref = references[i];
            if (ref.role === "audio") {
              references[i] = { ...ref, role: "ref_audio", mime: "audio/wav" };
            } else if (
              ref.role === "video" ||
              (ref.role === "ref_video" &&
                ref.reference &&
                needsH3VideoDerivative({
                  fps: ref.reference.fps ?? 0,
                  width: ref.width,
                  height: ref.height,
                }))
            ) {
              const scale = Math.min(
                1,
                1280 / Math.max(ref.width || 1, ref.height || 1),
              );
              references[i] = {
                ...ref,
                role: "ref_video",
                width: ref.width
                  ? Math.max(2, Math.floor((ref.width * scale) / 2) * 2)
                  : 0,
                height: ref.height
                  ? Math.max(2, Math.floor((ref.height * scale) / 2) * 2)
                  : 0,
                reference: ref.reference
                  ? { ...ref.reference, fps: 24 }
                  : undefined,
              };
            }
          }
        }
        validateH3References(
          {
            mode: adapterDraft.h3!.mode,
            targetSeconds: adapterDraft.seconds,
            videoAudio: adapterDraft.h3!.video_audio,
          },
          references.map((ref) => ({
            id: ref.publicId,
            kind: roleKind[ref.role as keyof typeof roleKind] ?? "image",
            width: ref.width,
            height: ref.height,
            seconds: ref.reference?.seconds ?? null,
            fps: ref.reference?.fps ?? null,
            hasAudio: ref.reference?.has_audio ?? null,
          })),
        );
      }
      const admit = async () => {
        if (!plan.admission || quoting) return;
        await sql.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
          ["original-admission:" + catalog.plugin_id],
        );
        const counts = await one(
          sql,
          `SELECT count(*) AS total,count(*) FILTER (WHERE owner_id=$2) AS owned FROM jobs j
            WHERE provider_model=ANY($1::text[]) AND deleted_at IS NULL
            AND state IN ('queued','dispatching','running','finalizing','uncertain') AND ${executableJob}`,
          [plan.admission.models, user.id],
        );
        requireValue(
          (!plan.admission.global ||
            Number(counts.total) < plan.admission.global) &&
            (!plan.admission.owner ||
              Number(counts.owned) < plan.admission.owner),
          429,
          plan.admission.message,
        );
      };
      const source = director?.checked?.source;
      if (source) await new OriginalLibrary(this.p).access(sql, user, { kind: "job", row: source.row }, workspace.id);
      const prepared = await adapter.prepare(adapterDraft, {
        references,
        owner: {
          id: Number(user.public_id),
          site: process.env.PUBLIC_URL || "http://localhost:3000",
        },
        parent: await this.task(sql, user, workspace.id, draft.parent),
        source: director
          ? source?.task
          : await this.task(sql, user, workspace.id, plan.source, true),
        admit,
        capacity: async () => {
          if (!quoting) await capacity(sql, this.p.storage, JOB_RESERVE);
        },
      });
      const frozen = preparedInputSchema.safeParse({
        params: prepared.params,
        references: prepared.references,
      });
      const spec = plugin.manifest.models.find((m) => m.id === draft.model)!;
      requireValue(
        frozen.success &&
          prepared.references.every((id) =>
            references.some((a) => a.id === id),
          ) &&
          validator.validate(
            spec.preparedSchema || spec.inputSchema,
            prepared.params,
          ),
        500,
        "插件原提交冻结结果无效",
      );
      const publicRefs = prepared.references.map(id => references.find(ref => ref.id === id)!.publicId);
      verifyConfirmedRefs(
        meta,
        publicRefs.map((id) => derivedToSource.get(id) ?? id),
      );
      // Mandatory core checks also prevent an adapter from bypassing admission/capacity.
      await admit();
      if (!quoting) await capacity(sql, this.p.storage, JOB_RESERVE);
      const quote = await new StudioCatalog(this.p.db).quote(
        sql,
        { ...model, catalog_id: draft.model },
        workspace.id,
        prepared.params,
        priceRevision ?? undefined,
        !quoting,
      );
      requireValue(
        draft.max_charge === undefined || creditUnits(String(quote.amount)) <= creditUnits(draft.max_charge),
        409,
        "当前报价超过已确认的最高积分，请重新确认",
      );
      if (director) {
        // The adapter may generate a random seed. Bind the actual selected service
        // and authorized reference metadata and compare its resolved price tier.
        const binding = await directorBasis({
          model: model.id, plugin: model.plugin_id, version: model.plugin_version,
          config: typeof model.config === "string" ? hash(model.config) : model.config,
          references: sourceReferences,
        });
        const exactAmount = formatCredits(creditUnits(String(quote.amount)));
        const actual: DirectorGenerationQuote = { amount: quote.amount, exactAmount, key: quote.key, binding };
        if (quoting) return actual;
        requireValue(
          director.quote?.binding === binding &&
            director.quote.key === quote.key &&
            creditUnits(director.quote.exactAmount ?? String(director.quote.amount)) ===
              creditUnits(exactAmount),
          409,
          "模型连接、参考素材或积分报价已变更，请重新预检",
        );
      }
      const input = {
        modelId: model.id,
        key: randomUUID(),
        prompt: pythonStrip(draft.prompt),
        params: prepared.params,
        references: prepared.references,
        referencePacks: [],
      };
      const accepted = await acceptTask(
        this.p,
        sql,
        user,
        workspace.id,
        model,
        input,
        hash(canonical(draft)),
        quote,
        snapshots,
        {
          projectId: meta?.projectId ?? null,
          nodeId: meta?.nodeId ?? null,
          executionKey: meta?.executionKey ?? uid,
          canvasImageSize: meta?.canvasImageSize,
          confirmedQuote: meta?.confirmedQuote,
        },
      );
      const row = await one(
        sql,
        "UPDATE jobs SET original_uid=$2,original_parent=$3,original_view=$4 WHERE id=$1 RETURNING public_id",
        [
          accepted.id,
          uid,
          draft.parent,
          JSON.stringify({
            ...prepared.view,
            refs: publicRefs,
          }),
        ],
      );
      if (packages)
        await sql.query("UPDATE jobs SET studio_client_uid=$2 WHERE id=$1", [
          accepted.id,
          draft.uid,
        ]);
      await saveSubmissionForecast(this.p, sql, accepted.id);
      return { id: Number(row.public_id) };
    } catch (error) {
      if (error instanceof PriceRevisionChangedError && meta?.confirmedQuote !== undefined)
        throw new DomainError(error.status, error.message, "batch_receipt_incomplete");
      if (error instanceof OriginalSubmissionError)
        throw new DomainError(error.status, error.message);
      if (error instanceof InputPreparationError)
        throw new DomainError(400, error.message);
      throw error;
    }
  }
}
