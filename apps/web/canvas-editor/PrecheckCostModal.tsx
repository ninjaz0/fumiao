import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Play, ShieldAlert } from "lucide-react";
import type { PrecheckResponse, PrecheckStage } from "./types";
import { ApiError } from "../workspace-api";
import { batchRequestKey, ownedLegacyClaim, pendingBatch, quotedBatch, readClaimedReceipt, submitCanvasBatch, type BatchReceipt, type LegacyClaim } from "./batch-submission";
import { DismissModal } from "./dismiss-modal";

export const STAGE_LABELS: { id: PrecheckStage; label: string }[] = [
  { id: "image", label: "图片生成" },
  { id: "video", label: "视频生成" },
  { id: "narration", label: "单人旁白" },
  { id: "dialogue", label: "多角色对白" },
];

export function PrecheckCostModal({
  userId,
  workspace,
  projectId,
  revision,
  nodeIds,
  requestedUid,
  title = "批量生成预检与积分确认",
  initialStages = ["image", "video"],
  onSubmitted,
  onClose,
  onRecharge,
  onSync,
  onBusyChange,
}: {
  userId: number;
  workspace: number;
  projectId: string;
  revision: number;
  nodeIds: string[];
  requestedUid?: string;
  title?: string;
  initialStages?: PrecheckStage[];
  onSubmitted: (result: BatchReceipt, expectedRevision: number | null) => void | Promise<void>;
  onClose: () => void;
  /** Opens credits so a short balance can be topped up without hunting. */
  onRecharge?: () => void;
  /** Saves the canvas and pulls the latest revision; the precheck then runs again. */
  onSync?: () => Promise<unknown>;
  /** Tells the owner a batch is being submitted, so the dialog cannot be dismissed. */
  onBusyChange?: (busy: boolean) => void;
}) {
  const [stages, setStages] = useState<PrecheckStage[]>(initialStages);
  // A quote only holds for the canvas revision, nodes and stages it was taken for.
  const selection = { userId, workspace, projectId, nodeIds, stages };
  const selectionKey = batchRequestKey(selection);
  const quoteKey = JSON.stringify([selectionKey, revision]);
  const [quote, setQuote] = useState<{ key: string; data: PrecheckResponse } | null>(null);
  const data = quote?.key === quoteKey ? quote.data : null;
  const [loading, setLoading] = useState(true);
  const [quoteError, setQuoteError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  // The owner's dialog locks in the same update that starts the submission, so an
  // Escape or ✕ right after 提交 cannot close it; it unlocks when the receipt is in.
  const busyChange = useRef(onBusyChange);
  busyChange.current = onBusyChange;
  useEffect(() => () => busyChange.current?.(false), []);
  const pending = useMemo(() => pendingBatch(selection), [selectionKey, attempt]);
  const replay = !requestedUid || pending?.uid === requestedUid || pending?.retry_of === requestedUid ? pending : null;
  const [legacyOrder, setLegacyOrder] = useState<{ key: string; claim: LegacyClaim } | null>(null);
  const legacy = legacyOrder?.key === selectionKey ? legacyOrder.claim : null;
  const [incomplete, setIncomplete] = useState<{ key: string; uid: string } | null>(null);
  const retryUid = incomplete?.key === quoteKey ? incomplete.uid : undefined;
  const canReadReceipt = (claim: LegacyClaim | null) => claim && (claim.status === "completed" || claim.uid !== retryUid);
  const recover = !replay && canReadReceipt(legacy);
  const releasedUid = useRef<string | undefined>(undefined);
  const sending = useRef(false);
  const dismiss = useContext(DismissModal) ?? onClose;

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const key = quoteKey;
    const run = async () => {
      setQuoteError("");
      setLegacyOrder(null);
      if (replay || !stages.length || !nodeIds.length) {
        setQuote(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const owned = await ownedLegacyClaim(selection);
        if (!active) return;
        const matches = owned && (!requestedUid || owned.uid === requestedUid || owned.uid === retryUid);
        if ((retryUid && owned?.uid !== retryUid) || (requestedUid && !matches && requestedUid !== releasedUid.current))
          throw new Error("找不到此账号的待确认提交，请返回画布重新检查");
        if (matches) {
          setLegacyOrder({ key: selectionKey, claim: owned });
          if (canReadReceipt(owned)) {
            setQuote(null);
            return;
          }
        }
        const res = await fetch(`/api/canvases/${projectId}/batch-precheck`, {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            "X-Workspace-Id": String(workspace),
            "X-Canvas-Batch-Owner": String(userId),
          },
          body: JSON.stringify({
            expected_revision: revision,
            node_ids: nodeIds,
            stages,
            ...(retryUid && { retry_of: retryUid }),
          }),
        });
        const json = await res.json();
        if (!res.ok)
          throw new Error(
            typeof json.detail === "string" ? json.detail : "预检失败",
          );
        if (json.retry_of !== retryUid) throw new Error("报价对应的原提交已变化，请重新查看回执");
        if (active) setQuote({ key, data: json });
      } catch (e) {
        // A failed check voids the earlier quote, even for a combination it once matched.
        if (active && !controller.signal.aborted) {
          setQuote(null);
          setQuoteError((e as Error).message);
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void run();
    return () => {
      active = false;
      controller.abort();
    };
  }, [quoteKey, attempt, replay, requestedUid, retryUid]);

  const toggleStage = (stage: PrecheckStage) => {
    // The batch being submitted keeps the stages it was quoted with.
    if (sending.current) return;
    setError("");
    setStages((prev) =>
      prev.includes(stage) ? prev.filter((s) => s !== stage) : [...prev, stage],
    );
  };

  const confirm = async () => {
    if ((!data && !replay && !recover) || sending.current) return;
    sending.current = true;
    setSubmitting(true);
    busyChange.current?.(true);
    setError("");
    try {
      let receipt: BatchReceipt, expectedRevision: number | null;
      if (recover && legacy) {
        expectedRevision = legacy.expected_revision;
        receipt = await readClaimedReceipt(selection, legacy.uid, expectedRevision ?? revision);
      } else {
        const body = replay ?? quotedBatch(selection, data!);
        receipt = await submitCanvasBatch(selection, body);
        expectedRevision = body.expected_revision;
      }
      try {
        await onSubmitted(receipt, expectedRevision);
      } catch {
        // Batch submission already succeeded on the server; close cleanly so the user does not double-submit.
      }
      onClose();
    } catch (e) {
      if (recover && legacy && e instanceof ApiError && e.code === "batch_receipt_incomplete")
        setIncomplete({ key: quoteKey, uid: legacy.uid });
      if (replay && e instanceof ApiError && e.code === "batch_receipt_incomplete" && !pendingBatch(selection))
        setIncomplete({ key: quoteKey, uid: replay.uid });
      if (replay?.retry_of && e instanceof ApiError && e.code === "batch_precheck_required")
        setIncomplete({ key: quoteKey, uid: replay.retry_of });
      if (replay && !replay.retry_of && !pendingBatch(selection)) releasedUid.current = replay.uid;
      setError((e as Error).message);
      setQuote(null);
      setAttempt(n => n + 1);
    } finally {
      sending.current = false;
      setSubmitting(false);
      busyChange.current?.(false);
    }
  };

  const [syncing, setSyncing] = useState(false);
  const sync = async () => {
    if (!onSync || syncing) return;
    setSyncing(true);
    setError("");
    try {
      await onSync();
      setAttempt((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSyncing(false);
    }
  };
  const checking = loading || (!data && !quoteError && stages.length > 0);

  const canSubmit = !submitting && (!!recover || !!replay || (
    !!data?.precheck_token && !checking && data.summary.runnable > 0 &&
    data.summary.sufficient && !data.summary.budget_blocked && !data.stale_revision
  ));

  return (
    <div className="fm-precheck" aria-label={title}>
      <div className="fm-precheck-stages" role="group" aria-label="选择执行阶段">
        <span>勾选重跑环节：</span>
        {STAGE_LABELS.map((s) => (
          <label key={s.id} className="fm-precheck-stage-pill">
            <input
              type="checkbox"
              checked={stages.includes(s.id)}
              disabled={submitting || !!replay || !!recover || !!retryUid}
              onChange={() => toggleStage(s.id)}
            />
            <span>{s.label}</span>
          </label>
        ))}
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {quoteError && !checking && (
        <p className="error fm-precheck-action" role="alert">
          <span>{quoteError}，这组环节还没有报价，暂不能提交。</span>
          <button
            type="button"
            className="secondary"
            onClick={() => { if (!requestedUid || requestedUid === retryUid) setIncomplete(null); setAttempt((n) => n + 1); }}
          >
            重新检查
          </button>
        </p>
      )}

      {recover ? (
        <p className="fm-precheck-warning" role="status">
          {legacy?.status === "completed" ? "上次提交已受理，可查看原回执。" : "可查看上次提交中已受理任务的原回执。"}
        </p>
      ) : replay ? (
        <p className="fm-precheck-warning" role="status">
          上次提交的回执待确认。重试将沿用已确认的 {replay.expected_total_credits} 积分报价。
        </p>
      ) : !stages.length ? (
        <p className="fm-precheck-empty" role="status">
          至少勾选一个环节，才能计算需要冻结的积分。
        </p>
      ) : checking ? (
        <p className="fm-precheck-loading">正在检查节点状态与积分预算…</p>
      ) : data ? (
        <>
          {data.retry_of && <p className="fm-precheck-warning" role="status">本次报价仅包含尚未受理的任务。确认后将结束原提交，并按此报价创建新提交。</p>}
          <div className="fm-precheck-summary">
            <div>
              <span className="fm-dot-ready">就绪 {data.summary.ready}</span>
              <span className="fm-dot-warn">提醒 {data.summary.warning}</span>
              <span className="fm-dot-block">阻塞 {data.summary.blocked}</span>
            </div>
            <div className="fm-precheck-credits">
              <span>
                预计冻结：<strong>{(data.summary.exact_total_credits ?? data.summary.total_credits)}</strong> 积分
              </span>
              <span
                className={data.summary.sufficient ? "" : "fm-credits-short"}
              >
                可用余额：{(data.summary.exact_available_credits ?? data.summary.available_credits)} 积分
              </span>
            </div>
          </div>

          {!data.summary.sufficient && (
            <p className="error fm-precheck-action" role="alert">
              <span>
                当前工作区可用积分不足（需 {(data.summary.exact_total_credits ?? data.summary.total_credits)}，当前{" "}
                {(data.summary.exact_available_credits ?? data.summary.available_credits)}），请先充值或减少选中镜头。
              </span>
              {onRecharge && (
                <button type="button" className="secondary" onClick={onRecharge}>
                  去充值
                </button>
              )}
            </p>
          )}
          {data.summary.budget_blocked &&
            (data.summary.budget_blocks ?? []).map((msg, idx) => (
              <p key={idx} className="error" role="alert">
                {msg}
              </p>
            ))}
          {!data.summary.budget_blocked &&
            (data.summary.budget_warnings ?? []).map((msg, idx) => (
              <p key={idx} className="fm-precheck-warning" role="status">
                {msg}
              </p>
            ))}
          {data.stale_revision && (
            <p className="error fm-precheck-action" role="alert">
              <span>画布刚有新的修改，预检需要基于最新版本。</span>
              {onSync && (
                <button
                  type="button"
                  className="secondary"
                  disabled={syncing}
                  aria-busy={syncing}
                  onClick={() => void sync()}
                >
                  {syncing ? "正在同步…" : "同步并重新检查"}
                </button>
              )}
            </p>
          )}

          <div className="fm-precheck-list">
            {data.items.length === 0 ? (
              <p className="fm-precheck-empty">
                所选节点与当前勾选的阶段无匹配任务。
              </p>
            ) : (
              data.items.map((item) => (
                <div
                  key={`${item.node_id}:${item.stage}:${item.line_id ?? ""}`}
                  className={`fm-precheck-row status-${item.status}`}
                >
                  <span className="fm-precheck-icon">
                    {item.status === "ready" ? (
                      <CheckCircle2 size={15} />
                    ) : item.status === "warning" ? (
                      <AlertTriangle size={15} />
                    ) : (
                      <ShieldAlert size={15} />
                    )}
                  </span>
                  <div className="fm-precheck-info">
                    <strong>
                      {item.title}{" "}
                      <small>
                        [{STAGE_LABELS.find((s) => s.id === item.stage)?.label}]
                        {item.model ? ` · ${item.model}` : ""}
                      </small>
                    </strong>
                    {item.issues.length > 0 && (
                      <p>{item.issues.join("；")}</p>
                    )}
                  </div>
                  <span className="fm-precheck-cost">
                    {item.status === "blocked" ? "跳过" : `${item.exact_credits ?? item.credits} 积分`}
                  </span>
                </div>
              ))
            )}
          </div>
        </>
      ) : null}

      <div className="dialog-actions">
        <button
          type="button"
          className="secondary"
          disabled={submitting}
          onClick={dismiss}
        >
          取消
        </button>
        <button
          type="button"
          className="primary"
          disabled={!canSubmit}
          onClick={() => void confirm()}
        >
          <Play size={15} />
          {submitting
            ? "提交中…"
            : recover ? (legacy?.status === "completed" ? "查看原回执" : "恢复原回执") : replay ? "重试原提交" : data
              ? `确认冻结 ${(data.summary.exact_total_credits ?? data.summary.total_credits)} 积分并提交 (${data.summary.runnable} 项)`
              : "确认提交"}
        </button>
      </div>
    </div>
  );
}
