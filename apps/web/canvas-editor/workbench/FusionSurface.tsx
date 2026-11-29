"use client";

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import {
  fusionLimits,
  type FusionMark,
  type TrackItem,
  type Workbench,
} from "@fumiao/web-compat/canvas-workbench";
import {
  boardOf,
  clamp,
  imageContains,
  layerBox,
  markBounds,
  markContains,
  markFontSize,
  paintFusion,
  reframe,
  renderFusionFile,
  renderLayerFile,
  resizedBoard,
  resizeLayer,
  rotatedSize,
  type BoardPoint,
  type BoardSize,
  type HandleDirection,
  type LayerBox,
} from "./fusion-render";
import { loadRaster } from "./raster-edit";
import "./fusion-surface.css";

export type FusionSurfaceHandle = { flatten(): Promise<File>; layerFile(id: string): Promise<File> };
export type FusionTool = "select" | "pen" | "arrow" | "text" | "erase";
type Props = {
  data: Workbench;
  selected: string | null;
  select(id: string | null): void;
  tool: FusionTool;
  color: string;
  strokeWidth: number;
  change(next: Workbench): void;
  surfaceRef: Ref<FusionSurfaceHandle>;
  deferRemoteRefresh?: () => () => void;
  children?: ReactNode;
};
type Edit = (current: Workbench) => Workbench;
type Step = (point: BoardPoint, delta: BoardPoint) => Edit | null;
type Drag = {
  id: number;
  rect: DOMRect;
  size: BoardSize;
  start: BoardPoint;
  last: BoardPoint;
  step: Step;
  edit?: Edit;
  release?: () => void;
  resize?: { direction: HandleDirection; css: BoardSize };
};
type TextEdit = { mark: FusionMark; fresh: boolean; value: string };

const handles = [
  { key: "nw", direction: [-1, -1], name: "左上角" },
  { key: "n", direction: [0, -1], name: "上边缘" },
  { key: "ne", direction: [1, -1], name: "右上角" },
  { key: "e", direction: [1, 0], name: "右边缘" },
  { key: "se", direction: [1, 1], name: "右下角" },
  { key: "s", direction: [0, 1], name: "下边缘" },
  { key: "sw", direction: [-1, 1], name: "左下角" },
  { key: "w", direction: [-1, 0], name: "左边缘" },
] as const;
const corners = handles.filter((handle) => handle.direction[0] && handle.direction[1]);

function editLayer(id: string, patch: Partial<TrackItem>): Edit {
  return (data) => ({
    ...data,
    items: data.items?.map((item) => (item.id === id ? { ...item, ...patch } : item)),
  });
}

function editMarks(update: (marks: FusionMark[]) => FusionMark[]): Edit {
  return (data) => {
    const board = boardOf(data);
    return { ...data, fusion: { ...board, marks: update(board.marks ?? []) } };
  };
}

function moveMark(mark: FusionMark, delta: BoardPoint): Edit {
  const xs = mark.points.map((p) => p[0]),
    ys = mark.points.map((p) => p[1]);
  const dx = clamp(delta[0], -Math.min(...xs), 1 - Math.max(...xs));
  const dy = clamp(delta[1], -Math.min(...ys), 1 - Math.max(...ys));
  const points: BoardPoint[] = mark.points.map(([x, y]) => [clamp(x + dx, 0, 1), clamp(y + dy, 0, 1)]);
  return editMarks((marks) => marks.map((m) => (m.id === mark.id ? { ...m, points } : m)));
}

function normalized(p: BoardPoint, size: BoardSize): BoardPoint {
  return [clamp(p[0] / size.width, 0, 1), clamp(p[1] / size.height, 0, 1)];
}

function boardPoint(e: { clientX: number; clientY: number }, rect: DOMRect, size: BoardSize): BoardPoint {
  return [
    ((e.clientX - rect.left) / rect.width) * size.width,
    ((e.clientY - rect.top) / rect.height) * size.height,
  ];
}

