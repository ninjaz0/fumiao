import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { ArrowUpRight, Eraser, MapPin, Minus, Pause, Pencil, Play, SquareDashed, Trash2, Type, X } from "lucide-react";
import { workspaceURL } from "../api";
import { videoClock } from "./VideoFilmstrip";
import {
  boundedPercent, hasMarkShape, markBox, markColors, markLabels, videoEditMarkLimit, videoEditPromptLimit,
  type MarkColor, type MarkPoint, type MarkTool, type VideoEditMark,
} from "./video-mark-geometry";
import "./video-edit-marks.css";

const tools = [
  { kind: "box", Icon: SquareDashed }, { kind: "line", Icon: Minus },
  { kind: "arrow", Icon: ArrowUpRight }, { kind: "text", Icon: Type }, { kind: "pin", Icon: MapPin },
] as const;
const colors = Object.keys(markColors) as MarkColor[];
const limit = (point: MarkPoint) => ({ x: boundedPercent(point.x), y: boundedPercent(point.y) });

function clock(time: number) {
  const centiseconds = Math.round(time * 100);
  return videoClock(centiseconds / 100) + "." + String(centiseconds % 100).padStart(2, "0");
}

function pointerPoint(event: PointerEvent<HTMLButtonElement>) {
  const box = event.currentTarget.getBoundingClientRect();
  return limit({ x: (event.clientX - box.left) * 100 / box.width, y: (event.clientY - box.top) * 100 / box.height });
}

function MarkOverlay({ mark, editing, erase }: {
  mark: VideoEditMark; editing?: boolean; erase?: () => void;
}) {
  const arrowId = useId();
  const color = markColors[mark.color];
  const box = mark.kind === "box" ? markBox(mark.at, mark.to) : undefined;
  const anchor = box ? { x: box.left, y: box.top } : mark.at;
  const position = { "--mark-x": anchor.x + "%", "--mark-y": anchor.y + "%", "--mark-color": color } as CSSProperties;
  const stroke = { stroke: color, strokeWidth: 2, vectorEffect: "non-scaling-stroke" } as const;
  return <div className="wb-video-mark-overlay" aria-label={editing ? undefined : `画面标记 ${mark.number}`} aria-hidden={editing || undefined}
    onClick={erase}>
    {"to" in mark && <svg aria-hidden="true" className="wb-video-mark-geometry">
      {mark.kind === "arrow" && <defs>
        <marker id={arrowId} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M 0 0 L 8 4 L 0 8 Z" fill={color}/>
        </marker>
      </defs>}
      {box ? <rect {...stroke} x={box.left + "%"} y={box.top + "%"} width={(box.right - box.left) + "%"}
        height={(box.bottom - box.top) + "%"} fill={color} fillOpacity=".12"
        className={erase ? "wb-video-mark-erase-shape" : undefined}/>
        : <>
          <line {...stroke} x1={mark.at.x + "%"} y1={mark.at.y + "%"} x2={mark.to.x + "%"} y2={mark.to.y + "%"}
            markerEnd={mark.kind === "arrow" ? `url(#${arrowId})` : undefined}/>
          {erase && <line x1={mark.at.x + "%"} y1={mark.at.y + "%"} x2={mark.to.x + "%"} y2={mark.to.y + "%"}
            className="wb-video-mark-erase-shape" stroke="transparent" strokeWidth="20"/>}
        </>}
    </svg>}
    {erase
      ? <button type="button" className="wb-video-mark-badge wb-video-mark-erase" aria-label={`擦除标记 ${mark.number}`}
          style={position}><X size={15}/></button>
      : <span className={`wb-video-mark-badge${editing ? " editing" : ""}${mark.kind === "text" ? " text" : ""}${anchor.x > 50 ? " align-right" : ""}`}
          style={position}>{mark.number}{mark.kind === "text" && mark.text && <span>{mark.text}</span>}</span>}
  </div>;
}

function Coordinates({ point, end, onChange }: { point: MarkPoint; end?: boolean; onChange(point: MarkPoint): void }) {
  return <>
    <label>{end ? "终点距左（%）" : "距左（%）"}<input type="number" min={0} max={100} step=".1"
      value={point.x} onChange={e => onChange({ ...point, x: boundedPercent(+e.target.value) })}/></label>
    <label>{end ? "终点距顶（%）" : "距顶（%）"}<input type="number" min={0} max={100} step=".1"
      value={point.y} onChange={e => onChange({ ...point, y: boundedPercent(+e.target.value) })}/></label>
  </>;
}

