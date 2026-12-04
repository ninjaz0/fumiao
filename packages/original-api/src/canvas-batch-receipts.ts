import { creditUnits, formatCredits } from "@fumiao/platform/credit-amount.js";
import type { ConfirmedTaskQuote } from "@fumiao/platform/accept.js";
import { one, type Sql } from "@fumiao/platform/db.js";
import { DomainError, hash } from "@fumiao/platform/security.js";
import { uuid5 } from "@fumiao/platform/uuid.js";
import { pythonStrip } from "@fumiao/plugin-sdk/python-values.js";
import type { DirectorBatchSelection } from "@fumiao/web-compat/director.js";
import type { PrecheckStage } from "./batch-precheck.js";
import type { CanvasNode } from "./canvas-draft.js";

type Selection = { node_ids: string[]; stages: PrecheckStage[]; director?: DirectorBatchSelection };
type Item = { node: string; stage: PrecheckStage; line_id?: string };
export type BatchTargetQuotes = Record<string, ConfirmedTaskQuote>;
export function batchTargetKey(node: string, stage: PrecheckStage, line?: string) {
  return JSON.stringify([node, stage, line ?? null]);
}
export type RetryTargets = Record<string, string[]>;
export function retryTargetsFor(missing: Item[]): RetryTargets {
  const targets: RetryTargets = {};
  for (const item of missing) {
    const lines = targets[item.node + ":" + item.stage] ??= [];
    if (item.line_id) lines.push(item.line_id);
  }
  return targets;
}
export type BatchRunResponse = {
  submitted: (Item & { job_id: number })[];
  skipped: (Item & { reason: string })[];
  total_credits: number;
  exact_total_credits?: string;
  revision?: number;
};

export function canvasBatchRequestHash(body: Selection) {
  if (body.director) return hash(JSON.stringify(body.director));
  return hash(JSON.stringify({
    node_ids: [...new Set(body.node_ids)].sort(),
    stages: [...new Set(body.stages)].sort(),
  }));
}

export function canvasBatchItemUid(uid: string, project: string, node: string, stage: PrecheckStage) {
  return uuid5(uid, `batch:${project}:${node}:${stage}`);
}

export const batchStages: PrecheckStage[] = ["image", "video", "narration", "dialogue"];
export function matchesBatchStage(nodeType: string, stage: PrecheckStage) {
  return nodeType === (stage === "image" ? "image" : "video");
}

// A legacy row has no token. If more than one historical quote could have
// authorized its frozen set, only its linked jobs can be recovered by that UID.
export async function historicalClaimTicket(
  sql: Sql, owner: string, project: string, claim: Record<string, any>,
) {
  const { rows } = await sql.query(
    `SELECT token,price_revision,to_jsonb(t)->'target_quotes' AS target_quotes FROM canvas_precheck_tickets t WHERE owner_id=$1 AND project_id=$2
       AND request_hash=$3 AND revision=$4 AND executable_keys <@ $5::text[] AND executable_keys @> $5::text[]
       AND (CASE WHEN $7::text IS NULL THEN created_at <= $6::timestamptz ELSE token=$7 END) LIMIT 2`,
    [owner, project, claim.request_hash, claim.expected_revision, claim.allowed_keys, claim.claimed_at, claim.response?.precheck_token ?? null],
  );
  return rows.length === 1 ? rows[0] : undefined;
}

// A legacy claim froze node/stage keys. Its original canvas revision also
// identifies every nonblank dialogue line; each admitted line has its own link.
export async function readBatchProgress(
  sql: Sql, owner: string, project: Record<string, any>, uid: string, stages: PrecheckStage[],
  plan: CanvasNode[], allowed: Set<string>, retryTargets?: RetryTargets,
) {
  const targets = new Map<string, Item & { linkNode: string }>();
  const receipt: BatchRunResponse = { submitted: [], skipped: [], total_credits: 0 };
  const seen = new Set<string>();
  for (const stage of batchStages.filter(s => stages.includes(s))) {
    for (const node of plan) {
      if (!matchesBatchStage(node.type, stage)) continue;
      const item = { node: node.id, stage };
      const key = node.id + ":" + stage;
      if (retryTargets && !retryTargets[key]) continue;
      if (!allowed.has(key)) {
        receipt.skipped.push({ ...item, reason: "预检已标记阻塞，按预检集合跳过" });
        continue;
      }
      const base = canvasBatchItemUid(uid, project.public_id, node.id, stage);
      if (stage === "dialogue") {
        for (const line of node.dialogue_lines ?? []) {
          if (!pythonStrip(line.text) || (retryTargets && !retryTargets[key].includes(line.id))) continue;
          const linkNode = `dialogue:${node.id}:${line.id}`;
          targets.set(uuid5(base, `dialogue:${project.public_id}:${node.id}:${line.id}`), { ...item, line_id: line.id, linkNode });
          seen.add(key);
        }
      } else {
        const narration = stage === "narration";
        targets.set(narration ? uuid5(base, "narration") : base, { ...item, linkNode: narration ? "voice:" + node.id : node.id });
        seen.add(key);
      }
    }
  }
  if (!allowed.size || seen.size !== allowed.size)
    throw new DomainError(409, "无法核实原提交的执行范围，请使用原确认请求重试");
  const { rows } = await sql.query(
    `SELECT l.uid,l.node,j.public_id,j.price FROM canvas_job_links l LEFT JOIN jobs j ON j.id=l.job_id
      WHERE l.owner_id=$1 AND l.project_id=$2 AND l.uid=ANY($3::uuid[]) ORDER BY l.id`,
    [owner, project.id, [...targets.keys()]],
  );
  let units = 0n;
  for (const link of rows) {
    const { linkNode, ...item } = targets.get(link.uid)!;
    if (link.public_id == null) throw new DomainError(409, "已受理的原任务记录不可用，请核实原回执");
    if (link.node !== linkNode) throw new DomainError(409, "原提交的任务关联不一致");
    receipt.submitted.push({ ...item, job_id: Number(link.public_id) });
    targets.delete(link.uid);
    units += creditUnits(String(link.price));
  }
  receipt.exact_total_credits = formatCredits(units);
  receipt.total_credits = Number(receipt.exact_total_credits);
  const missing = [...targets.values()].map(({ linkNode: _name, ...item }) => item);
  return { receipt, missing };
}

export async function readReplacementScope(
  sql: Sql, owner: string, project: Record<string, any>, uid: string, selection: Selection, plan: CanvasNode[], lock = false,
) {
  const prior = await one(sql,
    `SELECT status,expected_revision,request_hash,allowed_keys,response,updated_at < now()-interval '60 seconds' AS stale
       FROM canvas_batch_runs WHERE owner_id=$1 AND project_id=$2 AND uid=$3 ${lock ? "FOR UPDATE" : ""}`,
    [owner, project.id, uid],
  );
  const originalHash = canvasBatchRequestHash(selection);
  if (prior?.status !== "in_progress" || !prior.stale || prior.request_hash !== originalHash || prior.expected_revision !== project.revision)
    throw new DomainError(409, "原提交的处理状态或画布版本已变化，请重新查看回执", "batch_precheck_required");
  const progress = await readBatchProgress(sql, owner, project, uid, selection.stages, plan, new Set(prior.allowed_keys), prior.response?.retry_targets);
  if (!progress.missing.length) throw new DomainError(409, "原提交已全部受理，请查看原回执", "batch_precheck_required");
  return { ...progress, basis: hash(JSON.stringify(progress.receipt.submitted)) };
}
