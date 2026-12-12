import { detachScriptShotClaim } from "./script-fusion";
import {
  resolveNode,
  type CanvasClipboard,
  type CanvasNode,
  type Job,
} from "./types";

type Point = { x: number; y: number };
export const layouts = {
  grid: "宫格布局",
  row: "水平排列",
  column: "垂直排列",
  left: "左对齐",
  center: "水平居中",
  right: "右对齐",
  top: "顶对齐",
  middle: "垂直居中",
  bottom: "底对齐",
  across: "水平等距分布",
  down: "垂直等距分布",
} as const;
export type Layout = keyof typeof layouts;

export function collapsedStackOwners(nodes: CanvasNode[]) {
  const result = new Map<string, string>();
  if (!nodes.some((n) => n.type === "group" && n.stack_collapsed))
    return result;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) {
    let parent = n.parent_id;
    const visited = new Set([n.id]);
    while (parent && !visited.has(parent)) {
      visited.add(parent);
      const group = byId.get(parent);
      if (group?.type !== "group") break;
      if (group.stack_collapsed) result.set(n.id, group.id);
      parent = group.parent_id;
    }
  }
  return result;
}

export function displayedNodeSize(node: CanvasNode) {
  return node.type === "group" && node.stack_collapsed
    ? { width: 300, height: 220 }
    : { width: node.width, height: node.height };
}

export function boundsOf(nodes: Pick<CanvasNode, "x" | "y" | "width" | "height">[]) {
  const x = Math.min(...nodes.map((n) => n.x));
  const y = Math.min(...nodes.map((n) => n.y));
  return {
    x,
    y,
    width: Math.max(...nodes.map((n) => n.x + n.width)) - x,
    height: Math.max(...nodes.map((n) => n.y + n.height)) - y,
  };
}

type CanvasViewport = Point & { zoom: number };

function displayedNodeRects(nodes: CanvasNode[]) {
  const hidden = collapsedStackOwners(nodes);
  return nodes.filter(node => !hidden.has(node.id))
    .map(node => ({ x: node.x, y: node.y, ...displayedNodeSize(node) }));
}

export function keepCanvasInView(nodes: CanvasNode[], view: CanvasViewport, width: number, height: number): CanvasViewport {
  const visible = displayedNodeRects(nodes);
  if (!visible.length) return view;
  const left = Math.min(64, width * 0.2), right = width - 16;
  const top = Math.min(108, height * 0.25), bottom = height - Math.min(80, height * 0.2);
  const showsContent = ({ x, y, zoom }: CanvasViewport) => visible.some(node => {
    const x1 = x + node.x * zoom, y1 = y + node.y * zoom;
    const w = node.width * zoom, h = node.height * zoom;
    return Math.min(right, x1 + w) - Math.max(left, x1) >= Math.min(40, w) &&
      Math.min(bottom, y1 + h) - Math.max(top, y1) >= Math.min(32, h);
  });
  if (showsContent(view)) return view;
  const fit = (bounds: ReturnType<typeof boundsOf>) => {
    const zoom = Math.max(0.15, Math.min(1, (right - left) / bounds.width, (bottom - top) / bounds.height));
    return {
      zoom,
      x: (left + right) / 2 - (bounds.x + bounds.width / 2) * zoom,
      y: (top + bottom) / 2 - (bounds.y + bounds.height / 2) * zoom,
    };
  };
  const overview = fit(boundsOf(visible));
  return showsContent(overview) ? overview : fit(visible[0]);
}

/**
 * First view of a canvas that has no saved camera: show the whole board inside
 * the area left free by the header, the node rail and the bottom toolbar,
 * never zooming past 100%. A board too large for that starts at its top-left.
 */
export function firstCanvasView(nodes: CanvasNode[], width: number, height: number): CanvasViewport | null {
  const visible = displayedNodeRects(nodes);
  if (!visible.length) return null;
  const phone = width <= 760;
  // Phones keep the node rail on the left edge, so content starts beside it.
  const left = phone ? 64 : 96, right = width - (phone ? 12 : 32);
  const top = phone ? 112 : 88, bottom = height - (phone ? 96 : 88);
  if (right - left < 80 || bottom - top < 80) return null;
  const bounds = boundsOf(visible);
  const fit = Math.min(1, (right - left) / bounds.width, (bottom - top) / bounds.height);
  // A board that does not fit above 20% on a desktop (45% on a phone, where
  // text is unreadable below that) starts on its top-left at a readable zoom,
  // and people pan from there. Centring it would open on an arbitrary middle
  // part with the board's first nodes out of reach.
  if (fit < (phone ? 0.45 : 0.2)) {
    const zoom = Math.min(1, Math.max(0.45, (right - left) / Math.max(...visible.map(n => n.width))));
    const x = phone ? left : Math.min(200, right - 40);
    const y = phone ? top : Math.min(140, bottom - 32);
    // The leftmost and topmost nodes can be far apart, leaving the corner empty.
    const showsNode = visible.some(node =>
      x + (node.x - bounds.x) * zoom <= right - 40 &&
      y + (node.y - bounds.y) * zoom <= bottom - 32);
    const anchor = showsNode ? bounds : visible[0];
    return { zoom, x: x - anchor.x * zoom, y: y - anchor.y * zoom };
  }
  // A desktop board that fits at 100% also starts at (200, 140), moved in only
  // as far as needed to stay inside the free area. Adding a node drops it near
  // the middle of the screen and then centres it, so centring a small board
  // here would push its nodes behind the rail.
  if (!phone && fit === 1)
    return {
      zoom: 1,
      x: Math.min(200, right - bounds.width) - bounds.x,
      y: Math.min(140, bottom - bounds.height) - bounds.y,
    };
  return {
    zoom: fit,
    x: (left + right) / 2 - (bounds.x + bounds.width / 2) * fit,
    y: (top + bottom) / 2 - (bounds.y + bounds.height / 2) * fit,
  };
}

