import { editorSessionId } from "./editor-session";
import { useCallback, useEffect, useRef, useState } from "react";
import { canvasConflict, directorScriptConflict } from "@fumiao/web-compat/director.js";
import type { ScriptDocumentDetail } from "@fumiao/web-compat/script-documents.js";
import { ApiError } from "../workspace-api";
import { api } from "./api";
import { draftEquals } from "./performance";
import { canvasResolution, type Doc, type Draft, type Project } from "./types";
const clone = <T>(v: T): T => structuredClone(v);
function draftForPersistence(draft: Draft): Draft {
  let changed = false;
  const nodes = draft.document.nodes.map((node) => {
    if (node.tags?.length !== 0 && node.reference_order?.length !== 0) return node;
    changed = true;
    const copy = { ...node };
    if (copy.tags?.length === 0) delete copy.tags;
    if (copy.reference_order?.length === 0) delete copy.reference_order;
    return copy;
  });
  return changed ? { ...draft, document: { ...draft.document, nodes } } : draft;
}
export type ScriptSyncSource = {
  id: string;
  revision: number;
  name: string;
  markdown?: string;
  onSaved: (detail: ScriptDocumentDetail) => void;
};
type ScriptSaveGuard = { script_id: string; script_revision: number; script_name?: string };
type AssistantUndo = { baseRevision: number; confirmedRevision: number; priorUndo: Draft[]; before?: Draft };
const guardMatchesDraft = (guard: ScriptSaveGuard | undefined, draft: Draft) => Boolean(guard &&
  (guard.script_name !== undefined ||
    (guard.script_id === draft.document.director?.script_id && guard.script_revision === draft.document.director.script_revision)),
);
function saveDocument(projectId: string, draft: Draft, revision: number, source?: ScriptSaveGuard, markdown?: string) {
  return api<Draft & { revision: number; script?: ScriptDocumentDetail }>(
    `/api/canvases/${projectId}/document`,
    {
      ...draftForPersistence(draft),
      expected_revision: revision,
      ...(source && {
        expected_script_revision: source.script_revision,
        ...(source.script_name !== undefined && { expected_script_id: source.script_id }),
      }),
      ...(markdown !== undefined && { script_body_md: markdown }),
    },
    "PUT",
  );
}
function saveConflict(error: unknown, source?: ScriptSaveGuard) {
  if (!(error instanceof ApiError) || error.status !== 409) return;
  if (error.message === canvasConflict) return new ApiError("画布已被其他成员修改，请先处理保存冲突。", error.status);
  if (source && error.message === directorScriptConflict) {
    const name = source.script_name ? `源剧本「${source.script_name}」` : "源剧本";
    return new ApiError(name + "已更新，旧画布草稿保存在本机。可先下载本地副本，再重新载入画布。", error.status);
  }
}
export function useDocument(project: Project, userId: number) {
  const [editorId] = useState(editorSessionId);
  const key = `fm-canvas-${userId}-${project.id}-${editorId}`;
  const initial = useRef<{
    draft: Draft;
    revision: number;
    conflict: boolean;
    dirty: boolean;
    scriptGuard?: ScriptSaveGuard;
  } | null>(null);
  if (!initial.current) {
    let draft: Draft = { title: project.title, document: project.document },
      revision = project.revision,
      conflict = false,
      dirty = false;
    let scriptGuard: ScriptSaveGuard | undefined;
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null") as
        | { draft: Draft; revision: number; scriptGuard?: ScriptSaveGuard }
        | null;
      // Older tabs could cache a provider's display label after switching models.
      for (const node of saved?.draft?.document?.nodes ?? []) {
        if (String(node.params?.resolution) === "原生")
          node.params.resolution = canvasResolution(node.params.resolution);
      }
      if (
        saved?.draft &&
        saved.draft.document.schemaVersion === 1 &&
        JSON.stringify(saved.draft) !== JSON.stringify(draft)
      ) {
        draft = saved.draft;
        revision = saved.revision;
        dirty = true;
        conflict = revision !== project.revision;
        scriptGuard = saved.scriptGuard;
      }
    } catch {}
    initial.current = { draft, revision, conflict, dirty, scriptGuard };
  }
  const [value, setValue] = useState(initial.current.draft),
    ref = useRef(value);
  const revision = useRef(initial.current.revision),
    scriptGuard = useRef(initial.current.scriptGuard),
    serial = useRef(initial.current.dirty ? 1 : 0),
    ack = useRef(0);
  const hasUnsavedChanges = useCallback(() => serial.current !== ack.current, []);
  // A pointer drag or inline text edit may hold unsaved input outside the document.
  const localInteractions = useRef(0);
  const deferRemoteRefresh = useCallback(() => {
    localInteractions.current++;
    return () => { localInteractions.current--; };
  }, []);
  const [status, setStatus] = useState(
    initial.current.conflict
      ? "conflict"
      : initial.current.dirty
        ? "dirty"
        : "saved",
  );
  const blocked = useRef(initial.current.conflict),
    busy = useRef<Promise<number> | null>(null),
    gesture = useRef<Draft | null>(null),
    allowUnload = useRef(false);
  const undo = useRef<Draft[]>([]),
    redo = useRef<Draft[]>([]),
    [historyTick, setHistoryTick] = useState(0);
  const pendingAssistantUndo = useRef<AssistantUndo | null>(null);
  const [error, setError] = useState(""),
    alive = useRef(true),
    rememberTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const remember = useCallback(() => {
    if (rememberTimer.current !== null) {
      clearTimeout(rememberTimer.current);
      rememberTimer.current = null;
    }
    try {
      if (serial.current === ack.current) {
        localStorage.removeItem(key);
      } else {
        localStorage.setItem(
          key,
          JSON.stringify({ revision: revision.current, draft: draftForPersistence(ref.current), scriptGuard: scriptGuard.current }),
        );
      }
      return true;
    } catch {
      setError("浏览器无法保留本地草稿，请保持页面打开并保存");
      return false;
    }
  }, [key]);
  const scheduleRemember = useCallback(() => {
    if (!gesture.current) {
      remember();
      return;
    }
    if (rememberTimer.current !== null) return;
    rememberTimer.current = setTimeout(() => {
      rememberTimer.current = null;
      remember();
    }, 300);
  }, [remember]);
  const recordUndo = useCallback((before: Draft, after: Draft) => {
    // A standalone edit can finish while a text field or drag gesture is still active.
    if (gesture.current) {
      if (!draftEquals(gesture.current, before)) undo.current.push(gesture.current);
      gesture.current = clone({ title: after.title, document: after.document });
    }
    undo.current = [...undo.current.slice(-79), clone(before)];
    redo.current = [];
    setHistoryTick(n => n + 1);
  }, []);
  const apply = useCallback(
    (next: Draft, history = true, guard?: ScriptSaveGuard) => {
      const changed = !draftEquals(ref.current, next);
      if (!changed && !guard) return;
      pendingAssistantUndo.current = null;
      if (changed && history) recordUndo(ref.current, next);
      if (guard) scriptGuard.current = guard;
      ref.current = next;
      serial.current++;
      setValue(next);
      if (!blocked.current) setStatus("dirty");
      if (history) remember();
      else scheduleRemember();
    },
    [recordUndo, remember, scheduleRemember],
  );
  const change = useCallback(
    (fn: (v: Draft) => Draft, history = true) =>
      apply(fn(ref.current), history),
    [apply],
  );
  const begin = useCallback(() => {
    if (!gesture.current) gesture.current = clone(ref.current);
  }, []);
  const end = useCallback(() => {
    if (gesture.current && !draftEquals(gesture.current, ref.current)) {
      undo.current.push(gesture.current);
      undo.current = undo.current.slice(-80);
      redo.current = [];
      setHistoryTick((n) => n + 1);
    }
    gesture.current = null;
    if (rememberTimer.current !== null) remember();
  }, [remember]);
  const travel = useCallback(
    (forward = false) => {
      end();
      const source = forward ? redo.current : undo.current,
        dest = forward ? undo.current : redo.current;
      const next = source.pop();
      if (!next) return;
      dest.push(clone(ref.current));
      apply(next, false);
      setHistoryTick((n) => n + 1);
    },
    [apply, end],
  );
  const flush = useCallback(async (): Promise<number> => {
    if (blocked.current) throw new Error("请先处理保存冲突");
    if (busy.current) {
      await busy.current;
      return flush();
    }
    if (serial.current === ack.current) return revision.current;
    const snapshot = clone(ref.current),
      seq = serial.current,
      guard = scriptGuard.current;
    const source = guardMatchesDraft(guard, snapshot) ? guard : undefined;
    setStatus("saving");
    setError("");
    const work = saveDocument(project.id, snapshot, revision.current, source)
      .then((result) => {
        revision.current = result.revision;
        ack.current = seq;
        if (scriptGuard.current === guard) scriptGuard.current = undefined;
        if (alive.current) {
          if (serial.current === seq) {
            const serverDraft = {
              title: result.title,
              document: result.document,
            };
            if (!draftEquals(ref.current, serverDraft)) {
              ref.current = serverDraft;
              setValue(ref.current);
            }
          }
          setStatus(serial.current === seq ? "saved" : "dirty");
          remember();
        }
        return revision.current;
      })
      .catch((e) => {
        const conflict = saveConflict(e, source);
        const saveError = conflict ?? e;
        if (alive.current) {
          if (conflict) {
            blocked.current = true;
            setStatus("conflict");
          } else setStatus("error");
          setError(saveError.message);
        }
        throw saveError;
      })
      .finally(() => {
        busy.current = null;
      });
    busy.current = work;
    await work;
    if (serial.current !== ack.current) return flush();
    return revision.current;
  }, [project.id, remember]);
  useEffect(() => {
    if (status !== "dirty") return;
    const timer = setTimeout(() => {
      if (!gesture.current) void flush().catch(() => {});
    }, 800);
    return () => clearTimeout(timer);
  }, [value, status, historyTick, flush]);
  const applyRemoteRefresh = useCallback((update: Project) => {
    // A whole-document undo against the new revision would erase another member's edits.
    undo.current = [];
    redo.current = [];
    const pending = pendingAssistantUndo.current;
    if (pending) {
      // The first refresh leaves one snapshot until receipts account for all of its revisions.
      pending.before ??= clone(ref.current);
      if (update.revision <= pending.confirmedRevision) undo.current = [...pending.priorUndo, pending.before];
    }
    ref.current = { title: update.title, document: update.document };
    revision.current = update.revision;
    setHistoryTick((n) => n + 1);
    setValue(ref.current);
  }, []);
  const refreshFromRemote = useCallback(async () => {
    function canReceive() {
      return alive.current && !document.hidden && !blocked.current && !busy.current &&
        !gesture.current && !localInteractions.current && serial.current === ack.current;
    }
    if (!canReceive()) return;
    const started = serial.current, version = revision.current;
    try {
      const update = await api<Project | {revision:number}>(
        `/api/canvases/${project.id}/changes?since=${version}`,
      );
      if (!canReceive() || started !== serial.current || version !== revision.current ||
          !("document" in update) || update.revision <= version) return;
      applyRemoteRefresh(update);
    } catch {
      // Keep the last confirmed revision offline and resume on the next tick or focus.
    }
  }, [project.id, applyRemoteRefresh]);
  useEffect(() => {
    let fetching = false;
    const check = () => {
      if (fetching) return;
      fetching = true;
      void refreshFromRemote().finally(() => { fetching = false; });
    };
    const interval = window.setInterval(check, 2500);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange",check);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange",check);
    };
  }, [refreshFromRemote]);
  useEffect(() => {
    alive.current = true;
    const persistPending = () => {
      if (serial.current !== ack.current) remember();
    };
    const before = (event: BeforeUnloadEvent) => {
      if (allowUnload.current) {
        allowUnload.current = false;
        return;
      }
      if (serial.current !== ack.current) {
        remember();
        event.preventDefault();
        event.returnValue = "";
      }
    };
    const onVisibility = () => {
      if (document.hidden) persistPending();
    };
    window.addEventListener("beforeunload", before);
    window.addEventListener("pagehide", persistPending);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      alive.current = false;
      if (rememberTimer.current !== null) {
        clearTimeout(rememberTimer.current);
        rememberTimer.current = null;
      }
      window.removeEventListener("beforeunload", before);
      window.removeEventListener("pagehide", persistPending);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [remember]);
  const keepLocalConflict = (message: string) => {
    if (serial.current === ack.current) serial.current++;
    blocked.current = true;
    setStatus("conflict");
    setError(message);
    remember();
  };
  const acknowledgeRemote = (result: Draft & {revision: number}) => {
    revision.current = result.revision;
    ref.current = { title: result.title, document: result.document };
    setValue(ref.current);
    serial.current++;
    ack.current = serial.current;
    setStatus("saved");
    remember();
  };
  const acceptRemote = (result: Project, expectedDraft: string, operation = "采用回答", assistant?: AssistantUndo) => {
    if (result.revision <= revision.current) return;
    if (JSON.stringify(ref.current) !== expectedDraft) {
      keepLocalConflict(operation + "期间画布发生了修改，请先处理保存冲突。");
      throw new Error("画布有新的本地修改，请先处理保存冲突");
    }
    if (assistant) {
      assistant.before ??= clone(ref.current);
      undo.current = [...assistant.priorUndo, assistant.before];
    } else {
      pendingAssistantUndo.current = null;
      undo.current.push(clone(ref.current));
    }
    redo.current = []; setHistoryTick(n => n + 1);
    acknowledgeRemote(result);
  };
  const syncScript = async (update: (document: Doc) => Doc, getSource: () => ScriptSyncSource) => {
    if (scriptGuard.current) await flush();
    while (busy.current) await busy.current;
    if (blocked.current) throw new Error("请先处理保存冲突");

    const attempt = async (retry: boolean): Promise<number> => {
      const before = ref.current, seq = serial.current, version = revision.current;
      const baseline = JSON.stringify(before);
      const next = { ...before, document: update(before.document) };
      const source = getSource();
      const guard = { script_id: source.id, script_revision: source.revision, script_name: source.name };
      const canRebase = () => alive.current && !blocked.current && !gesture.current && !localInteractions.current &&
        serial.current === seq && ack.current === seq && revision.current === version;
      setStatus("saving");
      setError("");
      let result;
      try {
        result = await saveDocument(project.id, next, version, guard, source.markdown);
      } catch (error) {
        const conflict = saveConflict(error, guard);
        if (!conflict) throw error;
        if (error instanceof ApiError && error.message === canvasConflict && canRebase()) {
          // Only the generated candidate was pending. Recompute it against the collaborator's committed graph.
          const latest = await api<Project>(`/api/canvases/${project.id}`);
          if (canRebase()) {
            applyRemoteRefresh(latest);
            if (retry) return attempt(false);
            throw new Error("画布已再次更新，请重新检查同步预览");
          }
        }
        // Keep the reviewed graph on a source conflict, or the artist's newer draft if they edited meanwhile.
        if (ref.current === before && seq === ack.current && !gesture.current && !localInteractions.current)
          apply(next, true, guard);
        keepLocalConflict(conflict.message);
        throw conflict;
      }
      if (result.script) source.onSaved(result.script);
      if (result.revision > revision.current) {
        if (JSON.stringify(ref.current) !== baseline) {
          const message = "剧本和画布已同步，提交期间的本地画布修改已保留，请先处理保存冲突。";
          keepLocalConflict(message);
          throw new Error(message);
        }
        pendingAssistantUndo.current = null;
        if (!draftEquals(before, result)) recordUndo(before, result);
        acknowledgeRemote(result);
      }
      return result.revision;
    };

    const work = attempt(true);
    busy.current = work;
    try {
      return await work;
    } catch (error) {
      if (!blocked.current) setStatus(hasUnsavedChanges() ? "dirty" : "saved");
      throw error;
    } finally {
      busy.current = null;
    }
  };
  const reload = () => {
    ack.current = serial.current;
    blocked.current = false;
    localStorage.removeItem(key);
    location.reload();
  };
  const prepareAssistantUndo = (baseRevision: number) => {
    if (!alive.current || baseRevision !== revision.current || busy.current || blocked.current ||
        hasUnsavedChanges() || pendingAssistantUndo.current?.baseRevision === baseRevision) return;
    pendingAssistantUndo.current = { baseRevision, confirmedRevision: baseRevision, priorUndo: undo.current.slice(-79) };
  };
  const confirmAssistantUndo = (firstRevision: number, target: number) => {
    const pending = pendingAssistantUndo.current;
    if (!pending || firstRevision > pending.baseRevision + 1 || target <= pending.confirmedRevision ||
        blocked.current || hasUnsavedChanges()) return;
    pending.confirmedRevision = target;
    if (!pending.before || target !== revision.current) return;
    undo.current = [...pending.priorUndo, pending.before];
    setHistoryTick((n) => n + 1);
  };
  const syncAssistantRevision = async (firstRevision: number, target: number) => {
    if (!alive.current) return;
    confirmAssistantUndo(firstRevision, target);
    const version = revision.current;
    if (target <= version) return;
    const started = serial.current;
    const before = JSON.stringify(ref.current);
    const saved = await api<Project>(`/api/canvases/${project.id}`);
    if (!alive.current || saved.revision < target || saved.revision <= revision.current || busy.current) return;
    if (hasUnsavedChanges() || blocked.current) {
      blocked.current = true;
      setStatus("conflict");
      setError("助手已更新画布，本地修改已保留。");
      remember();
      throw new Error("助手已更新画布，本地修改已保留。");
    }
    if (gesture.current || localInteractions.current) return;
    // Whole-document undo requires the receipt to account for every revision applied here.
    if (saved.revision === target && firstRevision <= version + 1 &&
        revision.current === version && serial.current === started) {
      const pending = pendingAssistantUndo.current;
      acceptRemote(saved, before, "助手编辑", pending && pending.confirmedRevision >= target ? pending : undefined);
    } else {
      applyRemoteRefresh(saved);
    }
  };
  const leave = (url: string) => {
    allowUnload.current = true;
    location.assign(url);
  };
  return {
    value,
    ref,
    revision,
    editVersion: serial,
    change,
    begin,
    end,
    travel,
    flush,
    syncScript,
    remember,
    leave,
    status,
    error,
    reload,
    acceptRemote,
    refreshFromRemote,
    prepareAssistantUndo,
    syncAssistantRevision,
    canUndo: undo.current.length > 0,
    canRedo: redo.current.length > 0,
    dirty: hasUnsavedChanges(),
    hasUnsavedChanges,
    deferRemoteRefresh,
  };
}
