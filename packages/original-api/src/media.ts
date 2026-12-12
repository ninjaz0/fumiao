import { canvasNodeMedia } from "./job-output.js";
import { stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { renderCanvasMedia } from "@fumiao/platform/canvas-media-edit.js";
import {
  parseCanvasImageEdit,
  renderCanvasImage,
} from "@fumiao/platform/canvas-image-edit.js";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { Request, Response } from "express";
import type { Platform, Actor } from "@fumiao/platform/platform.js";
import { one, type Sql } from "@fumiao/platform/db.js";
import { DomainError, requireValue } from "@fumiao/platform/security.js";
import { originalUI } from "@fumiao/web-compat/ui.js";
import { OriginalIdentity, avatars } from "./identity.js";
import { modifiedSeconds } from "@fumiao/platform/storage.js";
import {
  collectDerivativeObjectKeys,
  ensureDerivativeQueued,
  getReadyDerivative,
  type DerivativeVariant,
} from "@fumiao/platform/derivatives.js";
import {
  mediaDownloadFilename,
  normalizeMediaMime,
} from "@fumiao/plugin-sdk/media-filename.js";
import { canvasDialogueTakes, canvasDocumentJson } from "./canvas-values.js";
import { parseCanvasDocument, type CanvasNode } from "./canvas-draft.js";
import { sendFile } from "./files.js";
const editMedia = {
  clip: {
    accepts: /^(audio|video)\//,
    message: "请选择音频或视频素材",
  },
  image: {
    accepts: /^image\//,
    message: "请选择图片素材",
  },
};

function safeDownloadFilename(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.replace(/[\r\n\0"/\\]/g, "").trim();
  return cleaned && cleaned.length <= 120 ? cleaned : undefined;
}
export class OriginalMedia {
  private identity: OriginalIdentity;
  constructor(readonly p: Platform) {
    this.identity = new OriginalIdentity(p);
  }
  async resource(sql: Sql, user: Actor, key: string, workspace?: string) {
    const effectiveWorkspace = user.tokenWorkspaceId || workspace || null;
    if (
      user.tokenWorkspaceId &&
      workspace &&
      workspace !== user.tokenWorkspaceId
    ) {
      throw new DomainError(403, "API Token 无权跨工作区访问该媒体资产");
    }
    const asset = await one(
      sql,
      `SELECT a.*, r.name FROM assets a JOIN workspaces w ON w.id=a.workspace_id
    LEFT JOIN asset_reference_media r ON r.asset_id=a.id
    WHERE a.public_id=$1 AND a.state='ready' AND ($4::uuid IS NULL OR w.id=$4)
    AND ((w.kind='personal' AND w.owner_id=$2) OR (w.kind='team' AND ($3='admin' OR EXISTS(SELECT 1 FROM members m WHERE m.workspace_id=w.id AND m.user_id=$2))))`,
      [key, user.id, user.role, effectiveWorkspace],
    );
    if (asset) return asset;
    if (user.tokenWorkspaceId) {
      // Check if asset exists in another workspace to return clear 403 rather than leaking or silently allowing
      const cross = await one(
        sql,
        "SELECT workspace_id FROM assets WHERE public_id=$1 AND state='ready'",
        [key],
      );
      if (cross && cross.workspace_id !== user.tokenWorkspaceId) {
        // Still permit read-only access to explicitly published global AssetPack media
        const globalAsset = await one(
          sql,
          `SELECT a.*, r.name FROM assets a
           LEFT JOIN asset_reference_media r ON r.asset_id=a.id
           WHERE a.public_id=$1 AND a.state='ready'
           AND EXISTS (
             SELECT 1 FROM document_assets da
             JOIN documents d ON d.id=da.document_id
             JOIN asset_pack_meta m ON m.pack_id=d.id
             WHERE da.asset_id=a.id AND d.kind='pack' AND NOT d.deleted AND m.scope='global'
           )`,
          [key],
        );
        if (globalAsset) return globalAsset;
        throw new DomainError(403, "API Token 无权跨工作区访问该媒体资产");
      }
    }
    // F022: Read-only access to assets explicitly attached to an active global AssetPack.
    // Never loosens isolation for ordinary private or workspace-scoped media.
    if (!workspace) {
      const globalAsset = await one(
        sql,
        `SELECT a.*, r.name FROM assets a
         LEFT JOIN asset_reference_media r ON r.asset_id=a.id
         WHERE a.public_id=$1 AND a.state='ready'
         AND EXISTS (
           SELECT 1 FROM document_assets da
           JOIN documents d ON d.id=da.document_id
           JOIN asset_pack_meta m ON m.pack_id=d.id
           WHERE da.asset_id=a.id AND d.kind='pack' AND NOT d.deleted AND m.scope='global'
         )`,
        [key],
      );
      if (globalAsset) return globalAsset;
    }
    requireValue(false, 404, "内容不存在或无权访问");
    return asset;
  }
  editClip(
    user: Actor, key: string, selected: string | undefined,
    body: unknown, req: Request, res: Response,
  ) {
    return this.edit("clip", user, key, selected, body, req, res);
  }
  editImage(
    user: Actor, key: string, selected: string | undefined,
    body: unknown, req: Request, res: Response,
  ) {
    return this.edit("image", user, key, selected, body, req, res);
  }
  private async edit(
    kind: keyof typeof editMedia, user: Actor, key: string,
    selected: string | undefined, body: unknown, req: Request, res: Response,
  ) {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)]);
    const cancel = () => { if (!res.writableEnded) controller.abort(); };
    req.once("aborted", cancel);
    res.once("close", cancel);
    try {
      if (req.aborted || res.destroyed) controller.abort();
      signal.throwIfAborted();
      const workspace = await this.identity.activeWorkspace(this.p.db, user, selected);
      signal.throwIfAborted();
      const asset = await this.resource(this.p.db, user, key, workspace.id);
      signal.throwIfAborted();
      if (kind === "image")
        requireValue(asset.workspace_id === workspace.id, 404, "内容不存在或无权访问");
      const { accepts, message } = editMedia[kind];
      requireValue(accepts.test(asset.mime), 400, message);
      const imageEdit = kind === "image" ? parseCanvasImageEdit(body) : undefined;
      const referenceKey = imageEdit?.grade?.reference?.asset;
      const reference = referenceKey
        ? await this.resource(this.p.db, user, referenceKey, workspace.id)
        : undefined;
      if (reference) {
        requireValue(
          reference.workspace_id === workspace.id,
          404,
          "参考图不存在或无权访问",
        );
        requireValue(accepts.test(reference.mime), 400, "请选择图片作为调色参考");
      }
      const deliver = async (path: string, mime: string, size: number) => {
        signal.throwIfAborted();
        await this.identity.activeWorkspace(
          this.p.db,
          user,
          String(workspace.public_id),
        );
        signal.throwIfAborted();
        const current = await this.resource(this.p.db, user, key, workspace.id);
        if (imageEdit)
          requireValue(
            current.workspace_id === workspace.id &&
              current.id === asset.id && current.object_key === asset.object_key,
            404,
            "内容不存在或无权访问",
          );
        if (referenceKey && reference) {
          const verified = await this.resource(
            this.p.db,
            user,
            referenceKey,
            workspace.id,
          );
          requireValue(
            verified.workspace_id === workspace.id &&
              verified.id === reference.id && verified.object_key === reference.object_key,
            404,
            "参考图不存在或无权访问",
          );
        }
        signal.throwIfAborted();
        res.status(200).set({
          "Content-Type": mime,
          "Content-Length": String(size),
          "Cache-Control": "private, no-store",
        });
        await pipeline(createReadStream(path), res, { signal });
      };
      const source = { object_key: asset.object_key, size: Number(asset.size) };
      if (imageEdit) {
        await renderCanvasImage(this.p.storage, source, imageEdit, signal, deliver, {
          presetChart: imageEdit.grade?.preset
            ? join(originalUI().root, "apps/web/public/canvas-grade/presets-v1.png")
            : undefined,
          reference: reference
            ? { object_key: reference.object_key, size: Number(reference.size) }
            : undefined,
        });
      } else await renderCanvasMedia(this.p.storage, source, body, signal, deliver);
    } finally {
      req.off("aborted", cancel);
      res.off("close", cancel);
    }
  }
  async serve(
    user: Actor,
    key: string,
    download: boolean,
    req: Request,
    res: Response,
    variant?: DerivativeVariant,
    selected?: string,
  ) {
    const workspace = selected
      ? await this.identity.activeWorkspace(this.p.db, user, selected)
      : undefined;
    const asset = await this.resource(this.p.db, user, key, workspace?.id);
    let objectKey: string = asset.object_key;
    let mime: string = asset.mime;
    let usingDerivative = false;
    let derivSize: number | undefined;
    if (variant && !download) {
      const deriv = await getReadyDerivative(this.p.db, asset.id, variant);
      if (deriv) {
        objectKey = deriv.object_key;
        mime = deriv.mime;
        derivSize = Number(deriv.size);
        usingDerivative = true;
      } else if (variant === "poster") {
        // Some older imports and reference uploads have no derivative record yet.
        if (req.method === "GET" && normalizeMediaMime(mime).startsWith("video/"))
          await ensureDerivativeQueued(this.p.db, asset.id, mime);
        res.set("Cache-Control", "private, no-store").status(404).end();
        return;
      } else if (
        variant === "thumb" &&
        req.method === "GET" &&
        normalizeMediaMime(mime).startsWith("image/")
      ) {
        await ensureDerivativeQueued(this.p.db, asset.id, mime);
      }
    }
    const explicitMetadataName = !usingDerivative
      ? safeDownloadFilename(asset.metadata?.filename)
      : undefined;
    const filename =
      explicitMetadataName ??
      mediaDownloadFilename(
        key,
        mime,
        usingDerivative ? undefined : asset.name,
      );
    // Presentational elements opt in. Editor fetches keep same-origin ranges and validators.
    const destination = req.get("Sec-Fetch-Dest") ?? "";
    const family = normalizeMediaMime(mime).split("/", 1)[0];
    const display = ["image", "audio", "video"].includes(destination);
    const direct =
      display && destination === family && req.query.delivery === "direct";
    const browserRead = display || destination === "empty";
    const accelerated =
      this.p.storage.acceleratedPlayback &&
      destination === "video" &&
      family === "video" &&
      req.query.playback === "accelerated";
    res.vary("Cookie");
    if (this.p.storage.downloadUrl) res.vary("Sec-Fetch-Dest");
    if (
      this.p.storage.downloadUrl &&
      req.method === "GET" &&
      (download || !browserRead || accelerated || direct)
    ) {
      res.set("Cache-Control", "private, no-store");
      res.status(307).setHeader(
        "Location",
        await this.p.storage.downloadUrl(objectKey, {
          mime,
          filename,
          ...(download ? {} : { disposition: "inline" }),
        }),
      );
      res.setHeader("Content-Length", "0");
      res.end();
      return;
    }
    const knownSize = usingDerivative ? (derivSize ?? 0) : Number(asset.size);
    const size =
      knownSize > 0 ? knownSize : (await this.p.storage.stat(objectKey)).size;
    await sendFile(
      req,
      res,
      {
        revalidate: !download,
        size,
        mime,
        modified: asset.object_modified,
        open: (start, end) =>
          this.p.storage.stream(objectKey, start, end),
      },
      filename,
      download ? "attachment" : "inline",
    );
  }
  async builtin(filename: string, req: Request, res: Response) {
    requireValue(
      avatars.some((a) => a + ".svg" === filename),
      404,
      "头像不存在",
    );
    const ui = originalUI(),
      data = await ui.file("avatars/" + filename);
    const path = join(ui.root, "baseline/production/static/avatars", filename);
    const info = await stat(path, { bigint: true });
    return sendFile(req, res, {
      size: data.length,
      mime: "image/svg+xml",
      modified: modifiedSeconds(info.mtimeNs),
      open: async (start = 0, end = data.length - 1) =>
        Readable.from([data.subarray(start, end + 1)]),
    });
  }
  async avatar(filename: string, req: Request, res: Response) {
    requireValue(/^[0-9a-f]{32}\.webp$/.test(filename), 404, "头像不存在");
    const key = filename.slice(0, -5);
    requireValue(
      await one(
        this.p.db,
        "SELECT id FROM users WHERE avatar=$1 AND deleted_at IS NULL LIMIT 1",
        ["upload:" + key],
      ),
      404,
      "头像不存在",
    );
    const file = await one(
      this.p.db,
      "SELECT * FROM avatar_objects WHERE public_id=$1",
      [key],
    );
    requireValue(file, 503, "头像文件尚未完成迁移");
    const knownAvatarSize = Number(file.size);
    const avatarSize =
      knownAvatarSize > 0
        ? knownAvatarSize
        : (await this.p.storage.stat(file.object_key)).size;
    return sendFile(req, res, {
      size: avatarSize,
      mime: "image/webp",
      modified: file.modified,
      open: (start, end) => this.p.storage.stream(file.object_key, start, end),
    });
  }
  async protect(sql: Sql, id: string) {
    requireValue(
      !(await one(
        sql,
        `SELECT 1 FROM storyboard_export_refs r JOIN storyboard_exports e ON e.id=r.export_id WHERE r.asset_id=$1 AND e.state IN ('queued','running') LIMIT 1`,
        [id],
      )),
      409,
      "素材正在合成中，请稍后重试",
    );
    // Live document references share the same authority used by canvas and asset packs.
    const kinds = (
      await sql.query(
        "SELECT DISTINCT d.kind FROM document_assets r JOIN documents d ON d.id=r.document_id WHERE r.asset_id=$1 AND d.deleted=false",
        [id],
      )
    ).rows.map((r) => r.kind);
    requireValue(
      !kinds.includes("pack"),
      409,
      "历史素材包仍在引用这份素材，无法删除原文件",
    );
    requireValue(
      !kinds.includes("canvas") &&
        !(await one(
          sql,
          `SELECT 1 FROM canvas_job_links l
        JOIN canvas_nodes n ON n.project_id=l.project_id AND (n.node=l.node OR 'voice:'||n.node=l.node)
        JOIN documents d ON d.id=l.project_id AND NOT d.deleted
        JOIN jobs j ON j.id=l.job_id AND j.deleted_at IS NULL
        JOIN job_assets r ON r.job_id=j.id AND r.role='output' WHERE r.asset_id=$1 LIMIT 1`,
          [id],
        )),
      409,
      "素材正在画布中使用，请先从相关画布移除",
    );
    const fallbacks = await sql.query<{
      project_id: string;
      node: string;
      public_id: string;
      document: Buffer;
    }>(
      `SELECT DISTINCT n.project_id, n.node, a.public_id, c.document
       FROM assets a
       JOIN canvas_job_links l ON l.fallback_media_id = a.public_id
       JOIN canvas_nodes n ON n.project_id = l.project_id AND n.node = l.node
       JOIN documents d ON d.id = l.project_id AND NOT d.deleted
       JOIN canvas_documents c ON c.project_id = d.id
       JOIN jobs j ON j.id = l.job_id AND j.deleted_at IS NULL
       WHERE a.id = $1`,
      [id],
    );
    if (fallbacks.rows.length) {
      for (const fb of fallbacks.rows) {
        const doc = parseCanvasDocument(canvasDocumentJson(fb.document));
        const canvasNode = doc.nodes.find((item) => item.id === fb.node);
        if (canvasNode) {
          const displayed = await canvasNodeMedia(sql, fb.project_id, canvasNode);
          requireValue(
            displayed !== fb.public_id,
            409,
            "素材正在画布中使用，请先从相关画布移除",
          );
        }
      }
    }
    await this.protectDialogueTakes(sql, { assetId: id });
    requireValue(!kinds.length, 409, "素材仍被文档引用");
  }
  async protectDialogueTakes(sql: Sql, target: { assetId: string } | { jobIds: string[] }) {
    const byAsset = "assetId" in target;
    if (!byAsset && !target.jobIds.length) return;
    // A pending take can complete after the last save, or fail without an asset.
    // Its exact saved canvas line is authoritative in both cases.
    const dialogue = await sql.query<{ document: Buffer; node: string; job: string }>(
      `SELECT c.document,l.node,j.public_id AS job FROM jobs j
       JOIN canvas_job_links l ON l.job_id=j.id AND l.node LIKE 'dialogue:%'
       JOIN documents d ON d.id=l.project_id AND d.workspace_id=j.workspace_id AND NOT d.deleted
       JOIN canvas_documents c ON c.project_id=d.id
       WHERE j.kind='audio' AND j.deleted_at IS NULL AND ${
         byAsset
           ? "EXISTS (SELECT 1 FROM job_assets r WHERE r.job_id=j.id AND r.asset_id=$1 AND r.role='output')"
           : "j.id=ANY($1::uuid[])"
       }`,
      [byAsset ? target.assetId : target.jobIds],
    );
    for (const link of dialogue.rows) {
      const nodes: CanvasNode[] = canvasDocumentJson(link.document).nodes ?? [];
      requireValue(!nodes.some((node) => canvasDialogueTakes(node)
        .some((take) => take.node === link.node && take.id === Number(link.job))),
        409, byAsset ? "素材正在画布中使用，请先从相关画布移除" : "对白任务正在画布中使用，请先从相关画布移除");
    }
  }
  async remove(user: Actor, key: string, selected?: string) {
    const object = await this.p.db.transaction(async (sql) => {
      const candidate = await one(
        sql,
        "SELECT * FROM assets WHERE public_id=$1 AND original_kind IN ('ref','ref_video','ref_audio') FOR UPDATE",
        [key],
      );
      requireValue(candidate, 404, "素材不存在");
      const workspace = await this.identity.activeWorkspace(
        sql,
        user,
        selected,
      );
      const asset = await this.resource(sql, user, key, workspace.id);
      requireValue(
        asset.owner_id === user.id || user.role === "admin",
        403,
        "只能删除自己的素材",
      );
      await this.protect(sql, asset.id);
      const inputLabel =
        asset.original_kind === "ref_video"
          ? "这段视频"
          : asset.original_kind === "ref_audio"
            ? "这段音频"
            : "这张图";
      requireValue(
        !(await one(
          sql,
          "SELECT job_id FROM job_assets WHERE asset_id=$1 AND role='input' LIMIT 1",
          [asset.id],
        )),
        409,
        `仍有作品或任务引用${inputLabel}，请先删除相关版本`,
      );
      requireValue(
        !(await one(
          sql,
          "SELECT job_id FROM job_assets WHERE asset_id=$1 AND role='output' LIMIT 1",
          [asset.id],
        )),
        409,
        "请从生成记录中删除这张图片",
      );
      const derivObjects = await collectDerivativeObjectKeys(sql, [asset.id]);
      await sql.query("DELETE FROM document_assets WHERE asset_id=$1", [
        asset.id,
      ]);
      await sql.query("DELETE FROM favorites WHERE asset_id=$1", [asset.id]);
      await sql.query("DELETE FROM assets WHERE id=$1", [asset.id]);
      return [asset.object_key as string, ...derivObjects];
    });
    for (const key of object) await this.p.storage.remove(key).catch(() => {});
    return { ok: true };
  }
}
