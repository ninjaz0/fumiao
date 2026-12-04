export function workspaceURL(path: string, workspace: string | null) {
  const url = new URL(path, location.origin);
  if (workspace) url.searchParams.set("workspace", workspace);
  if (new URLSearchParams(location.search).get("studio_ui") === "react")
    url.searchParams.set("studio_ui", "react");
  return url.pathname + url.search + url.hash;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public readonly code?: string,
  ) {
    super(message);
  }
}

export async function canvasRequest<T>(
  workspace: string | null,
  path: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
  headers?: Record<string, string>,
): Promise<T> {
  const response = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: {
      ...headers,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(workspace ? { "X-Workspace-Id": workspace } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const value = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new ApiError(
      typeof value.detail === "string" ? value.detail : "请求未完成，请重试",
      response.status,
      typeof value.code === "string" ? value.code : undefined,
    );
  return value;
}
