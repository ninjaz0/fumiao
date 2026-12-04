import { ApiError, canvasRequest } from "../workspace-api";
import type { PrecheckResponse, PrecheckStage } from "./types";

export type BatchScope = {
  userId: number;
  workspace: number;
  projectId: string;
};

export type BatchSelection = BatchScope & {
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
  retry_of?: string;
};

export type BatchReceipt = {
  submitted: { node: string; stage: PrecheckStage; job_id: number; line_id?: string }[];
  skipped: { node: string; stage: PrecheckStage; reason: string; line_id?: string }[];
  total_credits: number;
  exact_total_credits?: string;
  revision?: number;
};

type StoredClaim =
  | { status: "in_progress"; expected_revision: number | null }
  | { status: "completed"; expected_revision: number | null; total_credits: string | null };
type BatchClaim = StoredClaim | { status: "missing" };
export type LegacyClaim = StoredClaim & { uid: string };
export type PendingBatch = Pick<BatchRequest, "uid" | "node_ids" | "stages"> & {
  expected_total_credits?: number | string;
  retry_of?: string;
};

const sorted = (values: string[]) => [...new Set(values)].sort();
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const acknowledgedInTab = new Map<string, string>();

const requestPrefix = "fm-batch-request:";
const changed = "fm-canvas-batches-changed";

export function batchRequestKey(s: BatchSelection) {
  return requestPrefix + JSON.stringify([
    s.userId, s.workspace, s.projectId, sorted(s.nodeIds), sorted(s.stages),
  ]);
}

function batchRequest<T>(s: BatchScope, suffix: string, body?: unknown) {
  const path = `/api/canvases/${encodeURIComponent(s.projectId)}/batch-runs${suffix}`;
  // Another tab can change the session cookie while this canvas still displays the old account.
  return canvasRequest<T>(String(s.workspace), path, body, undefined, { "X-Canvas-Batch-Owner": String(s.userId) });
}

function assertReceipt(receipt: BatchReceipt) {
  if (!Array.isArray(receipt?.submitted) || !Array.isArray(receipt.skipped))
    throw new Error("未收到完整的批量提交回执");
}

async function batchClaim(s: BatchScope, uid: string) {
  const result = await batchRequest<BatchClaim>(s, "/" + uid);
  if (result?.status !== "completed" && result?.status !== "in_progress" && result?.status !== "missing")
    throw new Error("暂时无法核实上次批量提交的状态");
  return result;
}

function legacyPrefix(s: BatchScope) {
  return `fm-batch-uid:${s.workspace}:${s.projectId}:`;
}

function legacyKey(s: BatchSelection) {
  return legacyPrefix(s) + sorted(s.nodeIds).join(",") + ":" + sorted(s.stages).join(",");
}

function receiptHint(s: BatchScope, key: string) {
  return "fm-batch-receipt:" + s.userId + ":" + key;
}

// Several accounts may already have claimed the same legacy UID. Keep the
// shared hint, and remember acknowledgement separately for each account.
function acknowledgedKey(s: BatchSelection) {
  return "fm-batch-ack:" + s.userId + ":" + legacyKey(s);
}

function legacyUid(s: BatchSelection) {
  try {
    const hint = legacyKey(s);
    const key = acknowledgedKey(s);
    for (const uid of [localStorage.getItem(receiptHint(s, hint)), localStorage.getItem(hint)]) {
      if (uid && uuid.test(uid) && acknowledgedInTab.get(key) !== uid && localStorage.getItem(key) !== uid) return uid;
    }
  } catch {}
  return null;
}

function acknowledgeLegacy(s: BatchSelection, uid: string) {
  if (legacyUid(s) !== uid) return;
  const key = acknowledgedKey(s);
  try {
    const hint = legacyKey(s);
    if (localStorage.getItem(receiptHint(s, hint)) === uid) localStorage.removeItem(receiptHint(s, hint));
    if (localStorage.getItem(hint) === uid) localStorage.setItem(key, uid);
  } catch { acknowledgedInTab.set(key, uid); }
  window.dispatchEvent(new Event(changed));
}

function readRequest(s: BatchScope, key: string): BatchRequest | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const body = JSON.parse(raw);
    if (uuid.test(body.uid) && (body.retry_of === undefined || uuid.test(body.retry_of)) && Number.isSafeInteger(body.expected_revision) &&
        Number.isSafeInteger(body.price_revision) && typeof body.precheck_token === "string" &&
        ["string", "number"].includes(typeof body.expected_total_credits) &&
        Array.isArray(body.node_ids) && body.node_ids.every((id: unknown) => typeof id === "string") &&
        Array.isArray(body.stages) && body.stages.every((stage: unknown) => typeof stage === "string") &&
        batchRequestKey({ ...s, nodeIds: body.node_ids, stages: body.stages }) === key) return body;
  } catch {}
  return null;
}

export function pendingBatch(s: BatchSelection) {
  return readRequest(s, batchRequestKey(s));
}

export async function ownedLegacyClaim(s: BatchSelection): Promise<LegacyClaim | null> {
  const uid = legacyUid(s);
  if (!uid) return null;
  const claim = await batchClaim(s, uid);
  return claim.status === "missing" ? null : { ...claim, uid };
}

