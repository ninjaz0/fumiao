import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  assetPublicId,
  assetSaveInput,
  assetLinkOptions,
  type AssetMetadata,
  type AssetLink,
} from "@fumiao/plugin-sdk/asset-capability.js";
import { one, type Sql } from "./db.js";
import type { HostGrant, HttpTransport } from "./plugin-host.js";
import { prepareImportFiles, storeImportFiles } from "./plugin-import-files.js";
import type { Storage } from "./storage.js";
import { DomainError, requireValue, type Vault } from "./security.js";

export type AssetFunction =
  "assets.metadata" | "assets.signedUrl" | "assets.save";
const linkArgs = z.tuple([assetPublicId, assetLinkOptions]);
const positive = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const claims = z.tuple([
  z.string().max(80),
  positive,
  positive,
  positive,
  positive,
]);
const scopeTables = `FROM studio_packages p JOIN studio_package_releases release USING(id,version)
 CROSS JOIN workspaces w CROSS JOIN users u`;
const permission = (
  lock = false,
) => `p.installed AND p.enabled AND NOT p.removing AND u.active AND u.deleted_at IS NULL
 AND release.package->'contributes'->'hostCapabilities' ? 'assets'
 AND ((w.kind='personal' AND w.owner_id=u.id) OR (w.kind='team' AND (u.role='admin'
 OR EXISTS(SELECT 1 FROM members m WHERE m.workspace_id=w.id AND m.user_id=u.id ${lock ? "FOR SHARE" : ""}))))`;
const accessQuery = (
  lock = false,
) => `SELECT p.revision,u.public_id AS actor,w.public_id AS workspace ${scopeTables}
  WHERE p.id=$1 AND w.id=$2 AND u.id=$3 AND ${permission(lock)} ${lock ? "FOR SHARE OF p,w,u" : ""}`;
async function metadata(
  sql: Sql,
  workspace: string,
  id: string,
): Promise<AssetMetadata> {
  const asset = await one(
    sql,
    `SELECT a.public_id AS id,a.mime,a.size::float8 AS size,a.metadata,r.seconds,r.name
    FROM assets a LEFT JOIN asset_reference_media r ON r.asset_id=a.id WHERE a.public_id=$1 AND a.workspace_id=$2 AND a.state='ready'`,
    [id, workspace],
  );
  requireValue(asset, 404, "无法访问这个素材");
  const number = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) ? value : null;
  const meta = asset.metadata,
    name = asset.name ?? meta.name;
  return {
    id: asset.id,
    kind: asset.mime.split("/")[0],
    mime: asset.mime,
    size: asset.size,
    width: asset.mime.startsWith("audio/")
      ? null
      : number(meta.width ?? meta.w),
    height: asset.mime.startsWith("audio/")
      ? null
      : number(meta.height ?? meta.h),
    seconds: number(asset.seconds ?? meta.seconds ?? meta.duration),
    name: typeof name === "string" ? name.slice(0, 120) : "",
  };
}

export async function assetCall(
  sql: Sql,
  grant: HostGrant,
  actor: string,
  storage: Storage,
  vault: Vault,
  fn: AssetFunction,
  argv: unknown[],
  signal: AbortSignal,
  track: (object: string) => void,
  http: HttpTransport,
) {
  signal.throwIfAborted();
  const scope = [grant.pluginId, grant.workspace, actor];
  const access = await one(sql, accessQuery(), scope);
  requireValue(access, 403, "插件未获准访问此工作区素材");
  if (fn === "assets.save") {
    const input = z.tuple([assetSaveInput]).safeParse(argv);
    requireValue(input.success, 400, "素材保存参数无效");
    const [source] = input.data;
    const origins = grant.contributions.hostCapabilities.includes("http")
      ? (grant.contributions.http?.origins ?? [])
      : [];
    const item =
      "url" in source
        ? { key: "result", ...source }
        : {
            key: "result",
            kind: source.kind,
            name: source.name,
            bytes: Buffer.from(source.base64, "base64"),
          };
    return prepareImportFiles(
      [item],
      origins,
      signal,
      http,
      async (files) => {
        // Downloading and decoding may outlast a membership or release change.
        const current = await one(sql, accessQuery(true), scope);
        requireValue(
          current?.revision === access.revision,
          403,
          "插件未获准访问此工作区素材",
        );
        const objects: string[] = [];
        try {
          const [saved] = await storeImportFiles(
            sql,
            storage,
            grant.workspace,
            actor,
            files,
            (object) => {
              objects.push(object);
              track(object);
            },
            signal,
          );
          return await metadata(sql, grant.workspace, saved.id);
        } catch (error) {
          await Promise.all(objects.map((object) => storage.remove(object)));
          throw error;
        }
      },
      grant.pluginId,
    );
  }
  if (fn === "assets.metadata") {
    const parsed = z.tuple([assetPublicId]).safeParse(argv);
    requireValue(parsed.success, 400, "素材标识无效");
    return metadata(sql, grant.workspace, parsed.data[0]);
  }
  const input = linkArgs.safeParse(argv.length === 1 ? [argv[0], {}] : argv);
  requireValue(input.success, 400, "临时素材链接参数无效");
  const [id, { ttlSeconds }] = input.data;
  await metadata(sql, grant.workspace, id);
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = Buffer.from(
    JSON.stringify([
      grant.pluginId,
      access.revision,
      Number(access.workspace),
      Number(access.actor),
      expiresAt,
    ]),
  ).toString("base64url");
  const url = new URL(
    "/api/plugin-assets/" + id + "/download",
    process.env.PUBLIC_URL || "http://localhost:3000",
  );
  const local =
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.hostname.endsWith(".localhost");
  requireValue(
    (url.protocol === "https:" || (url.protocol === "http:" && local)) &&
      !url.username &&
      !url.password,
    503,
    "工作台公开地址需要 HTTPS 或本机回环地址",
  );
  url.searchParams.set(
    "ticket",
    payload + "." + vault.assetLinkSignature(id, payload),
  );
  return { url: url.href, expiresAt } satisfies AssetLink;
}

export async function signedPluginAsset(
  sql: Sql,
  vault: Vault,
  id: string,
  ticket: unknown,
  now = Date.now(),
) {
  const denied = "素材链接已失效";
  requireValue(
    assetPublicId.safeParse(id).success &&
      typeof ticket === "string" &&
      ticket.length <= 1024,
    404,
    denied,
  );
  const parts = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(ticket);
  requireValue(
    parts &&
      timingSafeEqual(
        Buffer.from(parts[2]),
        Buffer.from(vault.assetLinkSignature(id, parts[1])),
      ),
    404,
    denied,
  );
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(parts[1], "base64url").toString());
  } catch {
    throw new DomainError(404, denied);
  }
  const parsed = claims.safeParse(raw);
  requireValue(parsed.success, 404, denied);
  const [plugin, revision, space, actor, expiry] = parsed.data;
  requireValue(expiry > Math.floor(now / 1000), 404, denied);
  const row = await one(
    sql,
    `SELECT a.object_key,a.mime,a.object_modified ${scopeTables}
    JOIN assets a ON a.workspace_id=w.id
    WHERE a.public_id=$1 AND a.state='ready' AND p.id=$2 AND p.revision=$3 AND w.public_id=$4 AND u.public_id=$5 AND ${permission()}`,
    [id, plugin, revision, space, actor],
  );
  requireValue(row, 404, denied);
  return row;
}
