import { useRef, useState } from "react";
import { ArrowUp, Upload } from "lucide-react";
import { normalizeForm, type Value } from "@fumiao/plugin-sdk/model-form";
import { quoteLegacyModel } from "../../studio/state";
import type { CanvasNode, Job, Studio } from "../types";
import { api, ApiError } from "../api";

type AudioRun = {
  uid: string;
  expected_revision: number;
  price_revision: number;
  max_charge: string;
};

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
  linked,
}: {
  node: CanvasNode;
  studio: Studio;
  project: string;
  run?: Job;
  edit(p: Partial<CanvasNode>): void;
  editVersion: { readonly current: number };
  revision: { readonly current: number };
  flush(): Promise<number>;
  refresh(): Promise<unknown>;
  pick(): void;
  style: React.CSSProperties;
  linked: boolean;
}) {
  const models = canvasAudioModels(studio);
  const model = node.params.model;
  const storageKey = `fm-canvas-audio-${studio.me.id}-${studio.workspace_id}-${project}-${node.id}`;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [pending, setPending] = useState<AudioRun | null>(() => {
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
  const canSubmit = !busy && !["queued", "running"].includes(run?.status ?? "") &&
    (pending !== null || (quote.allowed && available && (linked || !!node.prompt.trim())));

  function remember(request: AudioRun | null) {
    setPending(request);
    try {
      if (request) localStorage.setItem(storageKey, JSON.stringify(request));
      else localStorage.removeItem(storageKey);
    } catch {}
  }

  async function submit() {
    if (lock.current || !canSubmit) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const confirmedEdit = editVersion.current;
    try {
      let request = pending;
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
      await api("/api/canvases/" + project + "/nodes/" + node.id + "/runs", request);
      remember(null);
      if (editVersion.current === confirmedEdit && revision.current === request.expected_revision)
        edit({ active_job: null, use_media: false });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && e.status < 500 && ![408, 425, 429].includes(e.status))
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
        maxLength={12000}
        placeholder="输入台词或描述想生成的声音"
        value={node.prompt}
        disabled={busy}
        onChange={(e) => edit({ prompt: e.target.value })}
      />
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
          {pending ? `上次报价 ${pending.max_charge} 积分` : available ? quote.label : ""}
        </span>
        <button
          className="wb-send"
          aria-label={pending ? "重试上次音频提交" : "生成音频"}
          disabled={!canSubmit}
          onClick={() => void submit()}
        >
          <ArrowUp />
        </button>
      </div>
      {(error || run?.status === "failed") && (
        <p role="alert">{error || run?.note}</p>
      )}
    </section>
  );
}
