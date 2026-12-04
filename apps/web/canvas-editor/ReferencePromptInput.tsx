import { canvasNodeTextLimit } from "@fumiao/plugin-sdk/canvas-limits.js";
import { useMemo, useRef, useState, type KeyboardEventHandler } from "react";
export type PictureMention = { id: string; label: string; token: string };

export function pictureMentions(ids: string[], query: string | null): PictureMention[] {
  if (query === null) return [];
  const search = query.trim().toLowerCase();
  return ids.map((id, index) => ({
    id,
    label: `图${index + 1}`,
    token: `<Picture ${index + 1}>`,
  })).filter(({ label, token }) =>
    label.includes(search) || token.slice(1, -1).toLowerCase().includes(search),
  ).slice(0, 8);
}

export function PictureMentionMenu({ candidates, active, choose }: {
  candidates: PictureMention[];
  active: number;
  choose: (candidate: PictureMention) => void;
}) {
  if (!candidates.length) return null;
  return (
    <div className="fm-mention-menu" role="listbox" aria-label="引用参考图">
      {candidates.map((item, index) => (
        <button key={item.id} type="button" role="option" aria-selected={index === active}
          className={"fm-mention-item" + (index === active ? " active" : "")}
          onMouseDown={(event) => { event.preventDefault(); choose(item); }}>
          <img src={`/media/${item.id}?variant=thumb`} alt=""
            onError={(event) => { event.currentTarget.src = `/media/${item.id}`; }} />
          <span className="fm-mention-label">@{item.label}</span>
        </button>
      ))}
    </div>
  );
}

export function ReferencePromptInput({
  value,
  refImages = [],
  placeholder = "输入提示词，键入 @ 引用参考图",
  rows = 3,
  maxLength = canvasNodeTextLimit,
  ariaLabel = "生成提示词",
  onChange,
  onFocus,
  onBlur,
  onKeyDown,
}: {
  value: string;
  refImages?: string[];
  placeholder?: string;
  rows?: number;
  maxLength?: number;
  ariaLabel?: string;
  onChange: (next: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onKeyDown: KeyboardEventHandler<HTMLTextAreaElement>;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [mentionQuery, setMentionQuery] = useState<{
    start: number;
    end: number;
    query: string;
  } | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);

  const candidates = useMemo(
    () => pictureMentions(refImages, mentionQuery?.query ?? null),
    [refImages, mentionQuery],
  );

  const detectMention = (text: string, caret: number) => {
    const before = text.slice(0, caret);
    const match = before.match(/(?:^|[\s，。；、])@([^\s@]{0,24})$/);
    if (!match) {
      setMentionQuery(null);
      return;
    }
    const atIndex = before.lastIndexOf("@");
    setMentionQuery({ start: atIndex, end: caret, query: match[1] });
    setActiveIdx(0);
  };

  const applyCandidate = (cand: PictureMention) => {
    if (!mentionQuery) return;
    const insertion = `${cand.token} `;
    const next = (
      value.slice(0, mentionQuery.start) +
      insertion +
      value.slice(mentionQuery.end)
    ).slice(0, maxLength);
    onChange(next);
    const nextCaret = mentionQuery.start + insertion.length;
    setMentionQuery(null);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el && document.activeElement === el) el.setSelectionRange(nextCaret, nextCaret);
    });
  };

  return (
    <div className="fm-ref-prompt-wrap">
      <textarea
        ref={textareaRef}
        className="composer-prompt fm-ref-prompt"
        aria-label={ariaLabel}
        rows={rows}
        maxLength={maxLength}
        placeholder={placeholder}
        value={value}
        onFocus={onFocus}
        onBlur={() => {
          setTimeout(() => setMentionQuery(null), 150);
          onBlur?.();
        }}
        onChange={(e) => {
          const next = e.target.value;
          onChange(next);
          detectMention(next, e.target.selectionStart ?? next.length);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          onKeyDown(e);
          if (e.defaultPrevented || !mentionQuery || !candidates.length) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActiveIdx((i) => (i + 1) % candidates.length);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActiveIdx((i) => (i - 1 + candidates.length) % candidates.length);
          } else if (e.key === "Enter" || e.key === "Tab") {
            e.preventDefault();
            applyCandidate(candidates[activeIdx] ?? candidates[0]);
          } else if (e.key === "Escape") {
            // The list takes this Escape; the composer folds on the next.
            e.preventDefault();
            setMentionQuery(null);
          }
        }}
      />
      <PictureMentionMenu candidates={candidates} active={activeIdx} choose={applyCandidate} />
    </div>
  );
}
