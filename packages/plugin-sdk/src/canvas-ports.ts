import type { CanvasExtension, CanvasPort } from "./canvas-nodes.js";
type Node = { type: string; extension?: CanvasExtension; workbench?: {kind:string}; generation_mode?:string; params?: {h3?: {mode:string} | null} };
// These links record where an edited private asset came from. They carry no model input.
export const capturedFramePort = "capturedFrame";
export const derivedAudioPort = "derivedAudio";
export function isCanvasDerivedPort(port?: string | null) {
  return port === capturedFramePort || port === derivedAudioPort;
}
export function canvasSourceKind(
  node: Node,
  port?: string | null,
): CanvasPort["kind"] | undefined {
  if (node.type === "plugin")
    return node.extension?.definition.outputs.find((p) => p.id === port)?.kind;
  if (
    !port &&
    (node.type === "text" || node.type === "image" || node.type === "video" || node.type === "audio")
  )
    return node.type;
}
export function acceptsCanvasEdge(
  source: Node,
  target: Node,
  from?: string | null,
  to?: string | null,
) {
  if (from === capturedFramePort) return source.type === "video" && target.type === "image" && !to;
  if (from === derivedAudioPort) return (source.type === "audio" || source.type === "video") && target.type === "audio" && !to;
  const kind = canvasSourceKind(source, from);
  if (!kind) return false;
  if (target.type === "plugin")
    return (
      target.extension?.definition.inputs.some(
        (p) => p.id === to && p.kind === kind,
      ) === true
    );
  if (to === "motion" && target.workbench?.kind === "director") return kind === "video";
  if (!to && target.workbench?.kind === "timeline") return ["image","video","audio"].includes(kind);
  if (!to && ["layers", "director", "subject"].includes(target.workbench?.kind ?? "")) return kind === "image";
  if (!to && target.type === "audio") return kind === "text";
  if (!to && target.type === "video" && (target.generation_mode === "omni_ref" || target.params?.h3?.mode === "reference"))
    return true;
  return (
    !to &&
    (target.type === "image" || target.type === "video") &&
    (kind === "text" || kind === "image")
  );
}

type ShotDocument = {
  shots?: string[] | null;
  nodes: { id: string; type: string; x: number; y: number }[];
  edges: { source: string; target: string }[];
};

export function canvasShotOrder(doc: ShotDocument) {
  return doc.shots?.length
    ? doc.shots
    : doc.nodes
        .filter((node) => node.type === "video")
        .sort((a, b) => a.x - b.x || a.y - b.y)
        .map((node) => node.id);
}

export function tailParentNode(doc: ShotDocument, nodeId: string) {
  const order = canvasShotOrder(doc);
  const index = order.indexOf(nodeId);
  if (index > 0) return order[index - 1];
  return doc.edges.find(
    (edge) =>
      edge.target === nodeId &&
      doc.nodes.some(
        (node) => node.id === edge.source && node.type === "video",
      ),
  )?.source;
}
