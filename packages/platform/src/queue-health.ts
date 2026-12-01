import { randomUUID } from "node:crypto";
import type { Platform } from "./platform.js";
import { executableJob } from "./retired-jobs.js";
import { one } from "./db.js";
import { canonical } from "./plugins.js";
import { hasStudioPackages } from "./studio-plugin-profile.js";
import type { Manifest, ProviderPlugin } from "@fumiao/plugin-sdk/index.js";
import {
  queueHealthSchema,
  type QueueHealth,
} from "@fumiao/plugin-sdk/queue.js";

const NON_SUBMISSION_CONFIG_KEYS = new Set([
  "publicUrl",
  "artifactOrigins",
  "upstreamCostFen",
]);

const CREDENTIAL_CONFIG_KEYS = new Set(["apiKey"]);

function normalizeSubmissionBaseUrl(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  const trimmed = raw.trim();
  const parsed = URL.parse(trimmed);
  if (!parsed) return trimmed.replace(/\/+$/, "");
  if (parsed.hostname.endsWith(".") && !parsed.hostname.startsWith("["))
    parsed.hostname = parsed.hostname.replace(/\.+$/, "");
  parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
  return parsed.href;
}

function projectConfig(
  opened: unknown,
  options: {
    stripCredentials: boolean;
    manifest?: Pick<Manifest, "configSchema">;
  },
): string {
  if (!opened || typeof opened !== "object" || Array.isArray(opened))
    return canonical(opened);
  const schemaProps = options.manifest?.configSchema?.properties as
    | Record<string, { writeOnly?: boolean }>
    | undefined;
  const projected: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(opened)) {
    if (value === undefined) continue;
    if (NON_SUBMISSION_CONFIG_KEYS.has(key)) continue;
    if (
      options.stripCredentials &&
      (CREDENTIAL_CONFIG_KEYS.has(key) || schemaProps?.[key]?.writeOnly)
    )
      continue;
    projected[key] =
      key === "baseUrl" ? normalizeSubmissionBaseUrl(value) : value;
  }
  return canonical(projected);
}

export function healthConfigKey(
  p: Platform,
  sealed: string | null | undefined,
): string {
  if (!sealed) return "";
  try {
    return projectConfig(p.vault.open(sealed), { stripCredentials: false });
  } catch {
    return sealed;
  }
}

export function submissionEndpointKey(
  p: Platform,
  sealed: string | null | undefined,
  manifest?: Pick<Manifest, "configSchema">,
): string {
  if (!sealed) return "";
  try {
    return projectConfig(p.vault.open(sealed), {
      stripCredentials: true,
      manifest,
    });
  } catch {
    return sealed;
  }
}

async function probeHealth(
  p: Platform,
  plugin: ProviderPlugin,
  sealedConfig: string,
): Promise<QueueHealth> {
  try {
    return queueHealthSchema.parse(
      await plugin.queueHealth!(
        p.vault.open(sealedConfig),
        AbortSignal.timeout(10000),
      ),
    );
  } catch {
    return { ready: false };
  }
}

// A superseded connection can still have queued jobs that must respect its old
// provider's capacity. Coalesce only matching snapshots and never persist the
// result as the health of the newly installed service.
export class FrozenQueueHealth {
  private readonly recent = new Map<
    string,
    { until: number; value: Promise<QueueHealth> }
  >();

  read(
    p: Platform,
    plugin: ProviderPlugin,
    connection: string,
    sealedConfig: string,
  ) {
    const key = JSON.stringify([
      connection,
      plugin.manifest.id,
      plugin.manifest.version,
      healthConfigKey(p, sealedConfig),
    ]);
    const now = Date.now();
    const cached = this.recent.get(key);
    if (cached && cached.until > now) return cached.value;
    for (const [entry, record] of this.recent)
      if (record.until <= now) this.recent.delete(entry);
    if (this.recent.size >= 128)
      this.recent.delete(this.recent.keys().next().value!);
    const value = probeHealth(p, plugin, sealedConfig).then((health) => ({
      ...health,
      checked: Date.now() / 1000,
    }));
    this.recent.set(key, { until: now + 15000, value });
    return value;
  }
}