export function watchPendingBatches(scope: BatchScope, show: (requests: PendingBatch[]) => void) {
  const prefix = requestPrefix + JSON.stringify([scope.userId, scope.workspace, scope.projectId]).slice(0, -1) + ",";
  const oldPrefix = legacyPrefix(scope);
  const ownedPrefix = receiptHint(scope, oldPrefix);
  let version = 0;
  function refresh() {
    const current = ++version;
    const requests: PendingBatch[] = [];
    const older = new Map<string, BatchSelection>();
    try {
      for (let i = 0; i < localStorage.length; ++i) {
        const key = localStorage.key(i);
        if (key?.startsWith(prefix)) {
          const request = readRequest(scope, key);
          if (request) requests.push(request);
        } else if (key?.startsWith(oldPrefix) || key?.startsWith(ownedPrefix)) {
          const selection = key.slice(key.startsWith(oldPrefix) ? oldPrefix.length : ownedPrefix.length);
          const [nodes, stages] = selection.split(":");
          if (nodes && stages) older.set(selection, { ...scope, nodeIds: nodes.split(","), stages: stages.split(",") as PrecheckStage[] });
        }
      }
    } catch {}
    // Scoped orders are usable immediately, even if legacy ownership checks are offline.
    show(requests);
    if (!older.size) return;
    void Promise.all([...older.values()].map(async selection => {
      const claim = await ownedLegacyClaim(selection).catch(() => null);
      if (!claim || requests.some(request => request.uid === claim.uid || request.retry_of === claim.uid)) return [];
      return [{ uid: claim.uid, node_ids: selection.nodeIds, stages: selection.stages,
        expected_total_credits: claim.status === "completed" ? claim.total_credits ?? undefined : undefined,
      }];
    })).then(results => {
      if (version === current) show([...requests, ...results.flat()]);
    });
  }
  const storage = (event: StorageEvent) => {
    if (event.key === null || /^(?:fm-batch-request|fm-batch-uid|fm-batch-receipt|fm-batch-ack):/.test(event.key)) refresh();
  };
  refresh();
  window.addEventListener("online", refresh);
  window.addEventListener("storage", storage);
  window.addEventListener(changed, refresh);
  return () => {
    version++;
    window.removeEventListener("online", refresh);
    window.removeEventListener("storage", storage);
    window.removeEventListener(changed, refresh);
  };
}

export function quotedBatch(s: BatchSelection, quote: PrecheckResponse): BatchRequest {
  if (!quote.precheck_token) throw new Error("缺少批量预检票据，请重新检查");
  return {
    uid: crypto.randomUUID(), node_ids: s.nodeIds, stages: s.stages, expected_revision: quote.revision,
    ...(quote.retry_of && { retry_of: quote.retry_of }),
    price_revision: quote.price_revision, precheck_token: quote.precheck_token,
    expected_total_credits: quote.summary.exact_total_credits ?? quote.summary.total_credits,
  };
}

// A UID-only client did not save its signed quote. The receipt-only operation
// reconciles the original admitted jobs without dispatching any missing work.
export async function readClaimedReceipt(s: BatchSelection, uid: string, revision: number) {
  const receipt = await batchRequest<BatchReceipt>(s, "", {
    uid, node_ids: s.nodeIds, stages: s.stages, expected_revision: revision, receipt_only: true,
  });
  assertReceipt(receipt);
  acknowledgeLegacy(s, uid);
  return receipt;
}

function forgetBatch(s: BatchSelection, key: string, uid: string) {
  if (pendingBatch(s)?.uid !== uid) return;
  try {
    localStorage.removeItem(key);
  } catch {}
  window.dispatchEvent(new Event(changed));
}

export async function submitCanvasBatch(s: BatchSelection, body: BatchRequest) {
  const key = batchRequestKey(s);
  const pending = pendingBatch(s);
  if (pending && JSON.stringify(pending) !== JSON.stringify(body))
    throw new Error("上次批量提交的回执待确认");
  if (!pending) {
    try { localStorage.setItem(key, JSON.stringify(body)); }
    catch { throw new Error("浏览器无法保存提交记录，请检查浏览器存储后重试"); }
    window.dispatchEvent(new Event(changed));
  }
  let receipt: BatchReceipt;
  try {
    receipt = await batchRequest<BatchReceipt>(s, "", body);
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.code === "batch_precheck_required" || error.code === "batch_receipt_incomplete") {
      // A rejected replacement or an ambiguous old ticket can still have a
      // paid source claim. Keep its owner-scoped identity before releasing the envelope.
      const source = error.code === "batch_receipt_incomplete" ? body.uid : body.retry_of;
      if (source && legacyUid(s) !== source) localStorage.setItem(receiptHint(s, legacyKey(s)), source);
      forgetBatch(s, key, body.uid);
    }
    if (error.code !== "batch_request_invalid") throw error;

    // Schema validation runs before the claim lookup. Check whether an earlier
    // version already accepted this UID before releasing any approved request.
    const claim = await batchClaim(s, body.uid);
    if (claim.status === "missing") {
      forgetBatch(s, key, body.uid);
      throw new Error("原提交未受理，请重新核对报价");
    }
    if (body.executable_keys) {
      // Older clients echoed optional keys. The ticket and the claim own the
      // executable targets; keep every signed field and the claimed UID.
      const { executable_keys: _ignored, ...approved } = body;
      receipt = await batchRequest<BatchReceipt>(s, "", approved);
    } else if (claim.status === "completed") {
      receipt = await readClaimedReceipt(s, body.uid, claim.expected_revision ?? body.expected_revision);
    } else throw error;
  }
  assertReceipt(receipt);
  acknowledgeLegacy(s, body.retry_of ?? body.uid);
  forgetBatch(s, key, body.uid);
  return receipt;
}
