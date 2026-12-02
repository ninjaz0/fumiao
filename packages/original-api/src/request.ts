import type { Request } from "express";
import type { OriginalActor } from "./identity.js";
import type { TokenAuthContext } from "./tokens.js";

export type OriginalAuthRequest = Request & {
  actor: OriginalActor;
  tokenAuth?: TokenAuthContext;
  nodePool?: string;
};

export function originalSessionToken(req: Request) {
  return (
    req.headers.cookie
      ?.split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith("fm_session="))
      ?.slice(11) || ""
  );
}

export function originalBearerToken(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header !== "string") return "";
  const match = header.match(/^Bearer\s+(fmk_[A-Za-z0-9_-]+)$/i);
  return match ? match[1] : "";
}

export function requestQuery(req: Request) {
  return new URL(req.originalUrl, "http://localhost").searchParams;
}

/** The requested workspace is checked before a bearer token is bound to a request. */
export function requestedWorkspace(
  req: Request,
  header = req.headers["x-workspace-id"],
) {
  return header ? String(header) : requestQuery(req).getAll("workspace").at(-1);
}

export function originalWorkspace(
  req: Request & { tokenAuth?: TokenAuthContext },
  header?: string | string[],
) {
  if (req.tokenAuth) return String(req.tokenAuth.workspacePublicId);
  return requestedWorkspace(req, header);
}
