import { useRef, useState } from "react";
import type { TrackItem, SubtitleCue } from "@fumiao/web-compat/canvas-workbench";
import { sequenceLayout } from "./sequence";

type Props = {
  items: TrackItem[];
  subtitles: SubtitleCue[];
  time: number;
  selected: string | null;
  disabled: boolean;
  select(id: string): void;
  seek(time: number): void;
  edit(id: string, patch: Partial<TrackItem>): void;
};
type Drag = {
  id: string;
  x: number;
  at: number;
  start: number;
  duration: number;
  unit: number;
  action: "slide" | "in" | "out";
  pending?: Partial<TrackItem>;
};

export function ClipTimeline({
  items,
  subtitles,
  time,
  selected,
  disabled,
  select,
  seek,
  edit,
}: Props) {
  const drag = useRef<Drag | null>(null);
  const [draft, setDraft] = useState<{
    id: string;
    patch: Partial<TrackItem>;
  } | null>(null);
  const layout = sequenceLayout(
    draft
      ? items.map((i) => (i.id === draft.id ? { ...i, ...draft.patch } : i))
      : items,
  );
  const [scale, setScale] = useState(54);
  const duration = Math.max(layout.duration,...subtitles.map(c=>c.end));
  const total = Math.ceil(Math.max(duration + 2, 10));
  const width = total * scale;
  const labelWidth = 74;
  const snap = (t: number) => Math.round(t * 20) / 20;
  return (
    <section className="wb-clip-timeline" aria-label="多轨时间线">
      <div className="wb-track-scroll">
        <div style={{ minWidth: width + labelWidth }}>
          <div
            className="wb-track-ruler"
            style={{ marginLeft: labelWidth }}
            onPointerDown={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              seek(
                Math.max(
                  0,
                  Math.min(duration, (e.clientX - r.left) / scale),
                ),
              );
            }}
          >
            {Array.from({ length: Math.min(total + 1, 121) }, (_, i) => {
              const step = Math.max(1, Math.ceil(total / 120));
              const t = i * step;
              return (
                t <= total && (
                  <span key={i} style={{ left: t * scale }}>
                    {t}s
                  </span>
                )
              );
            })}
          </div>
          {subtitles.length>0 && <div className="wb-clip-row" data-type="captions">
            <span className="wb-track-label">字幕</span><div className="wb-clip-lane">
              {subtitles.map(c=><button className="wb-timeline-clip" key={c.id} disabled={disabled}
                aria-pressed={selected===c.id} aria-label={"字幕 · "+c.text}
                style={{left:c.start*scale,width:Math.max(6,(c.end-c.start)*scale)}} onClick={()=>{select(c.id);seek(c.start)}}>
                <span>{c.text}</span></button>)}
            </div></div>}
          {(["video", "audio"] as const).map((kind) => {
            const list = layout.clips.filter(
              (c) => (c.item.kind === "audio" ? "audio" : "video") === kind,
            );
            const count = Math.max(1, ...list.map((c) => c.track + 1));
            return Array.from({ length: count }, (_, track) => (
              <div key={kind + track} className="wb-clip-row" data-type={kind}>
                <span className="wb-track-label">
                  {kind === "audio" ? "音频" : "画面"} {track + 1}
                </span>
                <div className="wb-clip-lane">
                  <i className="wb-playhead" style={{ left: time * scale }} />
                  {list
                    .filter((c) => c.track === track)
                    .map(({ item, at }) => (
                      <button
                        key={item.id}
                        type="button"
                        className="wb-timeline-clip"
                        aria-label={
                          item.name +
                          " · " +
                          (kind === "audio" ? "音轨" : "画轨") +
                          " " +
                          (track + 1)
                        }
                        aria-pressed={item.id === selected}
                        disabled={disabled}
                        style={{
                          left: at * scale,
                          width: Math.max(6, item.duration * scale),
                        }}
                        onClick={() => select(item.id)}
                        onPointerDown={(e) => {
                          if (e.button !== 0) return;
                          const action = (e.target as HTMLElement).dataset.trim;
                          select(item.id);
                          e.currentTarget.setPointerCapture(e.pointerId);
                          drag.current = {
                            id: item.id,
                            x: e.clientX,
                            at,
                            start: item.start,
                            duration: item.duration,
                            unit: scale,
                            action:
                              action === "in" || action === "out"
                                ? action
                                : "slide",
                          };
                          setDraft({ id: item.id, patch: {} });
                        }}
                        onPointerMove={(e) => {
                          const d = drag.current;
                          if (
                            !d ||
                            d.id !== item.id ||
                            !e.currentTarget.hasPointerCapture(e.pointerId)
                          )
                            return;
                          const delta = snap((e.clientX - d.x) / d.unit);
                          if (d.action === "slide")
                            d.pending = {
                              at: Math.max(0, Math.min(3600, d.at + delta)),
                            };
                          if (d.action === "out")
                            d.pending = {
                              duration: Math.max(
                                0.1,
                                Math.min(3600, d.duration + delta),
                              ),
                            };
                          if (d.action === "in") {
                            const speed = item.speed ?? 1;
                            const offset = Math.max(
                              -d.at,
                              -d.start / speed,
                              d.duration - 3600,
                              Math.min(
                                d.duration - 0.1,
                                (3600 - d.start) / speed,
                                3600 - d.at,
                                delta,
                              ),
                            );
                            d.pending = {
                              at: d.at + offset,
                              start: d.start + offset * speed,
                              duration: d.duration - offset,
                            };
                          }
                          if (d.pending)
                            setDraft({ id: d.id, patch: d.pending });
                        }}
                        onPointerUp={() => {
                          const d = drag.current;
                          if (d?.pending && d.id === item.id)
                            edit(d.id, d.pending);
                          drag.current = null;
                          setDraft(null);
                        }}
                        onLostPointerCapture={() => {
                          drag.current = null;
                          setDraft(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight")
                            return;
                          e.preventDefault();
                          edit(item.id, {
                            at: Math.max(
                              0,
                              Math.min(
                                3600,
                                snap(
                                  at +
                                    (e.key === "ArrowLeft" ? -1 : 1) *
                                      (e.shiftKey ? 1 : 0.05),
                                ),
                              ),
                            ),
                          });
                        }}
                      >
                        <i data-trim="in" />
                        <span>{item.name}</span>
                        <i data-trim="out" />
                      </button>
                    ))}
                </div>
              </div>
            ));
          })}
        </div>
      </div>
      <label className="wb-track-zoom">
        时间线缩放
        <input
          type="range"
          value={scale}
          min="6"
          max="120"
          disabled={!!draft}
          onChange={(e) => setScale(+e.target.value)}
        />
      </label>
    </section>
  );
}
