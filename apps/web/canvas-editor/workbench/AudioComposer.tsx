import { useRef, useState } from "react";
import { ArrowUp, Upload } from "lucide-react";
import type { CanvasNode, Job, Studio } from "../types";
import { useMediaQuote } from "../useMediaQuote";
import { api } from "../api";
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
  flush(): Promise<number>;
  refresh(): Promise<unknown>;
  pick(): void;
  style: React.CSSProperties;
  linked: boolean;
}) {
  const models = canvasAudioModels(studio);
  const model = node.params.model;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const pending = useRef<string | null>(null),
    lock = useRef(false);
  const native = Boolean(
    studio.pricing.published?.some((e) => e.model === model),
  );
  const quote = useMediaQuote(
    native
      ? {
          kind: "audio",
          model,
          params: node.extra_params ?? {},
          refs: [],
          count: 1,
        }
      : null,
    studio.workspace_id,
    studio.pricing.revision,
  );
  const cost =
    quote.authorization?.max_charge ??
    studio.pricing.items.find((i) => i.key === model)?.amount;
  async function submit() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const uid = pending.current ?? crypto.randomUUID();
      pending.current = uid;
      const revision = await flush();
      const result = await api<{ id: number }>(
        "/api/canvases/" + project + "/nodes/" + node.id + "/runs",
        {
          uid,
          expected_revision: revision,
          price_revision: studio.pricing.revision,
          ...quote.authorization,
        },
      );
      pending.current = null;
      edit({ active_job: result.id, use_media: false });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
      if (
        (e as { status?: number }).status &&
        (e as { status: number }).status < 500
      )
        pending.current = null;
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
        onChange={(e) => edit({ prompt: e.target.value })}
      />
      <div className="wb-actions">
        <button onClick={pick}>
          <Upload />
          选择音频
        </button>
        <select
          aria-label="音频模型"
          value={model}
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
        <span>{cost != null ? cost + " 积分" : ""}</span>
        <button
          className="wb-send"
          aria-label="生成音频"
          disabled={
            busy ||
            (!linked && !node.prompt.trim()) ||
            !models.some(([id]) => id === model) ||
            ["queued", "running"].includes(run?.status ?? "") ||
            (native && !quote.authorization)
          }
          onClick={() => void submit()}
        >
          <ArrowUp />
        </button>
      </div>
      {(error || quote.error || run?.status === "failed") && (
        <p role="alert">{error || quote.error || run?.note}</p>
      )}
    </section>
  );
}
