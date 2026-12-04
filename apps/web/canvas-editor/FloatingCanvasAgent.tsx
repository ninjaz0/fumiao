import {createPortal} from "react-dom";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AtSign, FileText, Layers, MessageSquare, Grip, X, Plus, Maximize2, Minimize2 } from "lucide-react";
import {
  ChatWorkspace,
  type ApplyOptions,
  type Message,
} from "./chat/ChatWorkspace";
import { scriptApi } from "./script-api";
import type { ScriptDocumentSummary } from "@fumiao/web-compat/script-documents.js";
import type { CanvasNode, Job } from "./types";

type WindowRect = { left: number; top: number; width: number; height: number };
function fitWindow(rect?: WindowRect): WindowRect {
  const vw = typeof window === "undefined" ? 1024 : window.innerWidth;
  const vh = typeof window === "undefined" ? 768 : window.innerHeight;
  const margin = vw <= 600 ? 8 : 16;
  const maxW = Math.max(1, vw - 2 * margin),
    maxH = Math.max(1, vh - 2 * margin);
  const width = Math.min(
    maxW,
    Math.max(280, rect?.width ?? Math.min(420, maxW)),
  );
  const height = Math.min(
    maxH,
    Math.max(280, rect?.height ?? Math.min(600, Math.round(vh * 0.72))),
  );
  return {
    width,
    height,
    left: Math.max(margin, Math.min(rect?.left ?? vw, vw - width - margin)),
    top: Math.max(margin, Math.min(rect?.top ?? vh, vh - height - margin)),
  };
}