type Props = {
  source: string;
  media: RefObject<HTMLMediaElement | null>;
  duration: number;
  start: number;
  end: number;
  busy: boolean;
  marks: VideoEditMark[];
  setMarks(marks: VideoEditMark[]): void;
  draft: VideoEditMark | null;
  setDraft(mark: VideoEditMark | null): void;
  loaded(video: HTMLVideoElement): void;
  onError(message: string): void;
};

export function VideoEditMarks({ source, media, duration, start, end, busy, marks, setMarks, draft, setDraft, loaded, onError }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const surface = useRef<HTMLButtonElement>(null);
  const toolBar = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; start: MarkPoint; original: VideoEditMark } | null>(null);
  const nextNumber = useRef(1);
  const [size, setSize] = useState({ width: 16, height: 9 });
  const [head, setHead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [seeking, setSeeking] = useState(false);
  const [eraseMode, setEraseMode] = useState(false);
  const [color, setColor] = useState<MarkColor>("红色");
  const draftNumber = draft?.number;
  const full = marks.length >= videoEditMarkLimit;
  const erasing = eraseMode && Boolean(marks.length);
  const bindVideo = useCallback((el: HTMLVideoElement | null) => {
    if (!el) video.current?.pause();
    video.current = el;
    media.current = el;
  }, [media]);
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    if (el.readyState >= HTMLMediaElement.HAVE_METADATA && Number.isFinite(el.duration) && el.duration > 0) {
      if (el.videoWidth && el.videoHeight) setSize({ width: el.videoWidth, height: el.videoHeight });
      loaded(el);
    }
    if (el.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) setReady(true);
    return () => {
      el.pause();
      if (!el.isConnected) {
        el.removeAttribute("src");
        el.load();
      }
    };
  }, [source]);
  useEffect(() => { if (draftNumber) surface.current?.focus({ preventScroll: true }); }, [draftNumber]);
  useEffect(() => {
    const el = video.current;
    if (!playing || !el) return;
    let frame: number;
    function tick() {
      if (!el || el.paused) return;
      if (el.currentTime >= end) {
        el.pause();
        el.currentTime = start;
        setHead(start);
        return;
      }
      setHead(el.currentTime);
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, start, end]);

  function seek(value: number) {
    const el = video.current;
    if (!el || !duration) return;
    const time = Math.min(duration, Math.max(0, value));
    el.pause();
    if (el.currentTime !== time) {
      setSeeking(true);
      el.currentTime = time;
    }
    setHead(time);
    return time;
  }
  function moveHead(value: number) {
    const time = seek(value);
    if (time !== undefined && draft) setDraft({ ...draft, time });
  }
  async function togglePlayback() {
    const el = video.current;
    if (!el) return;
    if (!el.paused) { el.pause(); return; }
    if (el.currentTime < start || el.currentTime >= end || el.ended) seek(start);
    try { await el.play(); }
    catch (error) { if (!(error instanceof DOMException && error.name === "AbortError")) onError("无法播放视频"); }
  }
  function add(kind: MarkTool) {
    const el = video.current;
    if (!el || !ready || el.seeking || busy || full) return;
    const time = seek(el.currentTime >= end || el.currentTime < start ? start : el.currentTime);
    if (time === undefined) return;
    setEraseMode(false);
    const at = { x: 50, y: 50 };
    const initial = { number: nextNumber.current, time, at, color, instruction: "" };
    if (kind === "pin") setDraft({ ...initial, kind });
    else if (kind === "text") setDraft({ ...initial, kind, text: "" });
    else setDraft({ ...initial, kind, to: at });
  }
  function edit(mark: VideoEditMark) {
    seek(mark.time);
    setEraseMode(false);
    setDraft(mark);
  }
  function remove(mark: VideoEditMark) {
    setMarks(marks.filter(current => current.number !== mark.number));
    if (marks.length === 1) setEraseMode(false);
  }
  const outside = draft !== null && (draft.time < start || draft.time >= end);
  const canSave = draft !== null && !outside && hasMarkShape(draft);
  function finish(commit: boolean) {
    if (commit && draft) {
      if (!canSave) return;
      const saved = { ...draft, instruction: draft.instruction.trim() };
      if (saved.number === nextNumber.current) {
        nextNumber.current++;
        setMarks([...marks, saved]);
      } else setMarks(marks.map(mark => mark.number === saved.number ? saved : mark));
    }
    drag.current = null;
    setDraft(null);
    requestAnimationFrame(() => toolBar.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true }));
  }
  function beginDraw(event: PointerEvent<HTMLButtonElement>) {
    if (!draft || video.current?.seeking || busy || event.button !== 0 || !event.isPrimary) return;
    const at = pointerPoint(event);
    if ("to" in draft) {
      drag.current = { pointer: event.pointerId, start: at, original: draft };
      event.currentTarget.setPointerCapture(event.pointerId);
      setDraft({ ...draft, at, to: at });
    } else setDraft({ ...draft, at });
  }
  function moveDraw(event: PointerEvent<HTMLButtonElement>, done = false) {
    const gesture = drag.current;
    if (gesture?.pointer !== event.pointerId || !draft || !("to" in draft)) return;
    setDraft({ ...draft, at: gesture.start, to: pointerPoint(event) });
    if (done) drag.current = null;
  }
  function cancelDraw(event: PointerEvent<HTMLButtonElement>) {
    const gesture = drag.current;
    if (gesture?.pointer !== event.pointerId) return;
    drag.current = null;
    setDraft(gesture.original);
  }
  function movePoint(event: KeyboardEvent<HTMLButtonElement>) {
    if (!draft) return;
    const step = event.shiftKey ? 10 : 1;
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (!delta) return;
    event.preventDefault();
    event.stopPropagation();
    setDraft({ ...draft, at: limit({ x: draft.at.x + delta[0], y: draft.at.y + delta[1] }) });
  }
  const timePercent = (time: number) => (duration ? Math.min(100, time * 100 / duration) : 0) + "%";
  return <section className="wb-video-marks" aria-label="画面标记" onKeyDown={event => {
    if (event.key !== "Escape") return;
    if (draft || erasing) {
      event.preventDefault();
      event.stopPropagation();
      if (draft) finish(false);
      else setEraseMode(false);
    }
  }}>
    <div className="wb-video-mark-stage">
      <div className="wb-video-mark-frame" style={{ width: `min(100%, calc(min(40vh, 420px) * ${size.width / size.height}))` }}>
        <video ref={bindVideo} src={workspaceURL("/media/" + encodeURIComponent(source))} preload="auto" playsInline aria-label="剪辑预览"
          onLoadedMetadata={e => {
            const el = e.currentTarget;
            if (el.videoWidth && el.videoHeight) setSize({ width: el.videoWidth, height: el.videoHeight });
            loaded(el);
          }}
          onLoadedData={() => setReady(true)} onError={() => { setReady(false); onError("读取视频失败"); }}
          onSeeking={() => setSeeking(true)}
          onSeeked={e => { setHead(e.currentTarget.currentTime); setSeeking(false); }}
          onTimeUpdate={e => setHead(e.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}/>
        {!seeking && marks.map(mark => mark.number !== draftNumber && Math.abs(mark.time - head) <= 0.06 &&
          <MarkOverlay key={mark.number} mark={mark} erase={erasing && !busy ? () => remove(mark) : undefined}/>)}
        {draft && <>
          {!seeking && <MarkOverlay mark={draft} editing/>}
          <button ref={surface} type="button" className="wb-video-mark-surface" aria-label="选择画面位置" onKeyDown={movePoint}
            onPointerDown={beginDraw} onPointerMove={event => moveDraw(event)}
            onPointerUp={event => moveDraw(event, true)} onPointerCancel={cancelDraw} onLostPointerCapture={cancelDraw}/>
        </>}
      </div>
    </div>
    <div className="wb-video-mark-transport">
      <button type="button" aria-label={playing ? "暂停预览" : "播放预览"} disabled={!ready || busy || !!draft} onClick={() => void togglePlayback()}>
        {playing ? <Pause size={16}/> : <Play size={16}/>}
      </button>
      <div className="wb-video-mark-timeline">
        <input aria-label="定位视频时间" type="range" min={0} max={duration} step={0.01} value={head} disabled={!ready || busy}
          onChange={e => moveHead(+e.target.value)}/>
        <div className="wb-video-mark-track" aria-hidden="true">
          <span style={{ left: timePercent(start), width: timePercent(end - start) }}/>
          {marks.map(mark => <i key={mark.number} style={{ left: timePercent(mark.time), background: markColors[mark.color] }}/>)}
        </div>
      </div>
      <span className="wb-video-mark-clock">{clock(head)} / {clock(duration)}</span>
    </div>
    <div ref={toolBar} className="wb-video-mark-toolbar" role="toolbar" aria-label="标记工具">
      {tools.map(({ kind, Icon }) => <button key={kind} type="button" aria-pressed={draft?.kind === kind} disabled={!ready || seeking || busy || !!draft || full}
        onClick={() => add(kind)}><Icon size={15}/>{markLabels[kind]}</button>)}
      <button type="button" aria-pressed={erasing} disabled={!marks.length || busy || !!draft} onClick={() => {
        video.current?.pause();
        setEraseMode(!erasing);
      }}><Eraser size={15}/>橡皮擦</button>
    </div>
    {full && !draft && <p className="wb-video-mark-hint">已达 {videoEditMarkLimit} 个标记上限。</p>}
    {erasing && <p className="wb-video-mark-hint">点击当前画面上的标记擦除，或从列表定位其他时刻。</p>}
    {marks.length > 0 && <ol aria-label="标记列表">{marks.map(mark => <li key={mark.number}>
      <button className="wb-video-mark-locate" type="button" aria-label={`定位标记 ${mark.number}`} disabled={busy || !!draft} onClick={() => seek(mark.time)}>
        <strong style={{ borderColor: markColors[mark.color] }}>{mark.number}</strong>
        <span>{clock(mark.time)} · {mark.color}{markLabels[mark.kind]}
          {(mark.instruction || mark.kind === "text") && <small>{mark.instruction || (mark.kind === "text" && mark.text)}</small>}
        </span>
      </button>
      <button type="button" aria-label={`编辑标记 ${mark.number}`} disabled={busy || !!draft} onClick={() => edit(mark)}><Pencil size={15}/></button>
      <button type="button" aria-label={`删除标记 ${mark.number}`} disabled={busy || !!draft} onClick={() => remove(mark)}><Trash2 size={15}/></button>
    </li>)}</ol>}
    {draft && <div className="wb-video-mark-fields" role="group" aria-label={`编辑画面标记 ${draft.number}`}>
      <p>{"to" in draft ? "在画面上拖动绘制，也可输入起点和终点。" : "点击画面定位，也可用方向键或坐标移动。"}</p>
      <div className="wb-video-mark-colors" role="group" aria-label="标记颜色">
        {colors.map(value => <button key={value} type="button" aria-label={value} aria-pressed={draft.color === value} onClick={() => {
          setDraft({ ...draft, color: value });
          setColor(value);
        }}><span style={{ backgroundColor: markColors[value] }}/></button>)}
      </div>
      <div className="wb-video-mark-coordinates">
        <label>时间（秒）<input type="number" min={0} max={duration} step=".01" value={Number(draft.time.toFixed(2))}
          onChange={e => moveHead(+e.target.value)}/></label>
        <Coordinates point={draft.at} onChange={at => setDraft({ ...draft, at })}/>
        {"to" in draft && <Coordinates end point={draft.to} onChange={to => setDraft({ ...draft, to })}/>}
      </div>
      {draft.kind === "text" && <label>画面文字<input maxLength={80} value={draft.text} onChange={e => setDraft({ ...draft, text: e.target.value })}/></label>}
      <label>标记修改要求<textarea rows={2} maxLength={videoEditPromptLimit} value={draft.instruction}
        onChange={e => setDraft({ ...draft, instruction: e.target.value })}/></label>
      {outside && <p role="status">标记时间超出截取范围，请调整时间或截取范围。</p>}
      <div className="wb-video-mark-actions">
        <button type="button" onClick={() => finish(false)}>取消标记</button>
        <button type="button" className="primary" disabled={!canSave} onClick={() => finish(true)}>保存标记</button>
      </div>
    </div>}
  </section>;
}
