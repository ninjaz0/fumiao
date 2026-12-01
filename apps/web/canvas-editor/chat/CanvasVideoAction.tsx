import { useEffect, useRef, useState } from "react";
import { type CanvasAssistantAction } from "@fumiao/web-compat/canvas-assistant.js";
import { DirectVideo } from "../../app/media-playback";
import type { Job, PrecheckResponse } from "../types";
import { chatRequest } from "./ChatWorkspace";

export function CanvasVideoAction({
  action,
  workspace,
  userId,
  runs,
  onRetry,
}: {
  action: CanvasAssistantAction;
  workspace: number;
  userId: number;
  runs?: ReadonlyMap<number, Job>;
  onRetry: (uid: string) => Promise<number>;
}) {
  const video = action.video!;
  const path = "/api/canvases/" + action.project;
  const [revision, setRevision] = useState(action.revision);
  const [attempt, setAttempt] = useState(0);
  const [quote, setQuote] = useState<PrecheckResponse | null>(null);
  const [job, setJob] = useState<number>();
  const [error, setError] = useState("");
  const [unsubmitted, setUnsubmitted] = useState<{ uid: string; reason: string }>();
  const [submitting, setSubmitting] = useState(false);
  const busy = useRef(false);
  const submitted = video.job || job;
  const retryReason = unsubmitted?.uid === video.uid ? unsubmitted.reason : video.retryReason;
  useEffect(() => {
    if (submitted || userId !== video.owner) return;
    let active = true;
    setQuote(null);
    setError("");
    if (retryReason) return;
    void chatRequest<PrecheckResponse>(workspace, path + "/batch-precheck", {
      expected_revision: revision,
      node_ids: [video.node],
      stages: ["video"],
    }).then(
      (r) => {
        if (active) setQuote(r);
      },
      (e) => {
        if (active) setError(e.message);
      },
    );
    return () => {
      active = false;
    };
  }, [
    workspace,
    path,
    video.node,
    video.owner,
    video.uid,
    retryReason,
    userId,
    revision,
    attempt,
    submitted,
  ]);
  if (submitted) {
    const run = runs?.get(submitted);
    if (run?.status === "done" && run.result)
      return (
        <section
          className="fm-agent-video"
          aria-label={video.title + " · 成片"}
        >
          <p role="status">
            {video.title} · 视频已生成 #{submitted}
          </p>
          <DirectVideo
            controls
            playsInline
            preload="metadata"
            source={"/media/" + run.result}
            aria-label={video.title + "的视频"}
          />
        </section>
      );
    return (
      <p className="fm-chat-notice" role="status">
        {video.title} ·{" "}
        {run?.status === "failed"
          ? "视频生成失败"
          : run?.status === "cancelled"
            ? "视频任务已取消"
            : "已提交视频任务"}{" "}
        #{submitted}
        {run?.status === "failed" && run.note && " · " + run.note}
      </p>
    );
  }
  if (userId !== video.owner) return <p>{video.title} · 等待发起人生成视频</p>;
  const submit = async () => {
    if (!quote || busy.current || retryReason) return;
    busy.current = true;
    setSubmitting(true);
    setError("");
    try {
      const result = await chatRequest<{
        submitted: { job_id: number }[];
        skipped: { reason: string }[];
      }>(workspace, path + "/batch-runs", {
        uid: video.uid,
        expected_revision: revision,
        price_revision: quote.price_revision,
        precheck_token: quote.precheck_token,
        expected_total_credits:
          quote.summary.exact_total_credits ?? quote.summary.total_credits,
        node_ids: [video.node],
        stages: ["video"],
      });
      if (!result.submitted.length) {
        setUnsubmitted({ uid: video.uid, reason: result.skipped[0]?.reason || "视频未提交" });
        return;
      }
      setJob(result.submitted[0].job_id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  };
  const requote = async () => {
    if (busy.current) return;
    if (quote?.stale_revision) setRevision(quote.revision);
    if (retryReason) {
      busy.current = true;
      setSubmitting(true);
      setError("");
      try {
        setRevision(await onRetry(video.uid));
      } catch (e) {
        setError((e as Error).message);
        return;
      } finally {
        busy.current = false;
        setSubmitting(false);
      }
    }
    setAttempt(n => n + 1);
  };
  const summary = quote?.summary;
  const issue =
    error || retryReason ||
    (quote?.stale_revision
      ? "画布已更新，请重新报价"
      : summary?.budget_blocked
        ? "已超过工作区预算"
        : summary && !summary.sufficient
          ? "工作区积分不足"
          : summary && !summary.runnable
            ? quote?.items[0]?.issues.join("，") || "当前镜头无法生成视频"
            : "");
  return (
    <section
      className="fm-agent-video"
      aria-label={video.title + " · 生成视频"}
    >
      <strong>{video.title}</strong>
      {issue ? (
        <>
          <p role="status">{issue}</p>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void requote()}
          >
            重新报价
          </button>
        </>
      ) : (
        <button
          type="button"
          className="fm-chat-primary"
          disabled={!quote || submitting}
          onClick={() => void submit()}
        >
          {submitting
            ? "正在提交…"
            : summary
              ? "生成视频 · " +
                (summary.exact_total_credits ?? summary.total_credits) +
                " 积分"
              : "正在获取视频报价…"}
        </button>
      )}
    </section>
  );
}
