import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Platform } from "@fumiao/platform/platform.js";
import { one } from "@fumiao/platform/db.js";
import { DomainError, requireValue } from "@fumiao/platform/security.js";
import { pythonStrip } from "@fumiao/plugin-sdk/python-values.js";
import { OriginalIdentity, type OriginalActor } from "./identity.js";
import { oliverBuildConfig } from "./oliverbuild-oidc.js";
import { parseBody } from "./validation.js";
import {
  tokenCreateFields,
  WORKSPACE_TOKEN_SCOPES,
  type WorkspaceTokenScope,
} from "./wave4-fields.js";

export { WORKSPACE_TOKEN_SCOPES, tokenCreateFields, type WorkspaceTokenScope };

export type TokenAuthContext = {
  oliverBuild?: boolean;
  tokenId: string;
  workspaceId: string;
  workspacePublicId: number;
  scopes: WorkspaceTokenScope[];
  actor: OriginalActor;
};

function hashToken(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

// Per-token in-memory sliding 60-second window for RPM enforcement.
const rateBuckets = new Map<string, number[]>();
let nextSweep = 0;

export function checkTokenRateLimit(tokenId: string, limitRpm: number): void {
  const now = Date.now();
  const cutoff = now - 60_000;
  // App grants rotate often. Do not retain a bucket for each past connection.
  if (now >= nextSweep) {
    for (const [id, entries] of rateBuckets)
      if ((entries.at(-1) ?? 0) <= cutoff) rateBuckets.delete(id);
    nextSweep = now + 60_000;
  }
  const list = (rateBuckets.get(tokenId) ?? []).filter((ts) => ts > cutoff);
  if (list.length >= limitRpm) {
    rateBuckets.set(tokenId, list);
    throw new DomainError(429, "API Token 请求频率超出每分钟限额");
  }
  list.push(now);
  rateBuckets.set(tokenId, list);
}

export function requireTokenScope(
  auth: TokenAuthContext | undefined,
  scope: WorkspaceTokenScope,
): void {
  if (!auth) return;
  requireValue(
    auth.scopes.includes(scope),
    403,
    `当前 API Token 缺少所需权限：${scope}`,
  );
}

export type TokenRouteRule = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Canonical Express/NestJS route template (e.g. `/api/canvases/:key`). */
  template: string;
  /** Compiled matcher derived from `template`. */
  path: RegExp;
  scope: WorkspaceTokenScope;
  /** OpenAPI summary & tag for 1-to-1 spec generation. */
  tag: string;
  summary: string;
  /** True when the operation submits paid AI generation work (governed by F031 Agent policy). */
  paidAgentAction?: boolean;
};

