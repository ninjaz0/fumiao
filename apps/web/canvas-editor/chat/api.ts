import { ApiError } from "../../workspace-api";

export async function chatRequest<T = any>(
  workspace: number, path: string, body?: unknown, method?: string,
): Promise<T> {
  const response = await fetch(path, {
    method: method || (body === undefined ? "GET" : "POST"),
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-Workspace-Id": String(workspace) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const value = await response.json();
  if (!response.ok)
    throw new ApiError(
      typeof value.detail === "string" ? value.detail : "操作未完成，请重试",
      response.status,
    );
  return value;
}
