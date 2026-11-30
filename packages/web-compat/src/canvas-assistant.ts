/** Receipts written by a canvas-bound chat turn, carried by its assistant message. */
export type CanvasAssistantAction = {
  call: string;
  signature: string;
  project: string;
  revision: number;
  nodes?: Record<string, string>;
  video?: {
    uid: string;
    node: string;
    title: string;
    owner: number;
    job?: number;
    retryReason?: string;
  };
};
export function canvasActions(context: string): CanvasAssistantAction[] {
  try {
    const actions = JSON.parse(context).canvas_actions;
    return Array.isArray(actions) ? actions : [];
  } catch {
    return [];
  }
}