function keyDelta(e: KeyboardEvent): BoardPoint | null {
  const n = e.shiftKey ? 10 : 1;
  switch (e.key) {
    case "ArrowLeft":
      return [-n, 0];
    case "ArrowRight":
      return [n, 0];
    case "ArrowUp":
      return [0, -n];
    case "ArrowDown":
      return [0, n];
    default:
      return null;
  }
}

function boxStyle(box: LayerBox, frame: BoardSize): CSSProperties {
  return {
    left: ((box.x - box.width / 2) / frame.width) * 100 + "%",
    top: ((box.y - box.height / 2) / frame.height) * 100 + "%",
    width: (box.width / frame.width) * 100 + "%",
    height: (box.height / frame.height) * 100 + "%",
    transform: `rotate(${box.angle}rad)`,
  };
}

function textFieldStyle(edit: TextEdit, frame: BoardSize, display: BoardSize, rows: number): CSSProperties {
  const fontSize = Math.max(12, (markFontSize(edit.mark, frame) * display.width) / frame.width);
  const width = Math.min(display.width * 0.85, Math.max(100, fontSize * 8));
  const [x, y] = edit.mark.points[0];
  const rgb = Number.parseInt(edit.mark.color.slice(1), 16);
  const brightness = (rgb >> 16) * 0.299 + ((rgb >> 8) & 255) * 0.587 + (rgb & 255) * 0.114;
  return {
    left: clamp(x * display.width, 0, Math.max(0, display.width - width - 6)),
    top: clamp(y * display.height, 0, Math.max(0, display.height - rows * fontSize * 1.2 - 4)),
    width,
    fontSize,
    color: edit.mark.color,
    backgroundColor: brightness > 128 ? "#17191d" : "#fff",
  };
}

