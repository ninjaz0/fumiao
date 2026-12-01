import { useRef, useState } from "react";
import { Camera, Diamond, Plus, UserRound } from "lucide-react";
import { type Stage } from "@fumiao/web-compat/canvas-workbench";
import { setTrackKey } from "./stage-animation";
export function StageTimeline({
  stage,
  time,
  apply,
  seek,
  notify,
}: {
  stage: Stage;
  time: number;
  apply(s: Stage): void;
  seek(t: number): void;
  notify(s: string): void;
}) {
  const [zoom, setZoom] = useState(1),
    [onlyKeys, setOnlyKeys] = useState(false);
  const [drag, setDrag] = useState<{
    track: string | null;
    from: number;
    to: number;
  } | null>(null);
  const pending = useRef<typeof drag>(null);
  const frames = stage.frames ?? [],
    range = (stage.duration ?? 20) / zoom;
  const change = (id: string | null, t: number, from?: number) => {
    try {
      apply({ ...stage, frames: setTrackKey(stage, id, t, from) });
    } catch (e) {
      notify((e as Error).message);
    }
  };
  const rows = [
    { id: null, name: "机位" },
    ...stage.objects.map((o) => ({ id: o.id, name: o.name })),
  ];
  return (
    <section className="wb-timeline" aria-label="预演轨道">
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
      </div>
      <div className="wb-time-rows">
        {rows.map((row) => {
          const keys = frames.filter(
            (f) =>
              (row.id === null
                ? f.camera !== false
                : f.actors.some((a) => a.id === row.id)) && f.time <= range,
          );
          if (onlyKeys && !keys.length) return null;
          return (
            <div className="wb-track-row" key={row.id ?? "camera"}>
              <span>
                {row.id === null ? <Camera /> : <UserRound />}
                {row.name}
              </span>
              <button
                aria-label={"为" + row.name + "添加关键帧"}
                onClick={() => change(row.id, time)}
              >
                <Plus />
              </button>
              <div
                className="wb-track-strip"
                onClick={(e) => {
                  if (e.target !== e.currentTarget) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  seek(
                    Math.round(
                      Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) *
                        range *
                        10,
                    ) / 10,
                  );
                }}
              >
                <i
                  style={{ left: Math.min(100, (time / range) * 100) + "%" }}
                />
                {keys.map((key) => (
                  <button
                    key={key.time}
                    className="wb-key"
                    aria-label={row.name + " " + key.time + " 秒关键帧"}
                    style={{
                      left:
                        ((drag?.track === row.id && drag?.from === key.time
                          ? drag.to
                          : key.time) /
                          range) *
                          100 +
                        "%",
                    }}
                    onKeyDown={(e) => {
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
                              stage.duration ?? 20,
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
                      const r =
                        e.currentTarget.parentElement!.getBoundingClientRect();
                      pending.current = {
                        ...pending.current,
                        to:
                          Math.round(
                            Math.max(
                              0,
                              Math.min(1, (e.clientX - r.left) / r.width),
                            ) *
                              range *
                              10,
                          ) / 10,
                      };
                      setDrag(pending.current);
                    }}
                    onPointerUp={() => {
                      const p = pending.current;
                      if (p) {
                        if (p.from !== p.to) change(p.track, p.to, p.from);
                        else seek(p.from);
                      }
                      pending.current = null;
                      setDrag(null);
                    }}
                    onPointerCancel={() => {
                      pending.current = null;
                      setDrag(null);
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
    </section>
  );
}
