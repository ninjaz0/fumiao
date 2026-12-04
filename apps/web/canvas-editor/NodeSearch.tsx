import { useRef, useState } from "react";
import { Search, type LucideIcon } from "lucide-react";
import { workbenchNames } from "@fumiao/web-compat/canvas-workbench";
import { names, type CanvasNode } from "./types";

const kinds = { ...names, ...workbenchNames };
type SearchKind = keyof typeof kinds | "all";

export function NodeSearch({ nodes, icons, open }: {
  nodes: CanvasNode[];
  icons: Record<keyof typeof kinds, LucideIcon>;
  open: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<SearchKind>("all");
  const list = useRef<HTMLDivElement>(null);
  const term = query.trim().toLowerCase();
  const available = new Set(nodes.map(n => n.workbench?.kind ?? n.type));
  const matches = nodes.flatMap(node => {
    const type = node.workbench?.kind ?? node.type;
    if (kind !== "all" && type !== kind) return [];
    const detail = [node.text, node.prompt, node.narration_text,
      ...(node.dialogue_lines ?? []).map(line => [line.speaker, line.text].filter(Boolean).join(" · "))];
    const match = detail.find(text => text && text.toLowerCase().includes(term));
    if (term && !match && !node.title.toLowerCase().includes(term)) return [];
    const text = match ?? detail.find(Boolean) ?? "";
    const start = Math.max(0, text.toLowerCase().indexOf(term) - 18);
    const excerpt = (start ? "…" : "") + text.slice(start, start + 80);
    return [{ node, excerpt, label: kinds[type], Icon: icons[type] }];
  });

  return <>
    <div className="list-search">
      <Search size={17} />
      <input data-autofocus type="search" aria-label="搜索名称或文本" placeholder="搜索名称或文本" value={query}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || !matches.length) return;
          if (event.key === "Enter") {
            event.preventDefault();
            open(matches[0].node.id);
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            list.current?.querySelector("button")?.focus();
          }
        }} />
    </div>
    <div className="wb-filters" role="group" aria-label="节点类型">
      <button aria-pressed={kind === "all"} onClick={() => setKind("all")}>全部</button>
      {Object.entries(kinds).filter(([type]) => available.has(type as keyof typeof kinds) || type === kind).map(([type, name]) => (
        <button key={type} aria-pressed={kind === type} onClick={() => setKind(type as SearchKind)}>{name}</button>
      ))}
    </div>
    <div className="source-list" ref={list} onKeyDown={event => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const button = (event.target as HTMLElement).closest("button");
      if (!button) return;
      event.preventDefault();
      const next = event.key === "ArrowDown" ? button.nextElementSibling : button.previousElementSibling;
      if (next instanceof HTMLButtonElement) next.focus();
    }}>
      {matches.map(({ node, excerpt, label, Icon }) => (
        <button key={node.id} onClick={() => open(node.id)}>
          <Icon size={20} aria-hidden="true" />
          <span><strong>{node.title}</strong><small>{label}{excerpt && ` · ${excerpt}`}</small></span>
        </button>
      ))}
      {!matches.length && <div className="empty">
        <span role="status">{nodes.length ? "没有匹配的节点" : "画布上还没有节点"}</span>
        {nodes.length > 0 && (query || kind !== "all") && (
          <button type="button" className="secondary" onClick={() => { setQuery(""); setKind("all"); }}>
            清除筛选
          </button>
        )}
      </div>}
    </div>
  </>;
}
