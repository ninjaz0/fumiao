import {createPortal} from "react-dom";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MessageSquare, Grip, X, Maximize2, Minimize2 } from "lucide-react";
import {
  ChatWorkspace,
  type ApplyOptions,
  type Message,
} from "./chat/ChatWorkspace";
import type { CanvasNode, Job } from "./types";
import type { ApplyDirectorPlan } from "./workbench/director-plan";

type WindowRect = { left: number; top: number; width: number; height: number };
function windowMargin(width: number) {
  return width <= 600 ? 8 : 16;
}
function fitWindow(rect?: WindowRect): WindowRect {
  const vw = typeof window === "undefined" ? 1024 : window.innerWidth;
  const vh = typeof window === "undefined" ? 768 : window.innerHeight;
  const margin = windowMargin(vw);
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

function adjustWindow(rect: WindowRect, resize: boolean, dx: number, dy: number): WindowRect {
  if (!resize) return fitWindow({ ...rect, left: rect.left + dx, top: rect.top + dy });
  const margin = windowMargin(window.innerWidth);
  return fitWindow({
    ...rect,
    width: Math.min(rect.width + dx, window.innerWidth - margin - rect.left),
    height: Math.min(rect.height + dy, window.innerHeight - margin - rect.top),
  });
}

export function FloatingCanvasAgent({
  portalHost,
  director,
  allowedModels,
  onPose,
  draftSuggestion,
  dismissLayerRef,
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
}: {
  allowedModels?:string[];
  onPose?:(reply:string)=>Promise<void>;
  draftSuggestion?:{id:string;text:string};
  portalHost?:HTMLElement|null;
  dismissLayerRef?: React.RefObject<(() => boolean) | null>;
  director?: { node: string; revision: number; apply: ApplyDirectorPlan };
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
}) {
  const selectedNode =
    selectedNodes.length === 1 ? selectedNodes[0] : undefined;
  const [canvasRect, setCanvasRect] = useState(() => fitWindow());
  const [stageRect, setStageRect] = useState(() => fitWindow());
  const [headerActions,setHeaderActions]=useState<HTMLDivElement|null>(null);
  const [conversationTitle,setConversationTitle]=useState("");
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
    pointerId: number;
    x: number;
    y: number;
    rect: WindowRect;
    next?: WindowRect;
  } | null>(null);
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
  }, [visible, portalHost]);

  useLayoutEffect(() => () => {
    const drag = gesture.current;
    gesture.current = null;
    if (drag?.next) setRect(drag.next);
  }, [visible, setRect]);
  function finishGesture(event: React.PointerEvent<HTMLElement>) {
    const drag = gesture.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    gesture.current = null;
    if (drag.next) setRect(drag.next);
  }
  function followPointer(e: React.PointerEvent<HTMLElement>, resize: boolean) {
    const drag = gesture.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const next = adjustWindow(drag.rect, resize, e.clientX - drag.x, e.clientY - drag.y);
    drag.next = next;
    const style = panelRef.current!.style;
    style.left = next.left + "px";
    style.top = next.top + "px";
    style.width = next.width + "px";
    style.height = next.height + "px";
    style.setProperty("--agent-height", next.height + "px");
  }

  const windowHandle = (resize: boolean) => ({
    onPointerDown(e: React.PointerEvent<HTMLElement>) {
      if (e.button !== 0 || gesture.current) return;
      e.preventDefault();
      if (portalHost) stageMoved.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      gesture.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, rect };
    },
    onPointerMove(e: React.PointerEvent<HTMLElement>) {
      followPointer(e, resize);
    },
    onPointerUp(e: React.PointerEvent<HTMLElement>) {
      followPointer(e, resize);
      finishGesture(e);
    },
    onPointerCancel: finishGesture,
    onLostPointerCapture: finishGesture,
    onKeyDown(e: React.KeyboardEvent<HTMLElement>) {
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key))
        return;
      e.preventDefault();
      e.stopPropagation();
      const dx = e.key === "ArrowRight" ? 16 : e.key === "ArrowLeft" ? -16 : 0;
      const dy = e.key === "ArrowDown" ? 16 : e.key === "ArrowUp" ? -16 : 0;
      if (portalHost) stageMoved.current = true;
      setRect((r) => adjustWindow(r, resize, dx, dy));
    },
  });
  const panel = (
    <aside
      ref={panelRef}
      className="fm-floating-agent"
      data-stage={portalHost ? true : undefined}
      aria-label="AI 创作助手"
      hidden={!visible}
      inert={!visible}
      onKeyDown={e => {
        if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.stopPropagation();
        if (!dismissLayerRef?.current?.()) onClose();
      }}
      style={{ ...rect, "--agent-height": rect.height + "px" } as React.CSSProperties}
    >
      <header className="fm-floating-agent-head">
        <button
          ref={dragHandle}
          type="button"
          className="fm-agent-drag"
          aria-label="移动 AI 创作助手"
          title={conversationTitle || "AI 创作助手"}
          {...windowHandle(false)}
        >
          {portalHost ? conversationTitle || "新会话" : <><MessageSquare size={16}/><strong>AI 创作助手</strong></>}
        </button>
        <div className="fm-agent-header-actions" ref={setHeaderActions}/>
        {portalHost && <button className="icon-button" aria-label={stageExpanded?"还原导演台对话尺寸":"放大导演台对话"} onClick={()=>{stageMoved.current=false;setStageExpanded(v=>!v);}}>
          {stageExpanded?<Minimize2 size={15}/>:<Maximize2 size={15}/>}
        </button>}
        <button
          type="button"
          className="icon-button"
          aria-label="收起 AI 创作助手"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>
      <div className="fm-floating-agent-chat">
        <div className="fm-agent-chat-host">
          <ChatWorkspace key={director?.node ?? "canvas"} onPose={director ? undefined : onPose} allowedModels={allowedModels}
            compact
            dismissLayerRef={dismissLayerRef}
            draftSuggestion={director ? undefined : draftSuggestion}
            director={director}
            node={director?.node}
            headerActionsHost={headerActions}
            onConversationTitle={setConversationTitle}
            references={{ nodes: canvasNodes, selected: selectedNodes, script: activeScript }}
            canvasRuns={runs}
            onCanvasSend={director ? undefined : onCanvasSend}
            onCanvasRevision={director ? undefined : onCanvasRevision}
            workspace={workspace}
            userId={userId}
            isAdmin={isAdmin}
            configureHref={configureHref}
            onConfigureModels={onConfigureModels}
            onRecharge={onRecharge}
            project={projectId}
            getContext={async mentions => {
              const scriptIds = [
                ...(activeScript ? [activeScript.id] : []),
                ...mentions
                  .filter((m) => m.kind === "script")
                  .map((m) => m.id),
              ]
                .filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i)
                .slice(0, 6);
              if (scriptIds.length && flushScripts) {
                await flushScripts(scriptIds);
              }
              const nodeIds = [
                ...(!director && selectedNode ? [selectedNode.id] : []),
                ...mentions
                  .filter((m) => m.kind === "node")
                  .map((m) => m.id),
              ]
                .filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i)
                .slice(0, 6);
              return {
                project: projectId,
                node: "",
                ...(director ? { director_node: director.node } : {
                  canvas_assistant: true,
                  selected_node_ids: selectedNodes.map((n) => n.id),
                }),
                expected_revision: await getCanvasRevision(),
                ...(scriptIds.length ? { script_ids: scriptIds } : {}),
                ...(nodeIds.length ? { node_ids: nodeIds } : {}),
              };
            }}
            onApply={director ? undefined : onApplyChatToCanvas}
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
