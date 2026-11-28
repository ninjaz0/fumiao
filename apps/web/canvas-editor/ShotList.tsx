import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  Clapperboard,
  Crosshair,
  Download,
  FileText,
  Link2,
  ListVideo,
  Mic,
  Play,
  X,
} from "lucide-react";
import { reducedMotion, reducedMotionQuery, scrollMotion } from "../app/motion";
import { CinematographyPanel } from "./CinematographyPanel";
import { OptionSelect } from "./OptionSelect";
import { VideoThumb } from "./VideoThumb";
import {
  GENERATION_MODE_OPTIONS,
  countActiveCinematography,
} from "./composer-options";
import type {
  CanvasGenerationMode,
  CanvasNode,
  CinematographySpec,
  NextShotContinuation,
  ShotLinkedText,
} from "./types";

export type Shot = {
  id: string;
  title: string;
  media: string | null;
  seconds: number;
  adopted: number | null;
  status: string;
  state?: string;
  prompt?: string;
  linked?: ShotLinkedText[];
  voice?: boolean;
  generation_mode?: CanvasGenerationMode;
  cinematography?: CinematographySpec | null;
  tailContinuation?: NextShotContinuation | null;
};

function shotStatus(shot: Shot) {
  if (shot.adopted && shot.media) return { label: `已采用 #${shot.adopted}`, tone: "done" };
  if (shot.media) return { label: "当前视频", tone: "done" };
  const tone =
    shot.state === "queued" || shot.state === "running"
      ? "busy"
      : shot.state === "failed"
        ? "failed"
        : "idle";
  return { label: shot.status, tone };
}

const formatSeconds = (seconds: number) => Math.round(seconds * 10) / 10;

