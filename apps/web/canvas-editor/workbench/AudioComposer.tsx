import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ArrowUp, RefreshCw, Upload } from "lucide-react";
import { normalizeForm, type Value } from "@fumiao/plugin-sdk/model-form";
import { pythonStrip } from "@fumiao/plugin-sdk/python-values.js";
import { promptLimit, quoteLegacyModel } from "../../studio/state";
import type { CanvasNode, Job, Studio } from "../types";
import { ApiError } from "../../workspace-api";
import { api } from "../api";

type AudioRun = {
  uid: string;
  expected_revision: number;
  price_revision: number;
  max_charge: string;
};
type PendingAudioRun = AudioRun & { acceptedJob?: number };
const audioPromptLimit = promptLimit({ kind: "audio" });

export function canvasAudioModels(studio: Studio) {
  const access = studio.model_access ?? studio.model_policy.enabled;
  return Object.entries(studio.model_catalog).filter(
    ([id, model]) =>
      model.kind === "audio" && !model.hidden && access[id] === true,
  );
}
export function AudioComposer({
  node,
  studio,
  project,
  run,
  edit,
  editVersion,
  revision,
  flush,
  refresh,
  pick,
  style,
  linkedText,
}: {
  node: CanvasNode;
  studio: Studio;
  project: string;
  run?: Job;
  edit(p: Partial<CanvasNode>): void;
  editVersion: { readonly current: number };
  revision: { readonly current: number };
  flush(): Promise<number>;
  refresh(): Promise<Job[]>;
  pick(): void;
  style: React.CSSProperties;
  linkedText: string[];
}) {
  const models = canvasAudioModels(studio);
  const model = node.params.model;
  const storageKey = `fm-canvas-audio-${studio.me.id}-${studio.workspace_id}-${project}-${node.id}`;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [pending, setPending] = useState<PendingAudioRun | null>(() => {
    try {
      return JSON.parse(localStorage.getItem(storageKey) ?? "null");
    } catch {
      return null;
    }
  });
  const lock = useRef(false);
  const form = studio.model_forms?.[model];
  const values = Object.fromEntries(Object.entries(node.extra_params ?? {}).filter(
    (entry): entry is [string, Value] => ["string", "number", "boolean"].includes(typeof entry[1]),
  ));
  const quote = quoteLegacyModel(studio, model, form ? normalizeForm(form, values) : values);
  const available = models.some(([id]) => id === model);
  const prompt = [...linkedText, node.prompt].map(pythonStrip).filter(Boolean).join("\n\n");
  const promptSize = [...prompt].length;
  const promptTooLong = promptSize > audioPromptLimit;
  const progressId = useId();
  const acceptedJob = pending?.acceptedJob;
  const canSubmit = !busy && (
    acceptedJob !== undefined ||
    (!["queued", "running"].includes(run?.status ?? "") && (
      pending !== null || (quote.allowed && available && promptSize > 0 && !promptTooLong)
    ))
  );

  // A fresh audio node starts on the first available voice model instead of an
  // empty choice; a model that was picked before (even if disabled) is kept.
  const firstModel = models[0]?.[0];
  useEffect(() => {
    if (!node.params.model && firstModel)
      edit({ params: { ...node.params, model: firstModel }, extra_params: null });
    // Only for the node as it opens.
  }, [node.id, firstModel]);
  const blockedReason = busy
    ? "正在提交"
    : !available
      ? "先选择音频模型"
      : promptSize === 0
        ? "先输入台词"
        : promptTooLong
          ? "台词超出字数限制"
          : !quote.allowed
            ? quote.label || "当前积分不足"
            : undefined;

  const remember = useCallback((request: PendingAudioRun | null) => {
    setPending(request);
    try {
      if (request) localStorage.setItem(storageKey, JSON.stringify(request));
      else localStorage.removeItem(storageKey);
    } catch {}
  }, [storageKey]);

  useEffect(() => {
    if (acceptedJob !== undefined && run?.id === acceptedJob) {
      remember(null);
      setError("");
    }
  }, [acceptedJob, run?.id, remember]);

  async function submit() {
    if (lock.current || !canSubmit) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const confirmedEdit = editVersion.current;
    let request = pending;
    try {
      if (!request) {
        const savedRevision = await flush();
        if (editVersion.current !== confirmedEdit || revision.current !== savedRevision)
          throw new Error("画布已更新，请重新核对节点和报价");
        request = {
          uid: crypto.randomUUID(),
          expected_revision: savedRevision,
          price_revision: studio.pricing.revision,
          max_charge: String(quote.amount),
        };
        remember(request);
      }
      if (request.acceptedJob === undefined) {
        const accepted = await api<{ id?: number }>(
          "/api/canvases/" + project + "/nodes/" + node.id + "/runs",
          request,
        );
        if (typeof accepted.id !== "number" || !Number.isSafeInteger(accepted.id) || accepted.id <= 0)
          throw new Error("音频任务回执不完整，请重试确认");
        request = { ...request, acceptedJob: accepted.id };
        remember(request);
        if (editVersion.current === confirmedEdit && revision.current === request.expected_revision)
          edit({ active_job: null, use_media: false });
      }
      const jobId = request.acceptedJob;
      if (!(await refresh()).some((job) => job.id === jobId))
        throw new Error("还未加载到音频任务");
      remember(null);
    } catch (e) {
      if (request?.acceptedJob !== undefined) {
        setError("音频已提交，重新加载任务以查看进度");
      } else {
        setError((e as Error).message);
      }
      if (request?.acceptedJob === undefined && e instanceof ApiError &&
          e.status < 500 && ![408, 425, 429].includes(e.status))
        remember(null);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      className="node-composer wb-audio"
      style={style}
      aria-label="音频生成器"
    >
      <textarea
        aria-label="音频提示词"
        aria-describedby={progressId}
        aria-invalid={promptTooLong}
        maxLength={12000}
        placeholder="输入台词或描述想生成的声音"
        value={node.prompt}
        disabled={busy}
        onChange={(e) => edit({ prompt: e.target.value })}
      />
      <p id={progressId}>
        {promptTooLong && "音频台词超出字数限制。"}
        {linkedText.length ? "连接文字与台词合计 " : "台词 "}
        {promptSize} / {audioPromptLimit} 字
      </p>
      <div className="wb-actions">
        <button onClick={pick} disabled={busy}>
          <Upload />
          选择音频
        </button>
        <select
          aria-label="音频模型"
          value={model}
          disabled={busy}
          onChange={(e) =>
            edit({
              params: { ...node.params, model: e.target.value },
              extra_params: null,
            })
          }
        >
          <option value="">选择模型</option>
          {models.map(([id, s]) => (
            <option key={id} value={id}>
              {s.label || id}
            </option>
          ))}
        </select>
        <span role="status">
          {acceptedJob !== undefined
            ? `音频任务 #${acceptedJob} 已提交`
            : pending ? `上次报价 ${pending.max_charge} 积分` : available ? quote.label : ""}
        </span>
        <button
          className="wb-send"
          aria-label={acceptedJob !== undefined
            ? "重新加载音频任务"
            : pending ? "重试上次音频提交" : "生成音频"}
          disabled={!canSubmit}
          title={!canSubmit ? blockedReason : undefined}
          onClick={() => void submit()}
        >
          {acceptedJob !== undefined ? <RefreshCw /> : <ArrowUp />}
        </button>
      </div>
      {(error || run?.status === "failed") && (
        <p role="alert">{error || run?.note}</p>
      )}
    </section>
  );
}
