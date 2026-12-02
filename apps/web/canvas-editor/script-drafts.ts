import { editorSessionId } from "./editor-session";

export type ScriptDraftSession = {
  draftBody: string;
  savedBody: string;
  baseRevision: number;
  revision: number;
  status: "saved" | "dirty" | "saving" | "conflict" | "error";
  error: string;
};

export function reconcileRenamedOpenScriptSession(
  session: ScriptDraftSession,
  remote: { revision: number; body_md: string },
): ScriptDraftSession {
  const hasLocalDraft =
    session.status === "conflict" || session.draftBody !== session.savedBody;
  if (!hasLocalDraft || remote.body_md === session.draftBody) {
    return {
      draftBody: remote.body_md,
      savedBody: remote.body_md,
      baseRevision: remote.revision,
      revision: remote.revision,
      status: "saved",
      error: "",
    };
  }
  if (session.status !== "conflict" && remote.body_md === session.savedBody) {
    return {
      draftBody: session.draftBody,
      savedBody: remote.body_md,
      baseRevision: remote.revision,
      revision: remote.revision,
      status: session.status,
      error: session.error,
    };
  }
  return {
    draftBody: session.draftBody,
    savedBody: remote.body_md,
    baseRevision: session.baseRevision,
    revision: remote.revision,
    status: "conflict",
    error:
      session.error ||
      "目录重命名期间该文档已被其他协作者修改，本地草稿已保留，请选择保留哪一版",
  };
}

export type PersistedScriptDraftRecord = {
  draftBody: string;
  savedBody: string;
  baseRevision: number;
  conflicted?: boolean;
  updatedAt: number;
};

export function reconcileLoadedScriptDraft(
  server: { body_md: string; revision: number },
  persisted: PersistedScriptDraftRecord | null,
): {
  draftBody: string;
  savedBody: string;
  baseRevision: number;
  revision: number;
  status: "saved" | "dirty" | "conflict";
  error: string;
  storageAction: "none" | "clear" | "keep" | "persist_conflict";
  nextPersisted: PersistedScriptDraftRecord | null;
} {
  if (!persisted) {
    return {
      draftBody: server.body_md,
      savedBody: server.body_md,
      baseRevision: server.revision,
      revision: server.revision,
      status: "saved",
      error: "",
      storageAction: "none",
      nextPersisted: null,
    };
  }
  if (!persisted.conflicted && persisted.draftBody === server.body_md) {
    return {
      draftBody: server.body_md,
      savedBody: server.body_md,
      baseRevision: server.revision,
      revision: server.revision,
      status: "saved",
      error: "",
      storageAction: "clear",
      nextPersisted: null,
    };
  }
  if (!persisted.conflicted && server.revision === persisted.baseRevision) {
    return {
      draftBody: persisted.draftBody,
      savedBody: server.body_md,
      baseRevision: persisted.baseRevision,
      revision: server.revision,
      status: "dirty",
      error: "",
      storageAction: "keep",
      nextPersisted: persisted,
    };
  }
  const conflictRecord: PersistedScriptDraftRecord = {
    draftBody: persisted.draftBody,
    savedBody: persisted.savedBody,
    baseRevision: persisted.baseRevision,
    conflicted: true,
    updatedAt: persisted.updatedAt,
  };
  return {
    draftBody: persisted.draftBody,
    savedBody: persisted.savedBody,
    baseRevision: persisted.baseRevision,
    revision: server.revision,
    status: "conflict",
    error: "检测到未同步的本地剧本草稿与服务器新版本冲突，本地草稿已为你保留。",
    storageAction: "persist_conflict",
    nextPersisted: conflictRecord,
  };
}

export function buildPersistedScriptDraftForSession(
  session: Omit<ScriptDraftSession, "error">,
  now = Date.now(),
): PersistedScriptDraftRecord | null {
  if (session.status === "conflict") {
    return {
      draftBody: session.draftBody,
      savedBody: session.savedBody,
      baseRevision: session.baseRevision,
      conflicted: true,
      updatedAt: now,
    };
  }
  if (session.draftBody === session.savedBody) {
    return null;
  }
  return {
    draftBody: session.draftBody,
    savedBody: session.savedBody,
    baseRevision: session.revision,
    conflicted: false,
    updatedAt: now,
  };
}

function scriptDraftStorageKey(
  userId: number,
  workspace: number,
  docId: string,
) {
  let editorId: string;
  try {
    editorId = editorSessionId();
  } catch {
    // Older script drafts fall back to this key when session storage is unavailable.
    editorId = "default";
  }
  return `fm-script-draft:${userId}:${workspace}:${docId}:${editorId}`;
}

export function readScriptDraft(
  userId: number,
  workspace: number,
  docId: string,
): PersistedScriptDraftRecord | null {
  try {
    const raw = localStorage.getItem(
      scriptDraftStorageKey(userId, workspace, docId),
    );
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedScriptDraftRecord>;
    if (
      typeof parsed.draftBody === "string" &&
      typeof parsed.savedBody === "string" &&
      typeof parsed.baseRevision === "number"
    ) {
      return {
        draftBody: parsed.draftBody,
        savedBody: parsed.savedBody,
        baseRevision: parsed.baseRevision,
        conflicted: Boolean(parsed.conflicted),
        updatedAt: Number(parsed.updatedAt) || Date.now(),
      };
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

export function storeScriptDraft(
  userId: number,
  workspace: number,
  docId: string,
  record: PersistedScriptDraftRecord | null,
): boolean {
  try {
    const key = scriptDraftStorageKey(userId, workspace, docId);
    if (record) localStorage.setItem(key, JSON.stringify(record));
    else localStorage.removeItem(key);
    return true;
  } catch {
    // A failed write blocks leaving. Removing a clean draft is best effort.
    return record === null;
  }
}

export function loadScriptDraft(
  userId: number,
  workspace: number,
  docId: string,
  server: { body_md: string; revision: number },
  current?: ScriptDraftSession,
) {
  const record = current
    ? buildPersistedScriptDraftForSession(current)
    : readScriptDraft(userId, workspace, docId);
  const { storageAction, nextPersisted, ...session } =
    reconcileLoadedScriptDraft(server, record);
  if (storageAction === "clear" || storageAction === "persist_conflict") {
    storeScriptDraft(userId, workspace, docId, nextPersisted);
  }
  return session;
}

export function scriptDraftEditStatus(
  session: ScriptDraftSession,
  body: string,
): ScriptDraftSession["status"] {
  if (session.status === "conflict" || session.status === "saving")
    return session.status;
  return body === session.savedBody ? "saved" : "dirty";
}
