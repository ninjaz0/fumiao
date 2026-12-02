import type { CanvasClipRequest } from "@fumiao/plugin-sdk/canvas-clip.js";
import { canvasRequest, workspaceURL as canvasURL } from "../workspace-api";

let workspaceId: string | null = null;
export function initializeWorkspace() {
  workspaceId = new URLSearchParams(location.search).get("workspace");
}
export function setWorkspace(id: number) {
  workspaceId = String(id);
  const url = new URL(location.href); url.searchParams.set("workspace", workspaceId);
  history.replaceState(null, "", url);
}
export function workspaceURL(path: string) {
  return canvasURL(path, workspaceId);
}
export function canvasBatchKey(
  workspace: number,
  project: string,
  ids: string[],
  stages: string[],
) {
  return [
    "fm-batch-uid",
    workspace,
    project,
    [...new Set(ids)].sort().join(","),
    [...new Set(stages)].sort().join(","),
  ].join(":");
}
export function canvasBatchUid(key: string) {
  try {
    const saved = localStorage.getItem(key);
    if (saved && /^[0-9a-f-]{36}$/i.test(saved)) return saved;
  } catch {}
  const uid = crypto.randomUUID();
  try {
    localStorage.setItem(key, uid);
  } catch {}
  return uid;
}
export function api<T = any>(path: string, body?: unknown, method?: string) {
  return canvasRequest<T>(workspaceId, path, body, method);
}
export function upload(
  file: File,
  onProgress: (n: number) => void,
  source?: {media: string; seconds: number},
): Promise<{ id: string; w: number; h: number; first_frame?:boolean; resized?:boolean }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/assets");
    xhr.withCredentials = true;
    if(source){xhr.setRequestHeader("X-Frame-Source",source.media);xhr.setRequestHeader("X-Frame-Time",String(source.seconds));}
    if (workspaceId) xhr.setRequestHeader("X-Workspace-Id",workspaceId);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable)
        onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let body;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        reject(new Error("上传失败"));
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body);
      else reject(new Error(body.detail || "上传失败"));
    };
    xhr.onerror = () => reject(new Error("上传中断，请重试"));
    xhr.send(file);
  });
}
export function downloadJSON(name: string, data: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type CanvasExportFormat = "canvas-png" | "fusion-png" | "edited-audio" | "edited-video";
export async function uploadH3(file: File, canvasMedia = false, format?: CanvasExportFormat, signal?: AbortSignal): Promise<any> {
  const kind = file.type.startsWith("video/") ? "video" : file.type.startsWith("audio/") ? "audio" : "image";
  let path = "/api/assets";
  if (format) {
    const mime = format === "edited-audio" ? "audio/wav" : format === "edited-video" ? "video/mp4" : "image/png";
    if (file.type !== mime) throw new Error("文件类型与画布导出格式不一致");
    path += "?kind=" + format;
  } else if (kind !== "image") {
    path = (canvasMedia ? "/api/assets?kind=" : "/api/h3/references?kind=") + kind;
  }
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    signal,
    headers: {
      ...(workspaceId ? { "X-Workspace-Id": workspaceId } : {}),
      "X-File-Name": encodeURIComponent(file.name),
    },
    body: file,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.detail === "string" ? result.detail : "上传失败，请重试");
  return result;
}

export async function renderClip(
  media: string,
  edit: CanvasClipRequest,
  signal: AbortSignal,
  failureMessage: string,
): Promise<Blob> {
  const response = await fetch(workspaceURL("/api/assets/" + encodeURIComponent(media) + "/clip"), {
    method: "POST",
    credentials: "same-origin",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(edit),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error?.detail || failureMessage);
  }
  return response.blob();
}