function SelectionTools({ box, frame, children }: { box: LayerBox; frame: BoardSize; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const x = clamp(box.x / frame.width, 0, 1);
  const y = clamp((box.y - rotatedSize(box).height / 2) / frame.height, 0, 1);
  useLayoutEffect(() => {
    const tools = ref.current,
      board = tools?.parentElement;
    if (!tools || !board) return;
    const stage = board.closest(".wb-fusion-stage");
    const place = () => {
      const bounds = board.getBoundingClientRect(),
        strip = tools.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const clip = stage?.getBoundingClientRect();
      const left = Math.max(0, clip?.left ?? 0) + 4,
        right = Math.min(window.innerWidth, clip?.right ?? window.innerWidth) - 4;
      const top = Math.max(0, clip?.top ?? 0) + 4,
        bottom = Math.min(window.innerHeight, clip?.bottom ?? window.innerHeight) - 4;
      const center =
        strip.width >= right - left
          ? (left + right) / 2
          : clamp(bounds.left + x * bounds.width, left + strip.width / 2, right - strip.width / 2);
      const gap = (10 * bounds.width) / board.offsetWidth;
      const above = clamp(bounds.top + y * bounds.height, top + strip.height + gap, bottom);
      tools.style.left = ((center - bounds.left) / bounds.width) * 100 + "%";
      tools.style.top = ((above - bounds.top) / bounds.height) * 100 + "%";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(tools);
    observer.observe(board);
    if (stage) observer.observe(stage);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [x, y]);
  return (
    <div
      ref={ref}
      className="fusion-selection-tools"
      data-fusion-control
      onPointerDown={(e) => e.stopPropagation()}
    >
      {children}
    </div>
  );
}

export function FusionSurface({
  data,
  selected,
  select,
  tool,
  color,
  strokeWidth,
  change,
  surfaceRef,
  deferRemoteRefresh,
  children,
}: Props) {
  const boardRef = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const probe = useRef<CanvasRenderingContext2D | null>(null);
  const images = useRef(new Map<string, HTMLImageElement>()),
    requests = useRef(new Map<string, Promise<HTMLImageElement>>());
  const [loaded, refresh] = useState(0),
    [failures, setFailures] = useState<string[]>([]),
    [retry, setRetry] = useState(0);
  const [draft, setDraft] = useState<Workbench | null>(null),
    drag = useRef<Drag | null>(null);
  const [display, setDisplay] = useState<BoardSize>({ width: 1, height: 1 });
  const [message, setMessage] = useState("");
  const [textEdit, setTextEdit] = useState<TextEdit | null>(null),
    textSession = useRef<string | null>(null);
  const textInput = useRef<HTMLTextAreaElement>(null);
  const releaseText = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => () => {
    drag.current?.release?.();
    if (drag.current) drag.current.release = undefined;
    releaseText.current?.();
    releaseText.current = undefined;
  }, []);
  const textRows = textEdit ? Math.min(8, textEdit.value.split("\n").length) : 1;
  const current = draft ?? data,
    frame = boardOf(current);
  const items = current.items ?? [],
    marks = frame.marks ?? [];
  const mediaKey = JSON.stringify(Array.from(new Set((data.items ?? []).map((item) => item.media))).sort());
  const load = useCallback((id: string) => {
    let request = requests.current.get(id);
    if (!request) {
      request = loadRaster(id);
      requests.current.set(id, request);
    }
    return request;
  }, []);
  useEffect(() => {
    let active = true;
    const ids = new Set<string>(JSON.parse(mediaKey));
    for (const id of requests.current.keys()) {
      if (!ids.has(id)) {
        requests.current.delete(id);
        images.current.delete(id);
      }
    }
    setFailures([]);
    for (const id of ids) {
      if (images.current.has(id)) continue;
      void load(id).then(
        (image) => {
          if (!active) return;
          images.current.set(id, image);
          refresh((n) => n + 1);
        },
        () => {
          if (active) setFailures((prev) => [...prev, id]);
        },
      );
    }
    return () => {
      active = false;
    };
  }, [load, mediaKey, retry]);
  useImperativeHandle(
    surfaceRef,
    () => ({
      flatten: () => renderFusionFile(data, load),
      layerFile: (id) => renderLayerFile(data, id, load),
    }),
    [data, load],
  );

  useLayoutEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    const sample = document.createElement("canvas");
    sample.width = sample.height = 1;
    probe.current = sample.getContext("2d", { willReadFrequently: true });
    const measure = () => {
      const width = board.clientWidth,
        height = board.clientHeight;
      if (width && height)
        setDisplay((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(board);
    return () => {
      observer.disconnect();
      probe.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const ratio = Math.min(
      1,
      (display.width * density) / frame.width,
      (display.height * density) / frame.height,
    );
    const w = Math.max(1, Math.round(frame.width * ratio)),
      h = Math.max(1, Math.round(frame.height * ratio));
    if (ctx.canvas.width !== w) ctx.canvas.width = w;
    if (ctx.canvas.height !== h) ctx.canvas.height = h;
    paintFusion(ctx, current, images.current);
  }, [current, display, frame.width, frame.height, loaded]);
  useLayoutEffect(() => {
    textInput.current?.focus({ preventScroll: true });
    textInput.current?.select();
  }, [textEdit?.mark.id]);

  function updatePreview(g: Drag, point: BoardPoint) {
    const delta: BoardPoint = [point[0] - g.start[0], point[1] - g.start[1]];
    g.last = point;
    const edit = g.step(point, delta);
    if (!edit) return;
    g.edit = edit;
    setDraft(edit(data));
  }
  function begin(e: PointerEvent, step: Step, applyStart = false, direction?: HandleDirection) {
    const board = boardRef.current;
    if (!board || drag.current || e.button !== 0) return;
    const rect = board.getBoundingClientRect(),
      start = boardPoint(e, rect, frame);
    const g: Drag = { id: e.pointerId, rect, size: frame, start, last: start, step };
    if (direction) g.resize = { direction, css: { width: board.clientWidth, height: board.clientHeight } };
    drag.current = g;
    board.setPointerCapture(e.pointerId);
    g.release = deferRemoteRefresh?.();
    if (applyStart) updatePreview(g, start);
  }
  function move(e: PointerEvent) {
    const g = drag.current;
    if (!g || e.pointerId !== g.id) return;
    e.stopPropagation();
    const point = boardPoint(e, g.rect, g.size);
    if (point[0] !== g.last[0] || point[1] !== g.last[1]) updatePreview(g, point);
  }
  function finish(e: PointerEvent, cancel = false) {
    const g = drag.current;
    if (!g || e.pointerId !== g.id) return;
    e.stopPropagation();
    if (!cancel) move(e);
    drag.current = null;
    const board = boardRef.current;
    if (board?.hasPointerCapture(g.id)) board.releasePointerCapture(g.id);
    setDraft(null);
    if (!cancel && g.edit) change(g.edit(data));
    g.release?.();
  }

  function markAt(point: BoardPoint, omitted?: Set<string>) {
    const ctx = probe.current,
      rect = boardRef.current?.getBoundingClientRect();
    if (!ctx || !rect) return;
    const tolerance = (frame.width / rect.width) * 4;
    return marks.findLast((m) => !omitted?.has(m.id) && markContains(m, frame, point, tolerance, ctx));
  }
  function editText(mark: FusionMark, fresh: boolean) {
    releaseText.current ??= deferRemoteRefresh?.();
    textSession.current = mark.id;
    setTextEdit({ mark, fresh, value: mark.text ?? "" });
    select(mark.id);
  }
  function finishText(save: boolean) {
    if (!textEdit || textSession.current !== textEdit.mark.id) return;
    textSession.current = null;
    setTextEdit(null);
    releaseText.current?.();
    releaseText.current = undefined;
    const { mark, fresh, value } = textEdit;
    if (!save || value === (mark.text ?? "") || (fresh && !value.trim())) {
      if (fresh) select(null);
      return;
    }
    const updated = { ...mark, text: value };
    change(
      editMarks((list) => {
        if (fresh) return [...list, updated];
        return value.trim()
          ? list.map((m) => (m.id === mark.id ? updated : m))
          : list.filter((m) => m.id !== mark.id);
      })(data),
    );
    if (!value.trim()) select(null);
  }
  function pointerDown(e: PointerEvent) {
    if (
      (e.target as Element).closest("[data-fusion-control]") ||
      drag.current ||
      !e.isPrimary ||
      e.button !== 0
    )
      return;
    const board = boardRef.current,
      ctx = probe.current;
    if (!board || !ctx) return;
    e.stopPropagation();
    if (tool === "text") e.preventDefault();
    board.focus({ preventScroll: true });
    setMessage("");
    const rect = board.getBoundingClientRect(),
      start = boardPoint(e, rect, frame);
    if (tool === "select") {
      const mark = markAt(start);
      if (mark) {
        select(mark.id);
        begin(e, (_p, [dx, dy]) => moveMark(mark, [dx / frame.width, dy / frame.height]));
        return;
      }
      const chosen = items.findLast((item) => {
        const image = images.current.get(item.media);
        return !item.hidden && image && imageContains(frame, item, image, start, ctx);
      });
      select(chosen?.id ?? null);
      if (chosen)
        begin(e, (_p, [dx, dy]) =>
          editLayer(chosen.id, {
            x: clamp(chosen.x + dx / frame.width, -2, 2),
            y: clamp(chosen.y + dy / frame.height, -2, 2),
          }),
        );
      return;
    }
    if (tool === "erase") {
      select(null);
      const removed = new Set<string>();
      let previous = start;
      begin(
        e,
        (point) => {
          const dx = point[0] - previous[0],
            dy = point[1] - previous[1];
          const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / ((6 * frame.width) / rect.width)));
          const before = removed.size;
          for (let i = 1; i <= steps; i++) {
            const hit = markAt([previous[0] + (dx * i) / steps, previous[1] + (dy * i) / steps], removed);
            if (hit) removed.add(hit.id);
          }
          previous = point;
          return before === removed.size
            ? null
            : editMarks((list) => list.filter((mark) => !removed.has(mark.id)));
        },
        true,
      );
      return;
    }
    if (tool === "text") {
      const hit = markAt(start);
      if (hit?.kind === "text") {
        editText(hit, false);
        return;
      }
    }
    const budget = Math.min(
      fusionLimits.pointsPerMark,
      fusionLimits.points - marks.reduce((sum, m) => sum + m.points.length, 0),
    );
    if (marks.length >= fusionLimits.marks || budget < (tool === "arrow" ? 2 : 1)) {
      setMessage("画板标注已满，可先擦除标注");
      return;
    }
    const first = normalized(start, frame);
    const mark: FusionMark = {
      id: crypto.randomUUID(),
      kind: tool,
      points: [first],
      color,
      width: clamp(strokeWidth, 0.001, 0.2),
    };
    if (tool === "text") {
      editText(mark, true);
      return;
    }
    select(null);
    let path: BoardPoint[] = [first];
    begin(
      e,
      (p) => {
        const point = normalized(p, frame);
        if (tool === "arrow") {
          if (point[0] === first[0] && point[1] === first[1]) return null;
          path = [first, point];
        } else if (point[0] !== path[path.length - 1][0] || point[1] !== path[path.length - 1][1]) {
          if (budget > 1) {
            if (path.length >= budget) path = path.filter((_v, i) => i % 2 === 0).slice(0, budget - 1);
            path = [...path, point];
          }
        }
        const drawn = { ...mark, points: path };
        return editMarks((list) => [...list, drawn]);
      },
      true,
    );
  }

  const chosen = items.find((i) => i.id === selected && !i.hidden);
  const source = chosen && images.current.get(chosen.media);
  const chosenMark = marks.find((m) => m.id === selected);
  const imageBox = source && chosen ? layerBox(frame, chosen, source) : null;
  const selectedBox =
    imageBox ?? (chosenMark && probe.current ? markBounds(chosenMark, frame, probe.current) : null);
  const handlesReady = items.every((item) => images.current.has(item.media));
  function startHandle(e: PointerEvent, direction: HandleDirection, layer: boolean) {
    e.stopPropagation();
    if (e.button !== 0) return;
    if (layer && chosen && imageBox) {
      begin(e, (_p, delta) => editLayer(chosen.id, resizeLayer(frame, chosen, imageBox, direction, delta)));
    } else if (!layer && handlesReady) {
      begin(
        e,
        (_p, delta) => {
          const next = resizedBoard(frame, direction, delta);
          return (data) => reframe(data, next, direction, images.current);
        },
        false,
        direction,
      );
    }
  }
  function handleKey(e: KeyboardEvent, direction: HandleDirection, layer: boolean) {
    const delta = keyDelta(e);
    if (!delta) return;
    e.preventDefault();
    e.stopPropagation();
    if (layer && chosen && imageBox)
      change(editLayer(chosen.id, resizeLayer(frame, chosen, imageBox, direction, delta))(data));
    if (!layer && handlesReady)
      change(reframe(data, resizedBoard(frame, direction, delta), direction, images.current));
  }
  function boardKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.currentTarget !== e.target || e.metaKey || e.ctrlKey || e.altKey) return;
    const delta = keyDelta(e);
    if (delta && (chosen || chosenMark)) {
      e.preventDefault();
      e.stopPropagation();
      const [dx, dy] = [delta[0] / frame.width, delta[1] / frame.height];
      if (chosen)
        change(
          editLayer(chosen.id, { x: clamp(chosen.x + dx, -2, 2), y: clamp(chosen.y + dy, -2, 2) })(data),
        );
      else if (chosenMark) change(moveMark(chosenMark, [dx, dy])(data));
    } else if (e.key === "Enter" && chosenMark?.kind === "text") {
      e.preventDefault();
      e.stopPropagation();
      editText(chosenMark, false);
    } else if ((e.key === "Delete" || e.key === "Backspace") && chosenMark) {
      e.preventDefault();
      e.stopPropagation();
      change(editMarks((all) => all.filter((m) => m.id !== chosenMark.id))(data));
      select(null);
    }
  }

  const boardStyle: CSSProperties = {
    aspectRatio: frame.width + "/" + frame.height,
    "--fusion-ar": frame.width / frame.height,
  } as CSSProperties;
  const g = drag.current;
  if (g?.resize && draft) {
    const w = (g.resize.css.width * frame.width) / g.size.width,
      h = (g.resize.css.height * frame.height) / g.size.height;
    boardStyle.width = w;
    boardStyle.height = h;
    boardStyle.translate =
      ((w - g.resize.css.width) * g.resize.direction[0]) / 2 +
      "px " +
      ((h - g.resize.css.height) * g.resize.direction[1]) / 2 +
      "px";
  }
  return (
    <div className="fusion-surface nodrag nopan" data-tool={tool}>
      <div
        className="fusion-board"
        ref={boardRef}
        style={boardStyle}
        tabIndex={0}
        role="group"
        aria-label="融合画布"
        onPointerDown={pointerDown}
        onPointerMove={move}
        onPointerUp={(e) => finish(e)}
        onPointerCancel={(e) => finish(e, true)}
        onLostPointerCapture={(e) => finish(e, true)}
        onKeyDown={boardKey}
        onDoubleClick={(e) => {
          if ((e.target as Element).closest("[data-fusion-control]")) return;
          e.stopPropagation();
          if (tool !== "select" || !boardRef.current) return;
          const hit = markAt(boardPoint(e, boardRef.current.getBoundingClientRect(), frame));
          if (hit?.kind === "text") editText(hit, false);
        }}
      >
        <canvas ref={canvas} aria-label="融合画布预览" />
        {handles.map((handle) => (
          <button
            type="button"
            key={handle.key}
            data-fusion-control
            className="fusion-art-handle"
            data-handle={handle.key}
            aria-label={"调整画板" + handle.name}
            title={"调整画板" + handle.name}
            disabled={!handlesReady}
            onPointerDown={(e) => startHandle(e, handle.direction, false)}
            onKeyDown={(e) => handleKey(e, handle.direction, false)}
          />
        ))}
        {selectedBox && tool === "select" && !textEdit && (
          <div className="fusion-outline-clip">
            <div
              className="fusion-selection-box"
              data-mark={!!chosenMark}
              style={boxStyle(selectedBox, frame)}
            >
              {imageBox &&
                corners.map((handle) => (
                  <button
                    type="button"
                    key={handle.key}
                    data-fusion-control
                    className="fusion-layer-handle"
                    data-handle={handle.key}
                    aria-label={handle.name + "缩放图层"}
                    title={handle.name + "缩放图层"}
                    onPointerDown={(e) => startHandle(e, handle.direction, true)}
                    onKeyDown={(e) => handleKey(e, handle.direction, true)}
                  />
                ))}
            </div>
          </div>
        )}
        {children && imageBox && !textEdit && tool === "select" && (
          <SelectionTools box={imageBox} frame={frame}>
            {children}
          </SelectionTools>
        )}
        {textEdit && (
          <textarea
            ref={textInput}
            className="fusion-text-input"
            data-fusion-control
            aria-label="画布文字"
            placeholder="输入文字"
            maxLength={fusionLimits.text}
            value={textEdit.value}
            rows={textRows}
            style={textFieldStyle(textEdit, frame, display, textRows)}
            onChange={(e) => setTextEdit({ ...textEdit, value: e.target.value })}
            onPointerDown={(e) => e.stopPropagation()}
            onBlur={() => finishText(true)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) {
                e.preventDefault();
                finishText(e.key === "Enter");
                boardRef.current?.focus({ preventScroll: true });
              }
            }}
          />
        )}
      </div>
      {(message || failures.length > 0) && (
        <div className="fusion-surface-message" role="status" data-fusion-control>
          {message || "图层图片读取失败"}
          {failures.length > 0 && (
            <button
              type="button"
              onClick={() => {
                failures.forEach((id) => requests.current.delete(id));
                setRetry((n) => n + 1);
              }}
            >
              重试
            </button>
          )}
        </div>
      )}
    </div>
  );
}