/** Positions in the saved document are absolute, including group members. */
export function moveNodes(
  nodes: CanvasNode[],
  positions: Map<string, Point>,
  resized?: ReadonlySet<string>,
) {
  if (!positions.size) return nodes;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return nodes.map((node) => {
    let at: CanvasNode | undefined = node;
    const visited = new Set<string>();
    while (at && !visited.has(at.id)) {
      const target = positions.get(at.id);
      if (target && (at === node || !resized?.has(at.id))) {
        const dx = target.x - at.x,
          dy = target.y - at.y;
        return dx || dy ? { ...node, x: node.x + dx, y: node.y + dy } : node;
      }
      visited.add(at.id);
      at = at.parent_id ? byId.get(at.parent_id) : undefined;
    }
    return node;
  });
}

export function layoutSelection(
  nodes: CanvasNode[],
  ids: string[],
  layout: Layout,
) {
  const picked = new Set(ids);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const roots = nodes.filter((n) => {
    if (!picked.has(n.id)) return false;
    const seen = new Set([n.id]);
    let parent = n.parent_id;
    while (parent && !seen.has(parent)) {
      if (picked.has(parent)) return false;
      seen.add(parent);
      parent = byId.get(parent)?.parent_id;
    }
    return true;
  });
  if (roots.length < 2) return nodes;
  const bounds = boundsOf(roots);
  const positions = new Map<string, Point>();
  if (layout === "grid" || layout === "row" || layout === "column") {
    const columns =
      layout === "row"
        ? roots.length
        : layout === "column"
          ? 1
          : Math.ceil(Math.sqrt(roots.length));
    const ordered = roots.sort((a, b) =>
      layout === "row" ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x,
    );
    let y = bounds.y;
    for (let i = 0; i < ordered.length; i += columns) {
      const row = ordered.slice(i, i + columns);
      let x = bounds.x;
      for (const n of row) {
        positions.set(n.id, { x, y });
        x += n.width + 60;
      }
      y += Math.max(...row.map((n) => n.height)) + 80;
    }
  } else if (layout === "across" || layout === "down") {
    if (roots.length < 3) return nodes;
    const axis = layout === "across" ? "x" : "y";
    const size = layout === "across" ? "width" : "height";
    const ordered = roots.sort((a, b) => a[axis] - b[axis]);
    const last = ordered[ordered.length - 1];
    let cursor = ordered[0][axis];
    const gap =
      (last[axis] +
        last[size] -
        cursor -
        ordered.reduce((sum, n) => sum + n[size], 0)) /
      (ordered.length - 1);
    for (const n of ordered) {
      positions.set(n.id, { x: n.x, y: n.y, [axis]: cursor });
      cursor += n[size] + gap;
    }
  } else {
    for (const n of roots) {
      let { x, y } = n;
      if (layout === "left") x = bounds.x;
      if (layout === "center") x = bounds.x + (bounds.width - n.width) / 2;
      if (layout === "right") x = bounds.x + bounds.width - n.width;
      if (layout === "top") y = bounds.y;
      if (layout === "middle") y = bounds.y + (bounds.height - n.height) / 2;
      if (layout === "bottom") y = bounds.y + bounds.height - n.height;
      positions.set(n.id, { x, y });
    }
  }
  return moveNodes(nodes, positions);
}

export function cloneSelection(
  source: CanvasClipboard,
  runs: Job[],
  offset: Point,
  portable = false,
) {
  const ids = new Map(source.nodes.map((n) => [n.id, crypto.randomUUID()]));
  const nodes = source.nodes.map((node) => {
    const n = detachScriptShotClaim(structuredClone(node));
    const media = resolveNode(node, runs).media;
    delete n.narration_job;
    delete n.narration_pending;
    if (portable) delete n.params.flow_source_job;
    if (n.dialogue_lines)
      n.dialogue_lines = n.dialogue_lines.map((line) => {
        const { audio_job, audio_pending, audio_stale, ...copy } = line;
        return copy;
      });
    return {
      ...n,
      id: ids.get(n.id)!,
      x: n.x + offset.x,
      y: n.y + offset.y,
      parent_id: n.parent_id
        ? (ids.get(n.parent_id) ?? (portable ? null : n.parent_id))
        : null,
      media_id: media,
      active_job: null,
      use_media: Boolean(media),
    };
  });
  const edges = source.edges.map((e) => ({
    ...e,
    id: crypto.randomUUID(),
    source: ids.get(e.source)!,
    target: ids.get(e.target)!,
  }));
  return { nodes, edges };
}
