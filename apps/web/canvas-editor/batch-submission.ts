import { canvasConflict } from "@fumiao/web-compat/director.js";
import { ApiError, canvasRequest } from "../workspace-api";
import type { PrecheckResponse, PrecheckStage } from "./types";

export type BatchSelection = {
  userId: number;
  workspace: number;
  projectId: string;
  nodeIds: string[];
  stages: PrecheckStage[];
};

type BatchRequest = {
  expected_revision: number;
  price_revision: number;
  precheck_token: string;
  expected_total_credits: number | string;
  uid: string;
  node_ids: string[];
  stages: PrecheckStage[];
  executable_keys?: string[];
};

export type BatchReceipt = {
  submitted: { node: string; stage: PrecheckStage; job_id: number; line_id?: string }[];
  skipped: { node: string; stage: PrecheckStage; reason: string; line_id?: string }[];
  total_credits: number;
  exact_total_credits?: string;
  revision?: number;
};

const sorted = (values: string[]) => [...new Set(values)].sort();
const uuid = /^[0-9a-f-]{36}$/i;
const memory = new Map<string, string>();

export function batchRequestKey(s: BatchSelection) {
  return "fm-batch-request:" + JSON.stringify([
    s.userId, s.workspace, s.projectId, sorted(s.nodeIds), sorted(s.stages),
  ]);
}

// Older clients stored just the UID. Reuse it when the user confirms their first
// quote after upgrading, so an existing server receipt is still recoverable.
function legacyKey(s: BatchSelection) {
  return ["fm-batch-uid", s.workspace, s.projectId, sorted(s.nodeIds).join(","), sorted(s.stages).join(",")].join(":");
}

export function pendingBatch(s: BatchSelection): BatchRequest | null {
  const key = batchRequestKey(s);
  try {
    const raw = memory.get(key) ?? localStorage.getItem(key);
    if (!raw) return null;
    const body = JSON.parse(raw);
    if (uuid.test(body.uid) && Number.isSafeInteger(body.expected_revision) &&
        Number.isSafeInteger(body.price_revision) && typeof body.precheck_token === "string" &&
        ["string", "number"].includes(typeof body.expected_total_credits) &&
        Array.isArray(body.node_ids) && Array.isArray(body.stages) &&
        batchRequestKey({ ...s, nodeIds: body.node_ids, stages: body.stages }) === key) return body;
  } catch {}
  return null;
}

export function quotedBatch(s: BatchSelection, quote: PrecheckResponse): BatchRequest {
  if (!quote.precheck_token) throw new Error("缺少批量预检票据，请重新检查");
  let uid: string = crypto.randomUUID();
  try {
    const legacyUid = localStorage.getItem(legacyKey(s));
    if (legacyUid && uuid.test(legacyUid)) uid = legacyUid;
  } catch {}
  return {
    uid, node_ids: s.nodeIds, stages: s.stages, expected_revision: quote.revision,
    price_revision: quote.price_revision, precheck_token: quote.precheck_token,
    expected_total_credits: quote.summary.exact_total_credits ?? quote.summary.total_credits,
    executable_keys: quote.executable_keys,
  };
}

function forgetBatch(s: BatchSelection, key: string, uid: string) {
  if (pendingBatch(s)?.uid !== uid) return;
  memory.delete(key);
  try {
    localStorage.removeItem(key);
    if (localStorage.getItem(legacyKey(s)) === uid) localStorage.removeItem(legacyKey(s));
  } catch {}
}

// A timeout or a claim/recovery conflict can arrive after jobs were accepted.
// Only an explicit rejection before the claim releases the approved request.
function requiresNewQuote(error: unknown) {
  if (!(error instanceof ApiError)) return false;
  return error.code === "batch_precheck_required" ||
    (error.status === 409 && (error.message === canvasConflict || error.message.includes("重新预检")));
}

export async function submitCanvasBatch(s: BatchSelection, body: BatchRequest) {
  const key = batchRequestKey(s);
  const pending = pendingBatch(s);
  if (pending && JSON.stringify(pending) !== JSON.stringify(body))
    throw new Error("上次批量提交的回执待确认");
  const serialized = JSON.stringify(body);
  try {
    localStorage.setItem(key, serialized);
    memory.delete(key);
  } catch {
    memory.set(key, serialized);
  }
  try {
    const receipt = await canvasRequest<BatchReceipt>(
      String(s.workspace), `/api/canvases/${s.projectId}/batch-runs`, body,
    );
    if (!Array.isArray(receipt?.submitted) || !Array.isArray(receipt.skipped))
      throw new Error("未收到完整的批量提交回执");
    forgetBatch(s, key, body.uid);
    return receipt;
  } catch (error) {
    if (requiresNewQuote(error)) forgetBatch(s, key, body.uid);
    throw error;
  }
}