function activeConnectionPredicate(hasPackages: boolean) {
  return hasPackages
    ? `AND (studio_plugin_accepts(c.plugin_id) OR EXISTS(SELECT 1 FROM jobs j WHERE j.connection_id=c.id AND j.plugin_version=c.plugin_version AND j.state IN ('queued','dispatching','running','finalizing','uncertain') AND ${executableJob}))`
    : "";
}

export class QueueHealthPoller {
  constructor(readonly p: Platform) {}
  async refresh(id: string): Promise<boolean> {
    const hasPackages = await hasStudioPackages(this.p.db);
    const current = await one(
      this.p.db,
      `SELECT c.plugin_id,c.plugin_version,c.revision FROM connections c WHERE c.id=$1 AND c.enabled AND to_jsonb(c)->>'sandbox_address_pause' IS NULL ${activeConnectionPredicate(hasPackages)}`,
      [id],
    );
    if (!current) return false;
    const plugin = await this.p.registry.resolve(
      this.p.db,
      current.plugin_id,
      current.plugin_version,
    );
    if (!plugin.queueHealth) return false;
    const token = randomUUID();
    const c = await one(
      this.p.db,
      `UPDATE connections SET queue_refresh_token=$2,queue_refresh_until=now()+interval '30 seconds'
   WHERE id=$1 AND enabled AND revision=$3 AND (queue_refresh_until IS NULL OR queue_refresh_until<now())
   AND ($4=false OR NOT EXISTS(SELECT 1 FROM jobs j WHERE connection_id=$1 AND state IN ('dispatching','running','finalizing') AND ${executableJob}))
   RETURNING *`,
      [
        id,
        token,
        current.revision,
        Boolean(
          plugin.manifest.requestLifecycle &&
          plugin.manifest.requestLifecycle.version !== 1 &&
          plugin.manifest.requestLifecycle.progressUpdatesHealth,
        ),
      ],
    );
    if (!c) return false;
    const health = await probeHealth(this.p, plugin, c.config);
    const updated = await one(
      this.p.db,
      `UPDATE connections SET queue_health=$3,queue_health_revision=$4,queue_refresh_token=NULL,queue_refresh_until=now()+interval '15 seconds'
       WHERE id=$1 AND queue_refresh_token=$2 AND revision=$4 AND enabled RETURNING id`,
      [
        id,
        token,
        JSON.stringify({ ...health, checked: Date.now() / 1000 }),
        c.revision,
      ],
    );
    if (updated && health.ready) {
      await this.p.db.query(
        `UPDATE outbox o SET available_at=now() FROM jobs j
         WHERE o.job_id=j.id AND j.connection_id=$1 AND j.state='queued' AND o.available_at>now()`,
        [id],
      );
      return true;
    }
    return false;
  }
  async refreshEnabled(): Promise<boolean> {
    const hasPackages = await hasStudioPackages(this.p.db);
    const pending = (
      await this.p.db
        .query(`SELECT c.id FROM connections c JOIN plugin_versions p ON p.id=c.plugin_id AND p.version=c.plugin_version
   WHERE c.enabled AND to_jsonb(c)->>'sandbox_address_pause' IS NULL AND p.manifest->'queue' IS NOT NULL AND p.manifest->>'mode'='request'
   ${activeConnectionPredicate(hasPackages)}
   AND (c.queue_refresh_until IS NULL OR c.queue_refresh_until<now()) ORDER BY c.id`)
    ).rows;
    let next = 0;
    let refreshed = false;
    await Promise.all(
      Array.from({ length: Math.min(4, pending.length) }, async () => {
        for (;;) {
          const row = pending[next++];
          if (!row) return;
          if (await this.refresh(row.id)) refreshed = true;
        }
      }),
    );
    return refreshed;
  }
}
