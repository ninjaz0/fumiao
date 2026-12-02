import { AtSign, FileText, Layers } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type RefObject } from "react";
import type { ScriptDocumentSummary } from "@fumiao/web-compat/script-documents.js";
import { scriptApi } from "../script-api";
import type { ChatReference, DraftMention } from "./mentions";

type NodeSummary = { id: string; title: string };
export type CanvasReferences = {
  nodes: NodeSummary[];
  selected: NodeSummary[];
  script: { id: string; path: string } | null;
};
export type ChatTextField = Omit<ComponentProps<"textarea">, "value"> & { value: string; maxLength: number };

type Props = {
  references: CanvasReferences;
  mentions: DraftMention[];
  inputRef: RefObject<HTMLTextAreaElement | null>;
  field: ChatTextField;
  onEdit: (text: string, caret: number, picked?: DraftMention) => void;
};

export function CanvasMentionInput({ references, mentions, inputRef, field, onEdit }: Props) {
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const nextCaret = useRef<number | null>(null);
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
    if (nextCaret.current !== null) {
      inputRef.current?.setSelectionRange(nextCaret.current, nextCaret.current);
      nextCaret.current = null;
    }
  }, [field.value, open, inputRef]);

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

  const detect = (el: HTMLTextAreaElement) => {
    const end = el.selectionStart;
    const match = el.value.slice(0, end).match(/[@＠]([^\s@＠]*)$/u);
    const start = match ? end - match[0].length : -1;
    // A mention may immediately follow Chinese text, but not an email username.
    if (!match || el.selectionEnd !== end || (range?.start !== start && /[\w.+-]/.test(el.value[start - 1] || ""))) {
      setRange(null);
      return;
    }
    setRange({ start, end });
    setActive(0);
  };
  const pick = (option: ChatReference) => {
    if (!range || unavailable(option)) return;
    const token = "@" + option.label + " ";
    const text = field.value.slice(0, range.start) + token + field.value.slice(range.end);
    const caret = range.start + token.length;
    nextCaret.current = caret;
    onEdit(text, caret, { kind: option.kind, id: option.id, label: option.label, start: range.start });
    setRange(null);
    inputRef.current?.focus();
  };
  const startMention = () => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    if (range) { setRange(null); return; }
    const start = el.selectionStart;
    const text = field.value.slice(0, start) + "@" + field.value.slice(el.selectionEnd);
    if (text.length > field.maxLength) return;
    nextCaret.current = start + 1;
    onEdit(text, start + 1);
    setRange({ start, end: start + 1 });
    setActive(0);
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
        <textarea {...field} ref={inputRef}
          aria-autocomplete="list" aria-controls={open ? listId : undefined}
          aria-activedescendant={open && index >= 0 ? listId + "-" + index : undefined}
          onChange={e => { field.onChange?.(e); detect(e.currentTarget); }}
          onBlur={() => setRange(null)}
          onSelect={e => {
            const el = e.currentTarget;
            if (range && (el.selectionStart !== range.end || el.selectionEnd !== range.end)) setRange(null);
          }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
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
        <button type="button" className="fm-chat-icon fm-agent-at" aria-label="引用剧本或画布节点"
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