export function ShotList({
  shots,
  activeId = null,
  onMove,
  onRemove,
  onSelect,
  onExport,
  onInheritTailFrame,
  onEditShot,
  onBatchPrecheck,
  renderNarration,
  composition,
  docked = false,
}: {
  shots: Shot[];
  activeId?: string | null;
  onMove: (id: string, offset: number) => void;
  onRemove: (id: string) => void;
  onSelect: (id: string) => void;
  onExport: () => Promise<void>;
  onInheritTailFrame?: (id: string) => Promise<void>;
  onEditShot?: (id: string, patch: Partial<CanvasNode>) => void;
  onBatchPrecheck?: (nodeIds: string[]) => void;
  renderNarration: (shot: Shot) => ReactNode;
  composition: ReactNode;
  docked?: boolean;
}) {
  const [voiceNode, setVoiceNode] = useState<string | null>(null);
  const [cineNode, setCineNode] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [exporting, setExporting] = useState(false);
  const [tailBusy, setTailBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const moveFeedback = useRef<{
    rows: { row: HTMLElement; top: number }[];
    focus: HTMLButtonElement | null;
  } | null>(null);
  useEffect(() => {
    const preference = matchMedia(reducedMotionQuery);
    const sync = ({ matches }: MediaQueryListEvent) => {
      if (!matches) return;
      for (const move of list.current?.getAnimations({ subtree: true }) ?? []) {
        if (move.id === "shot-reorder") move.cancel();
      }
    };
    preference.addEventListener("change", sync);
    return () => preference.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!activeId) return;
    const row = Array.from(
      list.current?.querySelectorAll<HTMLElement>("[data-shot-id]") ?? [],
    ).find((item) => item.dataset.shotId === activeId);
    if (!row || row.contains(document.activeElement)) return;
    row.scrollIntoView({ block: "nearest", behavior: scrollMotion() });
  }, [activeId]);

  function move(event: MouseEvent<HTMLButtonElement>, id: string, offset: number) {
    const button = event.currentTarget;
    const row = button.closest("li");
    const neighbor = offset < 0 ? row?.previousElementSibling : row?.nextElementSibling;
    const rows = reducedMotion()
      ? []
      : [row, neighbor]
          .filter((item): item is HTMLElement => item instanceof HTMLElement)
          .map((item) => ({ row: item, top: item.getBoundingClientRect().top }));
    moveFeedback.current = { rows, focus: document.activeElement === button ? button : null };
    onMove(id, offset);
  }

  useLayoutEffect(() => {
    const moved = moveFeedback.current;
    if (!moved) return;
    moveFeedback.current = null;
    const button = moved.focus;
    if (button?.isConnected && (button.disabled || document.activeElement !== button)) {
      const target = button.disabled
        ? button.closest("li")?.querySelector<HTMLElement>(".shot-link, .fm-shot-title-input")
        : button;
      target?.focus({ preventScroll: true });
    }
    if (reducedMotion()) return;
    for (const { row, top } of moved.rows) {
      if (!row.isConnected) continue;
      for (const animation of row.getAnimations()) {
        if (animation.id === "shot-reorder") animation.cancel();
      }
      const distance = top - row.getBoundingClientRect().top;
      if (!distance) continue;
      const style = getComputedStyle(row);
      const timing = style.getPropertyValue("--motion-enter").trim();
      const duration = Number.parseFloat(timing) * (timing.endsWith("ms") ? 1 : 1000);
      if (!(duration > 0)) continue;
      row.animate([{ translate: `0 ${distance}px` }, { translate: "none" }], {
        id: "shot-reorder",
        duration,
        easing: style.getPropertyValue("--motion-ease").trim(),
      });
    }
  }, [shots]);

  const ready = shots.filter((s) => s.media).length;
  const allReady = !!shots.length && ready === shots.length;
  const totalSeconds = formatSeconds(shots.reduce((t, s) => t + s.seconds, 0));

  const toggleCheck = (id: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const selectedIds = shots.map((s) => s.id).filter((id) => checked.has(id));
  const allChecked = !!shots.length && selectedIds.length === shots.length;

  return (
    <div className={"shot-editor" + (docked ? " fm-shot-docked" : "")}>
      {shots.length ? (
        <div className="shot-summary">
          <div className="fm-shot-progress">
            <span className="fm-number">
              {ready} / {shots.length} 个镜头已有视频 · 约 {totalSeconds} 秒
            </span>
            <span className="fm-shot-progress-track" aria-hidden="true">
              <span style={{ width: `${(ready / shots.length) * 100}%` }} />
            </span>
          </div>
          <div className="fm-shot-summary-actions">
            {onBatchPrecheck && (
              <label className="fm-shot-check-all">
                <input
                  type="checkbox"
                  aria-label="全选镜头"
                  checked={allChecked}
                  ref={(input) => {
                    if (input) input.indeterminate = !allChecked && selectedIds.length > 0;
                  }}
                  onChange={() =>
                    setChecked(allChecked ? new Set() : new Set(shots.map((s) => s.id)))
                  }
                />
                全选
              </label>
            )}
            {onBatchPrecheck && (
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  onBatchPrecheck(
                    selectedIds.length ? selectedIds : shots.map((s) => s.id),
                  )
                }
              >
                <Play size={14} />
                {selectedIds.length
                  ? `预检已选 (${selectedIds.length})`
                  : "全部分镜预检"}
              </button>
            )}
            <button
              type="button"
              className="secondary"
              disabled={!allReady || exporting}
              title={allReady ? undefined : "全部镜头生成视频后可导出"}
              onClick={async () => {
                setExporting(true);
                setError("");
                try {
                  await onExport();
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setExporting(false);
                }
              }}
            >
              <Download size={15} />
              {exporting ? "准备中…" : "导出全画布镜头包"}
            </button>
          </div>
        </div>
      ) : (
        <div className="fm-shot-empty" role="status">
          <ListVideo size={22} strokeWidth={1.6} aria-hidden="true" />
          <strong>还没有镜头</strong>
          <span>选中视频节点，加入镜头列表开始编排。</span>
        </div>
      )}

      {!!shots.length && (
        <ol className="shot-list" ref={list}>
          {shots.map((shot, index) => {
            const status = shotStatus(shot);
            const cineCount = countActiveCinematography(shot.cinematography);
            const linked = shot.linked ?? [];
            const isActive = activeId === shot.id;
            const meta = (
              <span className="fm-shot-meta">
                <span className={"fm-shot-status is-" + status.tone}>{status.label}</span>
                <span className="fm-number">{formatSeconds(shot.seconds)} 秒</span>
              </span>
            );
            return (
              <li
                key={shot.id}
                className={"fm-shot-row" + (isActive ? " is-active" : "")}
                data-shot-id={shot.id}
                aria-current={isActive || undefined}
              >
                <div className="fm-shot-top">
                  {onBatchPrecheck && (
                    <input
                      type="checkbox"
                      className="fm-shot-check"
                      aria-label={`勾选镜头 ${index + 1}`}
                      checked={checked.has(shot.id)}
                      onChange={() => toggleCheck(shot.id)}
                    />
                  )}
                  <span className="fm-shot-thumb" aria-hidden="true">
                    {shot.media && <VideoThumb mediaId={shot.media} />}
                    <span className="shot-index fm-number">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                  </span>
                  {onEditShot ? (
                    <div className="fm-shot-inline">
                      <input
                        className="fm-shot-title-input"
                        aria-label={`镜头 ${index + 1} 标题`}
                        value={shot.title}
                        maxLength={80}
                        placeholder="未命名镜头"
                        onChange={(e) =>
                          onEditShot(shot.id, { title: e.target.value })
                        }
                      />
                      <div className="fm-shot-meta-row">
                        {meta}
                        <span className="fm-shot-mode">
                          <span className="fm-shot-mode-label">分镜链路</span>
                          <OptionSelect
                            ariaLabel={`镜头 ${index + 1} 分镜链路`}
                            value={shot.generation_mode ?? "first_last_frame"}
                            options={GENERATION_MODE_OPTIONS}
                            onChange={(mode) =>
                              onEditShot(shot.id, {
                                generation_mode: mode,
                              })
                            }
                          />
                        </span>
                      </div>
                    </div>
                  ) : (
                    <button
                      className="shot-link"
                      onClick={() => onSelect(shot.id)}
                    >
                      <strong>{shot.title || "未命名镜头"}</strong>
                      {meta}
                    </button>
                  )}
                  <div className="shot-actions">
                    <span className="fm-shot-tools">
                      {onEditShot && (
                        <button
                          type="button"
                          className="icon-button"
                          title="定位画布节点"
                          aria-label={`定位镜头 ${index + 1}`}
                          onClick={() => onSelect(shot.id)}
                        >
                          <Crosshair size={16} />
                        </button>
                      )}
                      {onEditShot && (
                        <button
                          type="button"
                          className={
                            "icon-button" + (cineNode === shot.id ? " active" : "")
                          }
                          data-filled={cineCount > 0 || undefined}
                          title={
                            cineCount > 0
                              ? `导演镜头参数（已选 ${cineCount} 项）`
                              : "导演镜头参数"
                          }
                          aria-label={`镜头 ${index + 1} 导演参数`}
                          aria-expanded={cineNode === shot.id}
                          onClick={() =>
                            setCineNode(cineNode === shot.id ? null : shot.id)
                          }
                        >
                          <Clapperboard size={16} />
                          {cineCount > 0 && (
                            <span className="fm-shot-action-badge fm-number" aria-hidden="true">
                              {cineCount}
                            </span>
                          )}
                        </button>
                      )}
                      <button
                        className={
                          "icon-button" + (voiceNode === shot.id ? " active" : "")
                        }
                        data-filled={shot.voice || undefined}
                        title={shot.voice ? "旁白与多角色对白（已填写）" : "旁白与多角色对白"}
                        aria-label={`镜头 ${index + 1} 的旁白`}
                        aria-expanded={voiceNode === shot.id}
                        onClick={() =>
                          setVoiceNode(voiceNode === shot.id ? null : shot.id)
                        }
                      >
                        <Mic size={16} />
                        {shot.voice && <span className="fm-shot-action-dot" aria-hidden="true" />}
                      </button>
                      {onInheritTailFrame &&
                        shot.media &&
                        shot.tailContinuation !== null && (
                          <button
                            type="button"
                            className="icon-button"
                            title={
                              shot.tailContinuation?.shotTitle ||
                              "抽取尾帧续接下一镜"
                            }
                            aria-label={
                              shot.tailContinuation
                                ? `镜头 ${index + 1} 尾帧续接（${shot.tailContinuation.label}）`
                                : `镜头 ${index + 1} 尾帧续接`
                            }
                            disabled={tailBusy === shot.id || exporting}
                            onClick={async () => {
                              setTailBusy(shot.id);
                              setError("");
                              try {
                                await onInheritTailFrame(shot.id);
                              } catch (e) {
                                setError((e as Error).message);
                              } finally {
                                setTailBusy(null);
                              }
                            }}
                          >
                            <Link2 size={16} />
                          </button>
                        )}
                    </span>
                    <span className="fm-shot-order">
                      <button
                        className="icon-button"
                        title="上移"
                        aria-label={`上移镜头 ${index + 1}`}
                        disabled={index === 0 || exporting}
                        onClick={(event) => move(event, shot.id, -1)}
                      >
                        <ArrowUp size={16} />
                      </button>
                      <button
                        className="icon-button"
                        title="下移"
                        aria-label={`下移镜头 ${index + 1}`}
                        disabled={index === shots.length - 1 || exporting}
                        onClick={(event) => move(event, shot.id, 1)}
                      >
                        <ArrowDown size={16} />
                      </button>
                      <button
                        className="icon-button fm-shot-remove"
                        title="从列表移除"
                        aria-label={`移除镜头 ${index + 1}`}
                        disabled={exporting}
                        onClick={() => onRemove(shot.id)}
                      >
                        <X size={16} />
                      </button>
                    </span>
                  </div>
                </div>

                {onEditShot && (
                  <div className="fm-shot-live-fields">
                    {linked.length > 0 && (
                      <div className="fm-shot-linked">
                        <div className="fm-shot-linked-head">
                          <FileText size={12} aria-hidden="true" />
                          <span>关联文本</span>
                          {linked.map((source) => (
                            <button
                              key={source.edgeId}
                              type="button"
                              className="fm-shot-linked-source"
                              title="在画布中查看关联节点"
                              aria-label={`定位关联文本 ${source.title || "未命名文本"}`}
                              onClick={() => onSelect(source.nodeId)}
                            >
                              {source.title || "未命名文本"}
                            </button>
                          ))}
                        </div>
                        <p>{linked.map((source) => source.text).join("\n\n")}</p>
                      </div>
                    )}
                    <textarea
                      rows={2}
                      maxLength={12000}
                      aria-label={`镜头 ${index + 1} 提示词`}
                      placeholder={
                        linked.length
                          ? "补充本镜提示词（追加在关联文本之后，可留空）…"
                          : "直接编辑本镜提示词，实时同步画布节点…"
                      }
                      value={shot.prompt ?? ""}
                      onChange={(e) =>
                        onEditShot(shot.id, { prompt: e.target.value })
                      }
                    />
                  </div>
                )}

                {cineNode === shot.id && onEditShot && (
                  <CinematographyPanel
                    compact
                    value={shot.cinematography}
                    onChange={(cinematography) =>
                      onEditShot(shot.id, { cinematography })
                    }
                    onClose={() => setCineNode(null)}
                  />
                )}

                {voiceNode === shot.id && renderNarration(shot)}
              </li>
            );
          })}
        </ol>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {composition}
    </div>
  );
}