export function FloatingCanvasAgent({
  portalHost,
  allowedModels,
  onPose,
  draftSuggestion,
  visible,
  onClose,
  workspace,
  userId,
  isAdmin,
  projectId,
  configureHref,
  onConfigureModels,
  onRecharge,
  selectedNodes,
  activeScript,
  canvasNodes,
  runs,
  flushScripts,
  getCanvasRevision,
  onCanvasSend,
  onCanvasRevision,
  onApplyChatToCanvas,
  onNotify,
}: {
  allowedModels?:string[];
  onPose?:(reply:string)=>Promise<void>;
  draftSuggestion?:{id:string;text:string};
  portalHost?:HTMLElement|null;
  visible: boolean;
  onClose: () => void;
  workspace: number;
  userId: number;
  isAdmin: boolean;
  projectId: string;
  configureHref?: string;
  onConfigureModels?: (
    event: React.MouseEvent<HTMLButtonElement | HTMLAnchorElement>,
  ) => void;
  onRecharge: () => void;
  selectedNodes: CanvasNode[];
  activeScript: { id: string; path: string; body_md: string } | null;
  canvasNodes: CanvasNode[];
  runs: ReadonlyMap<number, Job>;
  flushScripts?: (docIds: string[]) => Promise<void>;
  getCanvasRevision: () => Promise<number>;
  onCanvasSend: (revision: number) => void;
  onCanvasRevision: (firstRevision: number, lastRevision: number) => Promise<void>;
  onApplyChatToCanvas: (
    cid: string,
    message: Message,
    mode: "new" | "replace",
    options?: ApplyOptions,
  ) => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const selectedNode =
    selectedNodes.length === 1 ? selectedNodes[0] : undefined;
  const [canvasRect, setCanvasRect] = useState(() => fitWindow());
  const [stageRect, setStageRect] = useState(() => fitWindow());
  const [stageHeader,setStageHeader]=useState<HTMLDivElement|null>(null);
  const [conversationTitle,setConversationTitle]=useState("新会话");
  const [stageExpanded, setStageExpanded] = useState(false);
  const stageMoved = useRef(false);
  const rect = portalHost ? stageRect : canvasRect;
  const setRect = portalHost ? setStageRect : setCanvasRect;
  useLayoutEffect(() => {
    if (!portalHost) {stageMoved.current=false;return;}
    const align = () => {
      if (stageMoved.current && !stageExpanded) {setStageRect(r=>fitWindow(r));return;}
      const area = portalHost.getBoundingClientRect();
      const width = Math.max(1,Math.min(area.width-16,stageExpanded?720:400));
      const height = Math.max(1,Math.min(area.height-24,stageExpanded?720:480));
      setStageRect(fitWindow({width,height,left:area.left+(area.width-width)/2,top:area.bottom-height-16}));
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(portalHost);
    window.addEventListener("resize",align);
    return () => {observer.disconnect();window.removeEventListener("resize",align);};
  }, [portalHost,stageExpanded]);
  const gesture = useRef<{
    x: number;
    y: number;
    rect: WindowRect;
    resize: boolean;
    next?: WindowRect;
  } | null>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const dragHandle = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const fit = () => setCanvasRect((current) => fitWindow(current));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  useEffect(() => {
    if (!visible) return;
    // Land in the message box so typing starts at once; never on ✕, where the
    // next Space or Enter would close the assistant again.
    const frame = requestAnimationFrame(() => {
      const input = panelRef.current?.querySelector<HTMLElement>(
        "textarea:not(:disabled)",
      );
      (input ?? dragHandle.current)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [visible]);

  const [mentionOpen, setMentionOpen] = useState(false);
  const [scriptList, setScriptList] = useState<ScriptDocumentSummary[]>([]);
  const [pinnedMentions, setPinnedMentions] = useState<
    {
      key: string;
      kind: "script" | "node";
      id: string;
      label: string;
      snippet: string;
    }[]
  >([]);

  useEffect(() => {
    if (!mentionOpen) return;
    void scriptApi
      .list()
      .then((r) =>
        setScriptList(r.items.filter((i) => i.entry_type === "file")),
      )
      .catch(() => {});
  }, [mentionOpen]);

  const windowHandle = (resize: boolean) => ({
    onPointerDown(e: React.PointerEvent<HTMLElement>) {
      if (e.button !== 0) return;
      e.preventDefault();
      if (portalHost) stageMoved.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      gesture.current = { x: e.clientX, y: e.clientY, rect, resize };
    },
    onPointerMove(e: React.PointerEvent<HTMLElement>) {
      const drag = gesture.current;
      if (!drag || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const dx = e.clientX - drag.x,
        dy = e.clientY - drag.y;
      const r = drag.rect;
      const next = fitWindow(
        drag.resize
          ? { ...r, width: r.width + dx, height: r.height + dy }
          : { ...r, left: r.left + dx, top: r.top + dy },
      );
      // Follow the pointer by writing the window's box directly; the chat inside
      // re-renders once, when the gesture ends.
      drag.next = next;
      const style = panelRef.current?.style;
      if (style) {
        style.left = next.left + "px";
        style.top = next.top + "px";
        style.width = next.width + "px";
        style.height = next.height + "px";
      }
    },
    onLostPointerCapture() {
      const next = gesture.current?.next;
      gesture.current = null;
      if (next) setRect(next);
    },
    onKeyDown(e: React.KeyboardEvent<HTMLElement>) {
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key))
        return;
      e.preventDefault();
      e.stopPropagation();
      const dx = e.key === "ArrowRight" ? 16 : e.key === "ArrowLeft" ? -16 : 0;
      const dy = e.key === "ArrowDown" ? 16 : e.key === "ArrowUp" ? -16 : 0;
      setRect((r) =>
        fitWindow(
          resize
            ? { ...r, width: r.width + dx, height: r.height + dy }
            : { ...r, left: r.left + dx, top: r.top + dy },
        ),
      );
    },
  });
  const addMention = (
    kind: "script" | "node",
    id: string,
    label: string,
    snippet: string,
  ) => {
    const key = `${kind}:${id}`;
    const already = pinnedMentions.some((m) => m.key === key);
    const dropped =
      !already && pinnedMentions.length >= 5 ? pinnedMentions[0] : undefined;
    setPinnedMentions((prev) =>
      prev.some((m) => m.key === key)
        ? prev
        : [...prev.slice(-4), { key, kind, id, label, snippet }],
    );
    setMentionOpen(false);
    onNotify(
      already
        ? `@${label} 已在引用中`
        : dropped
          ? `已引用 @${label}。最多同时引用 5 项，已移除最早的 @${dropped.label}`
          : `已引用 @${label}，提问时会一并发给助手`,
    );
  };

  const contextStrip = (<div className="fm-agent-context-strip">
          {activeScript && (
            <span
              className="fm-agent-ctx-chip"
              title={`当前打开剧本：${activeScript.path}`}
            >
              <FileText size={12} />
              {activeScript.path.split("/").at(-1)}
            </span>
          )}
          {selectedNodes.length > 0 && (
            <span
              className="fm-agent-ctx-chip"
              title={selectedNodes.map((n) => n.title).join("、")}
            >
              <Layers size={12} />
              {selectedNode?.title || `已选 ${selectedNodes.length} 个节点`}
            </span>
          )}
          {pinnedMentions.map((m) => {
            const missingNode =
              m.kind === "node" && !canvasNodes.some((n) => n.id === m.id);
            return (
              <span
                key={m.key}
                className="fm-agent-ctx-chip pinned"
                title={
                  missingNode
                    ? `节点「${m.label}」已从当前画布移除，发送时会自动忽略`
                    : `@${m.label}`
                }
              >
                @{m.label}
                {missingNode ? "（已移除）" : ""}
                <button
                  type="button"
                  aria-label={`移除引用 ${m.label}`}
                  onClick={() =>
                    setPinnedMentions((prev) =>
                      prev.filter((item) => item.key !== m.key),
                    )
                  }
                >
                  <X size={10} />
                </button>
              </span>
            );
          })}

          <div className="fm-agent-mention-wrap">
            <button
              type="button"
              hidden={!!portalHost}
              className="fm-agent-mention-btn"
              onClick={() => setMentionOpen((v) => !v)}
            >
              <AtSign size={12} />
              引用剧本/节点
            </button>
            {mentionOpen && (
              <div className="fm-agent-mention-popover">
                <div className="fm-mention-group-label">工作区剧本文档</div>
                {scriptList.length === 0 ? (
                  <div className="fm-mention-empty">暂无剧本文档</div>
                ) : (
                  scriptList.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() =>
                        addMention("script", s.id, s.name, s.preview)
                      }
                    >
                      <FileText size={13} />
                      <span>{s.path}</span>
                    </button>
                  ))
                )}
                <div className="fm-mention-group-label">当前画布节点</div>
                {canvasNodes.length === 0 ? (
                  <div className="fm-mention-empty">画布暂无节点</div>
                ) : (
                  canvasNodes.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() =>
                        addMention("node", n.id, n.title, n.text || n.prompt)
                      }
                    >
                      <Layers size={13} />
                      <span>{n.title}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>);

  const panel = (
    <aside
      ref={panelRef}
      className="fm-floating-agent"
      data-stage={portalHost ? true : undefined}
      aria-label="AI 创作助手"
      hidden={!visible}
      style={rect}
    >
      <header className="fm-floating-agent-head">
        <button
          ref={dragHandle}
          type="button"
          className="fm-agent-drag"
          aria-label="移动 AI 创作助手"
          {...windowHandle(false)}
        >
          {portalHost ? conversationTitle : <><MessageSquare size={16}/> AI 创作助手</>}
        </button>
        {portalHost && <div className="wb-stage-chat-actions" ref={setStageHeader}/>}
        {portalHost && <button className="icon-button" aria-label={stageExpanded?"还原导演台对话尺寸":"放大导演台对话"} onClick={()=>{stageMoved.current=false;setStageExpanded(v=>!v);}}>
          {stageExpanded?<Minimize2 size={15}/>:<Maximize2 size={15}/>}
        </button>}
        <button
          ref={closeBtn}
          type="button"
          className="icon-button"
          aria-label="收起 AI 创作助手"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>
      <div className="fm-floating-agent-chat">
        {!portalHost && contextStrip}

        <div className="fm-agent-chat-host">
          <ChatWorkspace onPose={onPose} allowedModels={allowedModels}
            compact
            draftSuggestion={draftSuggestion}
            stage={Boolean(portalHost)}
            stageHeader={portalHost ? stageHeader : null}
            onConversationTitle={portalHost ? setConversationTitle : undefined}
            composerLeading={portalHost && <div className="wb-stage-context" onKeyDown={e=>{if(e.key==="Escape" && mentionOpen){e.stopPropagation();setMentionOpen(false);}}}><button type="button" className="fm-chat-icon wb-stage-add-context" aria-label="引用剧本或画布节点" aria-expanded={mentionOpen} onClick={()=>setMentionOpen(v=>!v)}><Plus size={17}/></button>{mentionOpen && contextStrip}</div>}
            canvasRuns={runs}
            onCanvasSend={onCanvasSend}
            onCanvasRevision={onCanvasRevision}
            workspace={workspace}
            userId={userId}
            isAdmin={isAdmin}
            configureHref={configureHref}
            onConfigureModels={onConfigureModels}
            onRecharge={onRecharge}
            project={projectId}
            nodeTitle={
              selectedNode?.title ||
              (activeScript
                ? `剧本 · ${activeScript.path.split("/").at(-1)}`
                : "画布与剧本助手")
            }
            getContext={async () => {
              const scriptIds = [
                ...(activeScript ? [activeScript.id] : []),
                ...pinnedMentions
                  .filter((m) => m.kind === "script")
                  .map((m) => m.id),
              ]
                .filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i)
                .slice(0, 6);
              if (scriptIds.length && flushScripts) {
                await flushScripts(scriptIds);
              }
              const nodeIds = [
                ...(selectedNode ? [selectedNode.id] : []),
                ...pinnedMentions
                  .filter((m) => m.kind === "node")
                  .map((m) => m.id),
              ]
                .filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i)
                .slice(0, 6);
              return {
                project: projectId,
                canvas_assistant: true,
                node: "",
                selected_node_ids: selectedNodes.map((n) => n.id),
                expected_revision: await getCanvasRevision(),
                ...(scriptIds.length ? { script_ids: scriptIds } : {}),
                ...(nodeIds.length ? { node_ids: nodeIds } : {}),
              };
            }}
            onApply={async (cid, message, mode, options) => {
              await onApplyChatToCanvas(cid, message, mode, options);
            }}
          />
        </div>
      </div>
      <button
        type="button"
        className="fm-agent-resize-handle"
        aria-label="调整助手窗口大小"
        {...windowHandle(true)}
      >
        <Grip size={14} />
      </button>
    </aside>
  );
  return portalHost ? createPortal(panel,portalHost) : panel;
}
