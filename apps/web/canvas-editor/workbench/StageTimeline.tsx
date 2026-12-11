import { useRef, useState } from "react";
import { Camera, Diamond, Plus, Trash2, UserRound } from "lucide-react";
import { stageDuration, type Stage, type StageFrame } from "@fumiao/web-compat/canvas-workbench";
import { removeTrackKey, setTrackKey } from "./stage-animation";
type TrackKey = { track: string | null; time: number };
export function StageTimeline({
  stage,
  time,
  apply,
  seek,
  notify,
  disabled,
}: {
  stage: Stage;
  time: number;
  apply(frames: StageFrame[]): void;
  seek(t: number): void;
  notify(s: string): void;
  disabled: boolean;
}) {
  const [zoom, setZoom] = useState(1),
    [onlyKeys, setOnlyKeys] = useState(false);
  const [drag, setDrag] = useState<{
    track: string | null;
    from: number;
    to: number;
  } | null>(null);
  const [selected, setSelected] = useState<TrackKey | null>(null);
  const pending = useRef<typeof drag>(null);
  const frames = stage.frames ?? [],
    duration = stageDuration(stage);
  const rows = [
    { id: null, name: "机位", locked: false },
    ...stage.objects.map((o) => ({ id: o.id, name: o.name, locked: o.locked })),
  ];
  const keysFor = (id: string | null) => frames.filter((frame) => id === null
    ? frame.camera !== false : frame.actors.some((actor) => actor.id === id));
  const canRemove = selected && keysFor(selected.track).some((key) => key.time === selected.time) &&
    rows.some((row) => row.id === selected.track && !row.locked);
  const choose = (track: string | null, time: number) => {
    seek(time);
    setSelected({ track, time });
  };
  const change = (id: string | null, t: number, from?: number) => {
    try {
      apply(setTrackKey(stage, id, t, from));
      choose(id, t);
    } catch (e) {
      notify((e as Error).message);
    }
  };
  const remove = (track: string | null, time: number) => {
    apply(removeTrackKey(stage, track, time));
    setSelected(null);
  };
  const pointerTime = (clientX: number, strip: HTMLElement) => {
    const r = strip.getBoundingClientRect();
    return Math.min(duration, Math.round(Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * duration * 10) / 10);
  };
  return (
    <section className="wb-timeline" aria-label="预演轨道" inert={disabled}>
      <div className="wb-time-heading">
        <strong>时间轴</strong>
        <label>
          <input
            type="checkbox"
            checked={onlyKeys}
            onChange={(e) => setOnlyKeys(e.target.checked)}
          />
          隐藏空轨道
        </label>
        <label>
          时间轴缩放
          <input
            type="range"
            min="1"
            max="3"
            step=".25"
            value={zoom}
            onChange={(e) => setZoom(+e.target.value)}
          />
        </label>
        <button aria-label="删除选中的关键帧" disabled={!canRemove}
          onClick={() => selected && remove(selected.track, selected.time)}>
          <Trash2 />
        </button>
      </div>
      <div className="wb-time-rows">
        <div style={{ width: `${100 * zoom}%` }}>
        {rows.map((row) => {
          const keys = keysFor(row.id);
          if (onlyKeys && !keys.length) return null;
          return (
            <div className="wb-track-row" key={row.id ?? "camera"}>
              <span>
                {row.id === null ? <Camera /> : <UserRound />}
                {row.name}
              </span>
              <button
                aria-label={"为" + row.name + "添加关键帧"}
                disabled={row.locked}
                onClick={() => change(row.id, time)}
              >
                <Plus />
              </button>
              <div
                className="wb-track-strip"
                onClick={(e) => {
                  if (e.target !== e.currentTarget) return;
                  setSelected(null);
                  seek(pointerTime(e.clientX, e.currentTarget));
                }}
              >
                <i
                  style={{ left: Math.min(100, (time / duration) * 100) + "%" }}
                />
                {keys.map((key) => (
                  <button
                    key={key.time}
                    className="wb-key"
                    aria-label={row.name + " " + Number(key.time.toFixed(2)) + " 秒关键帧"}
                    aria-pressed={selected?.track === row.id && selected.time === key.time}
                    style={{
                      left:
                        ((drag?.track === row.id && drag?.from === key.time
                          ? drag.to
                          : key.time) /
                          duration) *
                          100 +
                        "%",
                    }}
                    onKeyDown={(e) => {
                      if (row.locked) return;
                      if (e.key === "Delete" || e.key === "Backspace") {
                        e.preventDefault();
                        e.stopPropagation();
                        remove(row.id, key.time);
                        return;
                      }
                      if (
                        e.shiftKey &&
                        ["ArrowLeft", "ArrowRight"].includes(e.key)
                      ) {
                        e.preventDefault();
                        e.stopPropagation();
                        change(
                          row.id,
                          Math.max(
                            0,
                            Math.min(
                              duration,
                              Math.round(
                                (key.time +
                                  (e.key === "ArrowLeft" ? -0.1 : 0.1)) *
                                  10,
                              ) / 10,
                            ),
                          ),
                          key.time,
                        );
                      }
                    }}
                    onPointerDown={(e) => {
                      if (row.locked || e.button !== 0 || !e.isPrimary) return;
                      e.preventDefault();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      pending.current = {
                        track: row.id,
                        from: key.time,
                        to: key.time,
                      };
                      setDrag(pending.current);
                    }}
                    onPointerMove={(e) => {
                      if (
                        !pending.current ||
                        !e.currentTarget.hasPointerCapture(e.pointerId)
                      )
                        return;
                      pending.current = {
                        ...pending.current,
                        to: pointerTime(e.clientX, e.currentTarget.parentElement!),
                      };
                      setDrag(pending.current);
                    }}
                    onPointerUp={() => {
                      const p = pending.current;
                      if (p) {
                        if (p.from !== p.to) change(p.track, p.to, p.from);
                        else choose(p.track, p.from);
                      }
                      pending.current = null;
                      setDrag(null);
                    }}
                    onLostPointerCapture={() => {
                      pending.current = null;
                      setDrag(null);
                    }}
                    onClick={(event) => {
                      if (event.detail === 0 || row.locked) choose(row.id, key.time);
                    }}
                  >
                    <Diamond />
                  </button>
                ))}
              </div>
            </div>
          );
        })}
        </div>
      </div>
    </section>
  );
}