export function routeTemplateToRegex(template: string): RegExp {
  const escaped = template
    .split("/")
    .map((seg) =>
      seg.startsWith(":")
        ? "[^/]+"
        : seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("/");
  return new RegExp(`^${escaped}$`);
}

function tokenRule(
  method: TokenRouteRule["method"],
  template: string,
  scope: WorkspaceTokenScope,
  tag: string,
  summary: string,
  paidAgentAction = false,
): TokenRouteRule {
  return {
    method,
    template,
    path: routeTemplateToRegex(template),
    scope,
    tag,
    summary,
    ...(paidAgentAction ? { paidAgentAction: true } : {}),
  };
}

/**
 * F035: Explicit REST API allowlist for workspace-scoped Bearer Tokens (`fmk_...`).
 * Derived from canonical NestJS route templates and verified by automated contract tests
 * against the live NestJS controllers so routes/methods never drift.
 *
 * Any route NOT listed here (including all `/api/admin/*`, `/api/users*`, `/api/workspaces*`,
 * `/api/tokens*`, `/api/workspace/agent-policy`, `/api/budgets*`, `/api/redeem`,
 * `/api/subscriptions/*`, `/api/me*`, `/api/settings/*`, and proposal `apply`/`reject`)
 * is strictly browser-session-only and rejected with 403 for Bearer tokens — even when
 * the token was issued by an administrator.
 */
export const TOKEN_REST_ALLOWLIST: readonly TokenRouteRule[] = [
  // Workspace state & quoting (read-only; state response is scope-projected for tokens)
  tokenRule("GET", "/api/state", "canvas:read", "Workspace", "读取当前工作区受 scope 裁剪的状态快照"),
  tokenRule("POST", "/api/estimate", "canvas:read", "Billing", "估算单任务耗时与积分"),
  tokenRule("POST", "/api/quotes/batch", "canvas:read", "Billing", "只读批量积分预估（单事务无锁）"),
  // Canvases & storyboard exports
  tokenRule("GET", "/api/canvases", "canvas:read", "Canvas", "列出当前工作区画布项目"),
  tokenRule("POST", "/api/canvases", "canvas:write", "Canvas", "创建画布项目"),
  tokenRule("GET", "/api/canvases/:key", "canvas:read", "Canvas", "读取画布完整文档、节点图与版本号"),
  tokenRule("PUT", "/api/canvases/:key/document", "canvas:write", "Canvas", "按乐观锁版本号保存画布文档"),
  tokenRule("POST", "/api/canvases/:key/duplicate", "canvas:write", "Canvas", "复制画布项目"),
  tokenRule("DELETE", "/api/canvases/:key", "canvas:write", "Canvas", "删除画布项目"),
  tokenRule("GET", "/api/canvases/:key/runs", "canvas:read", "Canvas", "查询画布关联任务列表"),
  tokenRule("GET", "/api/canvases/:key/exports", "canvas:read", "Canvas", "查询画布成片/工程包导出记录"),
  tokenRule("POST", "/api/canvases/:key/exports", "canvas:write", "Canvas", "提交画布成片或剪映/FCPXML/EDL 导出"),
  tokenRule("POST", "/api/canvases/:key/shots/download", "canvas:read", "Canvas", "打包下载画布分镜成片"),
  tokenRule("GET", "/api/storyboard-exports/:key/subtitles", "canvas:read", "Canvas", "导出画布分镜字幕 (SRT/VTT)"),
  tokenRule("POST", "/api/canvases/:key/batch-precheck", "canvas:read", "Canvas", "工作流组或选中节点的只读 Precheck 预检与积分确认"),
  // Canvas proposals (token may read & propose, NEVER self-apply/approve!)
  tokenRule("GET", "/api/canvases/:key/proposals", "canvas:read", "Agent", "读取历史画布提案"),
  // Paid generation actions (require job:submit AND pass in-tx F031 Agent policy)
  tokenRule("POST", "/api/canvases/:key/batch-runs", "job:submit", "Canvas", "按环节提交工作流组局部重跑（受 F031 策略管控）", true),
  tokenRule("POST", "/api/canvases/:key/bgm", "job:submit", "Canvas", "提交画布项目级 AI 配乐生成任务（受 F031 策略与 F015 预算管控）", true),
  tokenRule("POST", "/api/canvases/:key/nodes/:node/runs", "job:submit", "Canvas", "提交画布单节点生成任务（受 F031 策略与 F015 预算管控）", true),
  tokenRule("POST", "/api/canvases/:key/nodes/:node/candidates", "job:submit", "Canvas", "提交画布节点多候选生成任务（受 F031 策略管控）", true),
  tokenRule("POST", "/api/canvases/:key/nodes/:node/narration", "job:submit", "Canvas", "提交画布节点旁白配音任务（受 F031 策略管控）", true),
  tokenRule("POST", "/api/canvases/:key/nodes/:node/dialogue", "job:submit", "Canvas", "提交画布节点多角色对白任务（受 F031 策略管控）", true),
  tokenRule("POST", "/api/canvases/:key/nodes/:node/execute", "job:submit", "Canvas", "执行画布扩展插件节点（受 F031 策略管控）", true),
  tokenRule("POST", "/api/canvases/:key/nodes/:node/tail-frame", "canvas:write", "Canvas", "抽取分镜尾帧作为衔接素材"),
  tokenRule("POST", "/api/canvases/:key/nodes/:node/grid-crop", "asset:write", "Canvas", "裁切宫格图单格并入库"),
  // Direct generation & job lifecycle (matching real Nest routes)
  tokenRule("POST", "/api/canvases/:key/nodes/:node/grid-split", "asset:write", "Canvas", "拆分宫格并保存独立图片"),
  tokenRule("POST", "/api/jobs", "job:submit", "Jobs", "提交视频生成任务（受 F031 策略管控）", true),
  tokenRule("POST", "/api/image-jobs", "job:submit", "Jobs", "提交图片生成任务（受 F031 策略管控）", true),
  tokenRule("POST", "/api/audio-jobs", "job:submit", "Jobs", "提交音频/配音生成任务（受 F031 策略管控）", true),
  tokenRule("GET", "/api/v1/creative/capabilities", "canvas:read", "Workspace", "列出工作区可用的图像及视频模型、参数与价格"),
  tokenRule("GET", "/api/v1/creative/wallet", "canvas:read", "Workspace", "查看精确积分余额、委托策略与预算"),
  tokenRule("GET", "/api/jobs/by-uid/:uid", "job:read", "Jobs", "按本人提交的 UID 找回工作区任务"),
  tokenRule("GET", "/api/jobs/:id", "job:read", "Jobs", "按公开编号查询工作区生成任务与成品"),
  tokenRule("GET", "/api/jobs", "job:read", "Jobs", "列出当前工作区的任务和成品"),
  tokenRule("POST", "/api/jobs/:id/cancel", "job:submit", "Jobs", "取消排队中的生成任务"),
  tokenRule("DELETE", "/api/jobs/:id", "job:submit", "Jobs", "删除任务记录"),
  // Assets & private media
  tokenRule("GET", "/api/assets", "asset:read", "Assets", "列出当前工作区已上传的素材"),
  tokenRule("POST", "/api/assets/:key/image-edit", "asset:read", "Assets", "旋转、翻转、裁剪或调色图片，返回 PNG"),
  tokenRule("POST", "/api/assets/:key/text-recognition", "asset:read", "Assets", "识别图片中的中英文文本及位置"),
  tokenRule("POST", "/api/assets/:key/cutout", "asset:read", "Assets", "按图片上的选点提取前景、背景或蒙版"),
  tokenRule("POST", "/api/assets/fusion/render", "asset:read", "Assets", "导出融合画布或单个图层为 PNG"),
  tokenRule("POST", "/api/assets/film/render", "asset:read", "Assets", "将创作影片关键帧与私有素材渲染为 MP4"),
  tokenRule("POST", "/api/assets/director/photo", "asset:read", "Assets", "按导演台场景与相机拍摄 PNG"),
  tokenRule("POST", "/api/assets/timeline/render", "asset:read", "Assets", "将工作区素材的多轨时间线导出为 MP4"),
  tokenRule("POST", "/api/assets/layers/render", "asset:read", "Assets", "将工作区静态图片图层合成为 PNG"),
  tokenRule("POST", "/api/assets", "asset:write", "Assets", "上传素材文件到当前工作区"),
  tokenRule("DELETE", "/api/assets/:key", "asset:write", "Assets", "删除当前工作区素材"),
  tokenRule("GET", "/media/:key", "asset:read", "Assets", "读取工作区私有媒体（支持 Range）"),
  // Read-only access to historical asset packs
  tokenRule("GET", "/api/asset-packs", "pack:read", "Assets", "读取当前工作区可访问的历史素材包"),
  // Workspace skills
  tokenRule("GET", "/api/skills", "skill:read", "Skills", "列出当前工作区 SKILL.md 技能包"),
  tokenRule("POST", "/api/skills", "skill:write", "Skills", "创建或导入 SKILL.md 技能"),
  tokenRule("POST", "/api/skills/import-zip", "skill:write", "Skills", "上传包含 SKILL.md 的 ZIP 技能包"),
  tokenRule("PUT", "/api/skills/:key", "skill:write", "Skills", "更新指定工作区技能"),
  tokenRule("DELETE", "/api/skills/:key", "skill:write", "Skills", "删除指定工作区技能"),
  // Workspace script documents (Canvas × Script fusion)
  tokenRule("GET", "/api/workspace/scripts", "canvas:read", "Scripts", "列出当前工作区剧本文档与文件夹树"),
  tokenRule("POST", "/api/workspace/scripts", "canvas:write", "Scripts", "创建工作区剧本文档或文件夹"),
  tokenRule("POST", "/api/workspace/scripts/suite", "canvas:write", "Scripts", "一键初始化短剧四件套剧本文档组"),
  tokenRule("POST", "/api/workspace/scripts/search", "canvas:read", "Scripts", "工作区剧本文档全文检索"),
  tokenRule("POST", "/api/workspace/scripts/replace", "canvas:write", "Scripts", "按乐观锁批量替换剧本文档内容"),
  tokenRule("GET", "/api/workspace/scripts/:key", "canvas:read", "Scripts", "读取单个剧本文档完整正文与版本号"),
  tokenRule("PUT", "/api/workspace/scripts/:key", "canvas:write", "Scripts", "按乐观锁更新或移动剧本文档"),
  tokenRule("DELETE", "/api/workspace/scripts/:key", "canvas:write", "Scripts", "删除剧本文档或文件夹"),
  // MCP Streamable HTTP
  tokenRule("POST", "/api/mcp", "mcp:use", "MCP", "Fumiao MCP Server Streamable HTTP JSON-RPC 2.0 入口"),
  tokenRule("GET", "/api/mcp", "mcp:use", "MCP", "Fumiao MCP Server SSE 事件通道"),
  tokenRule("DELETE", "/api/mcp", "mcp:use", "MCP", "关闭 MCP 会话"),
];

// Further restrict the five shared Studio scopes. For example, job:submit
// must not let an app delete jobs, and canvas:read must not expose scripts.
const studioRoutes = new Set([
  "GET /api/state",
  "GET /api/v1/creative/capabilities",
  "GET /api/v1/creative/wallet",
  "POST /api/quotes/batch",
  "POST /api/image-jobs",
  "POST /api/jobs",
  "GET /api/jobs",
  "GET /api/jobs/:id",
  "GET /api/jobs/by-uid/:uid",
  "POST /api/jobs/:id/cancel",
  "GET /api/assets",
  "POST /api/assets",
  "GET /media/:key",
]);

export function authorizeTokenHttpRequest(
  auth: TokenAuthContext,
  method: string,
  path: string,
): TokenRouteRule {
  const upper = method.toUpperCase();
  const matched = TOKEN_REST_ALLOWLIST.find(
    (rule) => rule.method === upper && rule.path.test(path),
  );
  if (
    !matched ||
    (auth.oliverBuild && !studioRoutes.has(matched.method + " " + matched.template))
  ) {
    throw new DomainError(
      403,
      "该接口仅支持浏览器会话访问，不允许使用工作区 API Token",
    );
  }
  requireTokenScope(auth, matched.scope);
  return matched;
}

export class OriginalApiTokens {
  readonly identity: OriginalIdentity;
  private readonly oliverBuild = oliverBuildConfig();
  constructor(readonly p: Platform) {
    this.identity = new OriginalIdentity(p);
  }

  async list(user: OriginalActor, selected?: string) {
    return this.p.db.transaction(async (sql) => {
      const workspace = await this.identity.activeWorkspace(
        sql,
        user,
        selected,
      );
      const { rows } = await sql.query(
        `SELECT t.id, t.name, t.token_prefix, t.scopes, t.rate_limit_rpm,
                t.expires_at, t.revoked_at, t.last_used_at, t.created_at,
                u.name AS creator_name, u.public_id AS creator_id
         FROM workspace_api_tokens t
         JOIN users u ON u.id = t.created_by
         WHERE t.workspace_id=$1
         ORDER BY t.created_at DESC
         LIMIT 100`,
        [workspace.id],
      );
      return {
        workspace: Number(workspace.public_id),
        available_scopes: [...WORKSPACE_TOKEN_SCOPES],
        tokens: rows.map((r) => ({
          id: r.id as string,
          name: r.name as string,
          prefix: r.token_prefix as string,
          scopes: (r.scopes as string[]) ?? [],
          rate_limit_rpm: Number(r.rate_limit_rpm),
          expires_at: r.expires_at
            ? Math.floor(new Date(r.expires_at).getTime() / 1000)
            : null,
          revoked_at: r.revoked_at
            ? Math.floor(new Date(r.revoked_at).getTime() / 1000)
            : null,
          last_used_at: r.last_used_at
            ? Math.floor(new Date(r.last_used_at).getTime() / 1000)
            : null,
          created_at: Math.floor(new Date(r.created_at).getTime() / 1000),
          creator: r.creator_name as string,
        })),
      };
    });
  }

  async create(user: OriginalActor, value: unknown, selected?: string) {
    const body = parseBody(value, tokenCreateFields, true) as {
      name: string;
      scopes: WorkspaceTokenScope[];
      rate_limit_rpm: number;
      expires_in_days?: number | null;
    };
    const name = pythonStrip(body.name);
    requireValue(name, 400, "请输入 Token 名称");
    const uniqueScopes = [...new Set(body.scopes)];
    const rawSecret = `fmk_${randomBytes(24).toString("base64url")}`;
    const prefix = rawSecret.slice(0, 12);
    const tokenHash = hashToken(rawSecret);
    const id = randomUUID();
    const expiresAt = body.expires_in_days
      ? new Date(Date.now() + body.expires_in_days * 86_400_000)
      : null;

    return this.p.db.transaction(async (sql) => {
      const workspace = await this.identity.activeWorkspace(
        sql,
        user,
        selected,
      );
      await sql.query(
        `INSERT INTO workspace_api_tokens(id, workspace_id, created_by, name, token_prefix, token_hash, scopes, rate_limit_rpm, expires_at)
         VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          id,
          workspace.id,
          user.id,
          name,
          prefix,
          tokenHash,
          uniqueScopes,
          body.rate_limit_rpm,
          expiresAt,
        ],
      );
      return {
        id,
        name,
        prefix,
        token: rawSecret, // Plaintext returned ONCE at creation!
        workspace: Number(workspace.public_id),
        scopes: uniqueScopes,
        rate_limit_rpm: body.rate_limit_rpm,
        expires_at: expiresAt ? Math.floor(expiresAt.getTime() / 1000) : null,
      };
    });
  }

  async revoke(user: OriginalActor, tokenId: string, selected?: string) {
    requireValue(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        tokenId,
      ),
      404,
      "Token 不存在",
    );
    return this.p.db.transaction(async (sql) => {
      const workspace = await this.identity.activeWorkspace(
        sql,
        user,
        selected,
      );
      const row = await one(
        sql,
        `SELECT id, created_by FROM workspace_api_tokens WHERE id=$1 AND workspace_id=$2 FOR UPDATE`,
        [tokenId, workspace.id],
      );
      requireValue(row, 404, "Token 不存在");
      requireValue(
        row.created_by === user.id || user.role === "admin",
        403,
        "只有创建者或管理员可以吊销该 Token",
      );
      await sql.query(
        "UPDATE workspace_api_tokens SET revoked_at=COALESCE(revoked_at, now()) WHERE id=$1",
        [row.id],
      );
      return { ok: true, id: tokenId };
    });
  }

  /**
   * Authenticates workspace and OliverBuild bearer tokens and pins access to one workspace.
   * Any cross-workspace `X-Workspace-Id` header or query param is rejected immediately with 403!
   */
  async authenticateBearer(
    rawToken: string,
    requestedWorkspace?: string,
  ): Promise<TokenAuthContext> {
    const app = /^fmo_[\w-]{43}$/.test(rawToken) && this.oliverBuild;
    requireValue(
      app || (rawToken.startsWith("fmk_") && rawToken.length >= 20),
      401,
      "无效的 API Token",
    );
    const tokenHash = hashToken(rawToken);
    const row = app ? await one(
      this.p.db,
      `SELECT g.id AS token_id, g.workspace_id, g.access_expires_at AS expires_at,
              w.public_id AS workspace_public_id, 120 AS rate_limit_rpm,
              u.id AS user_id, u.public_id AS user_public_id, u.name, u.nickname, u.role,
              u.avatar, u.default_workspace, u.active, u.deleted_at
       FROM oliverbuild_grants g
       JOIN oliverbuild_identities i ON i.id=g.identity_id
       JOIN users u ON u.id=i.user_id
       JOIN workspaces w ON w.id=g.workspace_id
       WHERE g.access_hash=$1 AND i.issuer=$2 AND g.audience=$3 AND g.expires_at>now()
       AND ((w.kind='personal' AND w.owner_id=u.id) OR (w.kind='team' AND
            (u.role='admin' OR EXISTS(SELECT 1 FROM members m WHERE m.user_id=u.id AND m.workspace_id=w.id))))`,
      [tokenHash, app.issuer, app.audience],
    ) : await one(
      this.p.db,
      `SELECT t.id AS token_id, t.workspace_id, t.scopes, t.rate_limit_rpm, t.expires_at, t.revoked_at,
              w.public_id AS workspace_public_id,
              u.id AS user_id, u.public_id AS user_public_id, u.name, u.nickname, u.role,
              u.avatar, u.default_workspace, u.password, u.active, u.deleted_at
       FROM workspace_api_tokens t
       JOIN workspaces w ON w.id = t.workspace_id
       JOIN users u ON u.id = t.created_by
       WHERE t.token_hash = $1`,
      [tokenHash],
    );
    requireValue(row, 401, "API Token 无效");
    requireValue(!row.revoked_at, 401, "API Token 已吊销");
    requireValue(
      !row.expires_at || new Date(row.expires_at).getTime() > Date.now(),
      401,
      "API Token 已过期",
    );
    requireValue(
      row.active && !row.deleted_at,
      401,
      "Token 所属账号已停用",
    );

    const boundWorkspace = Number(row.workspace_public_id);
    if (
      requestedWorkspace !== undefined &&
      requestedWorkspace.trim() !== "" &&
      requestedWorkspace.trim() !== String(boundWorkspace)
    ) {
      throw new DomainError(
        403,
        "API Token 已绑定所属工作区，禁止通过 X-Workspace-Id 跨工作区访问",
      );
    }

    checkTokenRateLimit(String(row.token_id), Number(row.rate_limit_rpm));

    if (!app) {
      void this.p.db
        .query("UPDATE workspace_api_tokens SET last_used_at=now() WHERE id=$1", [
          row.token_id,
        ])
        .catch(() => {});
    }

    const scopes: WorkspaceTokenScope[] = app
      ? ["canvas:read", "job:read", "job:submit", "asset:read", "asset:write"]
      : (row.scopes ?? []);
    const actor: OriginalActor = {
      id: String(row.user_id),
      public_id: Number(row.user_public_id),
      name: String(row.name),
      nickname: String(row.nickname || ""),
      role: row.role === "admin" ? "admin" : "member",
      avatar: String(row.avatar || ""),
      default_workspace: row.default_workspace
        ? String(row.default_workspace)
        : null,
      password: String(row.password || ""),
      active: Boolean(row.active),
      deleted_at: row.deleted_at ?? null,
      tokenId: String(row.token_id),
      tokenWorkspaceId: String(row.workspace_id),
      tokenWorkspacePublicId: boundWorkspace,
      tokenScopes: scopes,
    };

    return {
      ...(app && { oliverBuild: true }),
      tokenId: String(row.token_id),
      workspaceId: String(row.workspace_id),
      workspacePublicId: boundWorkspace,
      scopes,
      actor,
    };
  }
}
