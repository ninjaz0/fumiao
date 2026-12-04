import { AtSign, FileText, Layers } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type RefObject } from "react";
import type { ScriptDocumentSummary } from "@fumiao/web-compat/script-documents.js";
import { scriptApi } from "../script-api";
import {
  createNativeDraftHistory, editChatDraft, restoreDraftSnapshot, type ChatDraft, type ChatReference, type DraftEdit,
  type DraftMention, type DraftRange, type HistoryCommand,
} from "./mentions";

type NodeSummary = { id: string; title: string };
export type CanvasReferences = {
  nodes: NodeSummary[];
  selected: NodeSummary[];
  script: { id: string; path: string } | null;
};
export type ChatTextField = Omit<ComponentProps<"textarea">, "value"> & { value: string; maxLength: number };

type Props = {
  references: CanvasReferences;
  draft: ChatDraft;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  mentionButtonRef: (element: HTMLButtonElement | null) => void;
  field: ChatTextField;
  onDraft: (draft: ChatDraft, pasted?: boolean) => void;
};

function selectionOf(el: HTMLTextAreaElement): DraftRange {
  return { start: el.selectionStart, end: el.selectionEnd };
}

export function CanvasMentionInput({ references, draft, inputRef, mentionButtonRef, field, onDraft }: Props) {
  const { mentions } = draft;
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const nextSelection = useRef<DraftRange | null>(null);
  const selectionBeforeInput = useRef<DraftRange | undefined>(undefined);
  const lastTyping = useRef<{ text: string; caret: number } | null>(null);
  const compositionEdited = useRef(false);
  const pickerEdit = useRef<DraftEdit | null>(null);
  // Persisted snapshots survive remounts. Only edits on this textarea belong to its native stack.
  const nativeHistory = useRef(createNativeDraftHistory());
  const [range, setRange] = useState<{ start: number; end: number } | null>(null);
  const [active, setActive] = useState(0);
  const [scripts, setScripts] = useState<ScriptDocumentSummary[]>([]);
  const [scriptStatus, setScriptStatus] = useState<"loading" | "ready" | "failed">("loading");
  const open = range !== null;
  useEffect(() => {
    if (!open) return;
    let current = true;
    setScriptStatus("loading");
    void scriptApi.list().then(({ items }) => {
      if (current) {
        setScripts(items.filter(item => item.entry_type === "file"));
        setScriptStatus("ready");
      }
    }, () => { if (current) setScriptStatus("failed"); });
    return () => { current = false; };
  }, [open]);
  useLayoutEffect(() => {
    if (nextSelection.current) {
      inputRef.current?.setSelectionRange(nextSelection.current.start, nextSelection.current.end);
      nextSelection.current = null;
    }
  }, [draft, open, inputRef]);
  useLayoutEffect(() => {
    const el = inputRef.current!;
    const capture = () => { selectionBeforeInput.current = selectionOf(el); };
    el.addEventListener("beforeinput", capture);
    return () => el.removeEventListener("beforeinput", capture);
  }, [inputRef]);

  const query = range ? field.value.slice(range.start + 1, range.end).toLowerCase() : "";
  const options: (ChatReference & { name: string })[] = open ? [
    ...references.nodes.map(node => ({ kind: "node" as const, id: node.id, label: node.title, name: node.title })),
    ...(scriptStatus === "ready" ? scripts : []).map(doc => ({ kind: "script" as const, id: doc.id, label: doc.name, name: doc.path })),
  ].filter(item => item.name.toLowerCase().includes(query)) : [];
  const index = Math.min(active, options.length - 1);
  const keys = new Set(mentions.map(m => m.kind + ":" + m.id));
  const unavailable = (item: ChatReference) => {
    if (keys.size >= 5 && !keys.has(item.kind + ":" + item.id)) return "已达引用上限";
    if (range && field.value.length - (range.end - range.start) + item.label.length + 2 > field.maxLength)
      return "超出字数上限";
    return "";
  };
  useEffect(() => {
    if (open) list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [open, index, query]);

  const detect = (el: HTMLTextAreaElement, event: InputEvent) => {
    const end = el.selectionStart;
    const match = el.value.slice(0, end).match(/[@＠][^\n\r\t@＠]*$/u);
    const start = match ? end - match[0].length : -1;
    // Continue an open query across spaces. After dismissal, only a newly
    // inserted @ can start another query, including when pasting a name.
    const insertedTrigger = event.inputType.startsWith("insert") && (event.data != null
      ? start >= end - event.data.length
      : field.value.slice(0, start + 1) !== el.value.slice(0, start + 1));
    if (!match || el.selectionEnd !== end ||
        (range?.start !== start && (!insertedTrigger || /[\w.+-]/.test(el.value[start - 1] || "")))) {
      setRange(null);
      return;
    }
    setRange({ start, end });
    setActive(0);
  };
  const replaceForPicker = (el: HTMLTextAreaElement, selection: DraftRange, insert: string, picked?: DraftMention) => {
    const edit = { selection, picked };
    const caret = selection.start + insert.length;
    lastTyping.current = null;
    // Changing the selection brackets this command so adjacent typing has its own undo unit.
    el.select();
    el.setSelectionRange(selection.start, selection.end);
    pickerEdit.current = edit;
    const native = document.execCommand?.("insertText", false, insert) ?? false;
    if (pickerEdit.current) {
      // Some editors do not emit input for scripted commands.
      const text = native ? el.value : draft.text.slice(0, selection.start) + insert + draft.text.slice(selection.end);
      nextSelection.current = { start: caret, end: caret };
      onDraft(editChatDraft(draft, text, caret, edit, native ? nativeHistory.current : undefined));
      pickerEdit.current = null;
    }
    if (native) {
      el.setSelectionRange(selection.start, caret);
      el.setSelectionRange(caret, caret);
    }
  };
  const pick = (option: ChatReference) => {
    const el = inputRef.current;
    if (!el || !range || unavailable(option)) return;
    el.focus();
    replaceForPicker(el, range, "@" + option.label + " ", {
      kind: option.kind, id: option.id, label: option.label, start: range.start,
    });
    setRange(null);
  };
  const startMention = () => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    if (range) { setRange(null); return; }
    const { start, end } = selectionOf(el);
    if (field.value.length - (end - start) + 1 > field.maxLength) return;
    replaceForPicker(el, { start, end }, "@");
    setRange({ start, end: start + 1 });
    setActive(0);
  };
  const restore = (command: HistoryCommand, selection: DraftRange, el?: HTMLTextAreaElement) => {
    const result = el && { text: el.value, selection: selectionOf(el) };
    const restored = restoreDraftSnapshot(draft, command, selection, nativeHistory.current, result);
    if (restored) {
      if (!result) {
        nativeHistory.current = createNativeDraftHistory();
        nextSelection.current = restored.selection;
      }
      onDraft(restored.draft);
    }
    lastTyping.current = null;
    setRange(null);
  };
  return (
    <div className="fm-agent-prompt">
      {(references.script || references.selected.length > 0) && <div className="fm-agent-draft-context">
        {references.script && <span title={references.script.path}><FileText size={12}/>{references.script.path.split("/").at(-1)}</span>}
        {references.selected.length > 0 && <span title={references.selected.map(n => n.title).join("、")}><Layers size={12}/>
          {references.selected.length === 1 ? references.selected[0].title : `已选 ${references.selected.length} 个节点`}
        </span>}
      </div>}
      <div className="fm-agent-prompt-field">
        <textarea {...field}
          aria-autocomplete="list" aria-controls={open ? listId : undefined}
          aria-activedescendant={open && index >= 0 ? listId + "-" + index : undefined}
          onChange={undefined}
          onInput={e => {
            const el = e.currentTarget, event = e.nativeEvent as InputEvent;
            const selection = selectionBeforeInput.current;
            selectionBeforeInput.current = undefined;
            if (draft.history && (event.inputType === "historyUndo" || event.inputType === "historyRedo")) {
              restore(event.inputType === "historyUndo" ? "undo" : "redo", selection || selectionOf(el), el);
              return;
            }
            const edit = pickerEdit.current;
            pickerEdit.current = null;
            const typing = !edit && event.inputType === "insertText" && event.data?.length === 1 && selection?.start === selection?.end;
            const coalesce = event.isComposing ? compositionEdited.current
              : !!(typing && lastTyping.current?.text === draft.text && lastTyping.current.caret === selection?.start);
            compositionEdited.current = event.isComposing;
            lastTyping.current = typing ? { text: el.value, caret: el.selectionStart } : null;
            const next = editChatDraft(draft, el.value, el.selectionStart, edit ?? { selection, coalesce }, nativeHistory.current);
            onDraft(next, event.inputType === "insertFromPaste");
            if (!edit) detect(el, event);
          }}
          onCompositionEnd={() => { compositionEdited.current = false; }}
          onBlur={() => { setRange(null); lastTyping.current = null; }}
          onSelect={e => {
            const el = e.currentTarget;
            if (el.selectionStart !== lastTyping.current?.caret || el.selectionEnd !== el.selectionStart) lastTyping.current = null;
            if (range && (el.selectionStart !== range.end || el.selectionEnd !== range.end)) setRange(null);
          }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
            if (draft.history && (e.metaKey || e.ctrlKey) && !e.altKey) {
              const key = e.key.toLowerCase();
              if (key === "z" || (e.ctrlKey && key === "y")) {
                e.stopPropagation();
                const command = key === "y" || e.shiftKey ? "redo" : "undo";
                const step = draft.history[command].at(-1);
                if (!step || (nativeHistory.current.groups.has(step) && document.queryCommandEnabled(command))) return;
                e.preventDefault();
                restore(command, selectionOf(e.currentTarget));
                return;
              }
            }
            if (range) {
              if (e.key === "Escape") {
                e.preventDefault(); e.stopPropagation(); setRange(null); return;
              }
              if (options.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                e.preventDefault(); setActive((index + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length); return;
              }
              if (!e.shiftKey && (e.key === "Enter" || (e.key === "Tab" && options[index] && !unavailable(options[index])))) {
                e.preventDefault();
                if (options[index]) pick(options[index]);
                else setRange(null);
                return;
              }
              if (["ArrowLeft", "ArrowRight", "Home", "End", "Tab"].includes(e.key)) setRange(null);
            }
            field.onKeyDown?.(e);
          }}
        />
        <button ref={mentionButtonRef} type="button" className="fm-chat-icon fm-agent-at" aria-label="引用剧本或画布节点"
          title="引用剧本或画布节点（@）" aria-haspopup="listbox" aria-expanded={open}
          onMouseDown={e => e.preventDefault()} onClick={startMention}><AtSign size={16}/></button>
      </div>
      {open && <div className="fm-agent-mention-popover">
        <div role="listbox" id={listId} ref={list} aria-label="引用剧本或画布节点">
          {options.map((option, i) => <button type="button" role="option" tabIndex={-1}
            key={option.kind + ":" + option.id} id={listId + "-" + i} aria-selected={i === index}
            aria-disabled={!!unavailable(option)} onMouseDown={e => e.preventDefault()} onClick={() => pick(option)}>
            {option.kind === "script" ? <FileText size={15}/> : <Layers size={15}/>}
            <span>{option.name}</span><small>{unavailable(option) || (option.kind === "script" ? "剧本" : "节点")}</small>
          </button>)}
        </div>
        {scriptStatus === "failed" && <p role="status">剧本载入失败，重新打开可重试</p>}
        {scriptStatus === "loading" && <p role="status">正在载入剧本…</p>}
        {scriptStatus === "ready" && !options.length && <p role="status">没有匹配的剧本或节点</p>}
        {keys.size >= 5 && <p role="status">每条消息最多手动引用 5 项</p>}
      </div>}
    </div>
  );
}
