import { AsyncLocalStorage } from "node:async_hooks";
import type { Database, Sql } from "./db.js";

type Usage = { cpuMs: number; hostCalls: number; httpBytes: number };
const scopes = new AsyncLocalStorage<QuotaMeter>();
const ready = new WeakSet<Sql>();

async function writeUsage(sql: Sql, usage: Map<string, Usage>) {
  if (!usage.size) return;
  if (!ready.has(sql)) {
    const { rows } = await sql.query(
      "SELECT to_regclass('studio_plugin_quota_windows') IS NOT NULL AS available",
    );
    if (!rows[0].available) return;
    ready.add(sql);
  }
  const samples = [...usage].map(([plugin, delta]) => ({ plugin, ...delta }));
  await sql.query(
    `SELECT studio_plugin_charge_quota(plugin,"cpuMs","hostCalls","httpBytes")
    FROM jsonb_to_recordset($1::jsonb) AS samples(plugin text,"cpuMs" numeric,"hostCalls" bigint,"httpBytes" bigint)
    ORDER BY plugin`,
    [JSON.stringify(samples)],
  );
}

class QuotaMeter {
  private usage = new Map<string, Usage>();
  readonly capacity = new Map<string, [string, string, number, number]>();
  private pending?: Promise<void>;
  private failure?: unknown;
  constructor(private readonly writer?: Sql) {}

  add(plugin: string, cpuMs: number, hostCalls: number, httpBytes: number) {
    const total = this.usage.get(plugin) ?? {
      cpuMs: 0,
      hostCalls: 0,
      httpBytes: 0,
    };
    total.cpuMs += cpuMs;
    total.hostCalls += hostCalls;
    total.httpBytes += httpBytes;
    this.usage.set(plugin, total);
    if (this.writer && !this.pending && !this.failure) {
      // Coalesce synchronous VM work. Long downloads and streams also publish
      // while the caller's business transaction is still running.
      this.pending = Promise.resolve()
        .then(() => this.drain(this.writer!))
        .catch((error: unknown) => {
          this.failure = error;
        })
        .finally(() => {
          this.pending = undefined;
        });
    }
  }
  private async drain(sql: Sql) {
    while (this.usage.size) {
      const delta = this.usage;
      this.usage = new Map();
      await writeUsage(sql, delta);
    }
  }
  async finish(fallback: Sql) {
    await this.pending;
    if (this.failure) throw this.failure;
    await this.drain(this.writer ?? fallback);
    // The failed hook may roll back. Persist the pause after that transaction
    // releases the capacity lock, then reconcile with committed usage.
    for (const args of this.capacity.values())
      await fallback.query(
        "SELECT studio_plugin_pause_capacity($1,$2,$3,$4)",
        args,
      );
  }
}

export function recordCapacityLimit(
  plugin: string,
  reason: "data_keys" | "data_bytes" | "schedules",
  used: number,
  ceiling: number,
) {
  scopes
    .getStore()
    ?.capacity.set(JSON.stringify([plugin, reason]), [
      plugin,
      reason,
      used,
      ceiling,
    ]);
}

export function measurePlugin(
  plugin: string | undefined,
  cpuMs = 0,
  hostCalls = 0,
  httpBytes = 0,
) {
  if (plugin) scopes.getStore()?.add(plugin, cpuMs, hostCalls, httpBytes);
}

export async function withQuotaAccounting<T>(
  db: Database,
  work: () => Promise<T>,
): Promise<T> {
  if (scopes.getStore()) return work();
  const meter = new QuotaMeter(db.quotaWriter);
  try {
    return await scopes.run(meter, work);
  } finally {
    await meter.finish(db);
  }
}

export function meteredDatabase(db: Database): Database {
  return {
    query: (sql, params) => db.query(sql, params),
    close: () => db.close(),
    quotaWriter: db.quotaWriter,
    transaction: (work) => withQuotaAccounting(db, () => db.transaction(work)),
  };
}
