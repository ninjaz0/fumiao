export function editorSessionId(): string {
  const existing = sessionStorage.getItem("fm-canvas-editor");
  if (existing) return existing;
  const id = crypto.randomUUID();
  sessionStorage.setItem("fm-canvas-editor", id);
  return id;
}
