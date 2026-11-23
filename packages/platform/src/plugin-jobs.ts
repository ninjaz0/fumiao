import { z } from "zod";
import {
  jobPublicId,
  jobSubmissionInput,
  type JobSubmissionInput,
  type PluginJobStatus,
} from "@fumiao/plugin-sdk/job-capability.js";
import { canonicalJson } from "@fumiao/plugin-sdk/package-signing.js";
import { one, type Sql } from "./db.js";
import { capabilityAccessQuery } from "./plugin-capability-access.js";
import type { HostGrant } from "./plugin-host.js";
import { admitPluginWork } from "./plugin-quotas.js";
import { hash, requireValue } from "./security.js";

export type SubmitPluginGeneration = (
  sql: Sql,
  actor: string,
  workspaceNumber: string,
  input: JobSubmissionInput,
) => Promise<{ id: number }>;

export async function jobCall(
  sql: Sql,
  grant: HostGrant,
  actor: string,
  fn: "jobs.submit" | "jobs.get",
  args: unknown[],
  signal: AbortSignal,
  submit?: SubmitPluginGeneration,
) {
  const scope = [grant.pluginId, grant.workspace, actor];
  const access = await one(
    sql,
    capabilityAccessQuery("jobs", fn === "jobs.submit"),
    scope,
  );
  requireValue(access, 403, "插件无权访问此工作区任务");
  if (fn === "jobs.get") {
    const parsed = z.tuple([jobPublicId]).safeParse(args);
    requireValue(parsed.success, 400, "任务编号无效");
    const result = await sql.query<PluginJobStatus>(
      `SELECT j.public_id::float8 AS id,j.kind,j.catalog_id AS model,j.state
       FROM studio_plugin_job_submissions s JOIN jobs j ON j.public_id=s.job_public_id
       AND j.workspace_id=s.workspace_id AND j.owner_id=s.actor_id AND j.deleted_at IS NULL
       WHERE s.plugin_id=$1 AND s.workspace_id=$2 AND s.actor_id=$3 AND s.job_public_id=$4`,
      [...scope, parsed.data[0]],
    );
    requireValue(result.rows[0], 404, "无法访问这个任务");
    return result.rows[0];
  }
  requireValue(submit, 403, "此入口不能提交生成任务");
  const parsed = z.tuple([jobSubmissionInput]).safeParse(args);
  requireValue(parsed.success, 400, "生成任务参数无效");
  const [input] = parsed.data;
  const key = [...scope, input.key];
  const fingerprint = hash(canonicalJson([input.kind, input.draft]));
  await sql.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    "plugin-submit:" + JSON.stringify(key),
  ]);
  const prior = await one(
    sql,
    `SELECT job_public_id::float8 AS id,fingerprint FROM studio_plugin_job_submissions
     WHERE plugin_id=$1 AND workspace_id=$2 AND actor_id=$3 AND request_key=$4`,
    key,
  );
  if (prior) {
    requireValue(
      prior.fingerprint === fingerprint,
      409,
      "任务请求编号已用于其他内容",
    );
    return { id: prior.id as number };
  }
  await admitPluginWork(sql, grant.pluginId);
  // A guest can catch a host error and return successfully. Keep the job, hold,
  // queue entry and plugin receipt atomic even when that outer hook commits.
  await sql.query("SAVEPOINT plugin_job");
  try {
    const accepted = await submit(sql, actor, String(access.workspace), input);
    signal.throwIfAborted();
    await sql.query(
      `INSERT INTO studio_plugin_job_submissions(plugin_id,workspace_id,actor_id,request_key,fingerprint,job_public_id)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [...key, fingerprint, accepted.id],
    );
    signal.throwIfAborted();
    await sql.query("RELEASE SAVEPOINT plugin_job");
    return accepted;
  } catch (error) {
    await sql.query("ROLLBACK TO SAVEPOINT plugin_job");
    await sql.query("RELEASE SAVEPOINT plugin_job");
    throw error;
  }
}
