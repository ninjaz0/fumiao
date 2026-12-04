export type ChatReference = { kind: "script" | "node"; id: string; label: string };
export type DraftMention = ChatReference & { start: number };
export type DraftRange = { start: number; end: number };
type DraftValue = { text: string; mentions: DraftMention[] };
type Snapshot = DraftValue & { selection: DraftRange };
export type HistoryCommand = "undo" | "redo";
type DraftHistory = Record<HistoryCommand, Snapshot[]>;
export type ChatDraft = DraftValue & { version?: string; history?: DraftHistory };
export type DraftEdit = { picked?: DraftMention; selection?: DraftRange; coalesce?: boolean };

// Editing a draft is also available in HTTP previews, outside a secure context.
const newDraftVersion = () => crypto.getRandomValues(new Uint32Array(4)).join("-");

function validMention(text: string, m: DraftMention) {
  return m && (m.kind === "script" || m.kind === "node") && typeof m.id === "string" &&
    typeof m.label === "string" && Number.isInteger(m.start) && m.start >= 0 &&
    text.startsWith("@" + m.label, m.start);
}

function validSnapshot(s: Snapshot) {
  return s && typeof s.text === "string" && Array.isArray(s.mentions) && s.mentions.every(m => validMention(s.text, m)) &&
    Number.isInteger(s.selection?.start) && Number.isInteger(s.selection.end) &&
    s.selection.start >= 0 && s.selection.start <= s.selection.end && s.selection.end <= s.text.length;
}

export function readChatDraft(key: string): ChatDraft {
  const text = sessionStorage.getItem(key) || "";
  const draft: ChatDraft = { text, mentions: [] };
  try {
    const mentions = JSON.parse(sessionStorage.getItem(key + "-mentions") || "[]");
    draft.mentions = mentions.filter((m: DraftMention) => validMention(text, m));
  } catch { /* The plain-text draft can still be restored. */ }
  try {
    const editor = JSON.parse(sessionStorage.getItem(key + "-editor") || "null");
    if (typeof editor?.version === "string") {
      draft.version = editor.version;
      const h = editor.history;
      if (Array.isArray(h?.undo) && Array.isArray(h.redo) && h.undo.every(validSnapshot) && h.redo.every(validSnapshot))
        draft.history = h;
    }
  } catch { /* Drafts from earlier versions have no editing history. */ }
  return draft;
}

export function storeChatDraft(key: string, { text, mentions, version, history }: ChatDraft) {
  if (text || history) sessionStorage.setItem(key, text);
  else sessionStorage.removeItem(key);
  if (mentions.length) sessionStorage.setItem(key + "-mentions", JSON.stringify(mentions));
  else sessionStorage.removeItem(key + "-mentions");
  if (version && (text || history)) {
    try {
      sessionStorage.setItem(key + "-editor", JSON.stringify({ version, history }));
    } catch {
      // Prioritize the current draft and its send receipt when history fills storage.
      sessionStorage.setItem(key + "-editor", JSON.stringify({ version }));
    }
  } else sessionStorage.removeItem(key + "-editor");
}

function appendSnapshot(entries: Snapshot[], { text, mentions }: ChatDraft, selection: DraftRange) {
  const result = [...entries.slice(-49), { text, mentions, selection: {
    start: Math.min(selection.start, text.length), end: Math.min(selection.end, text.length),
  } }];
  // Bound the space used by long pasted drafts as well as the number of edits.
  let remaining = 64_000;
  for (let i = result.length - 1; i >= 0; i--) {
    remaining -= result[i].text.length;
    if (remaining < 0) return result.slice(i + 1);
  }
  return result;
}

export function restoreDraftSnapshot(draft: ChatDraft, command: HistoryCommand, selection: DraftRange, index: number) {
  const history = draft.history;
  const target = history?.[command][index];
  if (!history || !target) return null;
  const back = command === "undo" ? "redo" : "undo";
  return {
    draft: {
      text: target.text, mentions: target.mentions, version: newDraftVersion(),
      history: { ...history, [command]: history[command].slice(0, index), [back]: appendSnapshot(history[back], draft, selection) },
    },
    selection: target.selection,
  };
}

// Prefer the actual pre-input selection. For IME composition and collapsed
// deletions the final caret disambiguates edits between identical labels.
export function editChatDraft(previous: ChatDraft, text: string, caret: number, edit: DraftEdit = {}): ChatDraft {
  const { selection, picked } = edit;
  if (text === previous.text && !picked && selection?.start === selection?.end) return previous;
  const version = newDraftVersion();
  if (!picked && !previous.mentions.length && !previous.history) return { text, mentions: [], version };
  const delta = text.length - previous.text.length;
  let start = 0, oldEnd = previous.text.length, newEnd = text.length;
  if (selection && selection.end + delta >= selection.start &&
      previous.text.slice(0, selection.start) === text.slice(0, selection.start) &&
      previous.text.slice(selection.end) === text.slice(selection.end + delta)) {
    start = selection.start;
    oldEnd = selection.end;
  } else {
    while (newEnd > caret && oldEnd > 0 && previous.text[oldEnd - 1] === text[newEnd - 1]) {
      oldEnd--;
      newEnd--;
    }
    const prefixLimit = Math.min(picked?.start ?? newEnd, oldEnd);
    while (start < prefixLimit && previous.text[start] === text[start]) start++;
  }
  const mentions: DraftMention[] = [];
  for (const mention of previous.mentions) {
    if (mention.start + mention.label.length + 1 <= start) mentions.push(mention);
    else if (mention.start >= oldEnd) mentions.push({ ...mention, start: mention.start + delta });
  }
  if (picked) {
    mentions.push(picked);
    mentions.sort((a, b) => a.start - b.start);
  }
  const undo = previous.history?.undo ?? [];
  return {
    text, mentions, version,
    history: {
      undo: edit.coalesce && undo.length && !previous.history?.redo.length
        ? undo : appendSnapshot(undo, previous, selection ?? { start: oldEnd, end: oldEnd }),
      redo: [],
    },
  };
}
