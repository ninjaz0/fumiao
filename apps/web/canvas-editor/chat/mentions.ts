export type ChatReference = { kind: "script" | "node"; id: string; label: string };
export type DraftMention = ChatReference & { start: number };
export type DraftRange = { start: number; end: number };
type DraftValue = { text: string; mentions: DraftMention[] };
type Snapshot = DraftValue & { selection: DraftRange };
export type HistoryCommand = "undo" | "redo";
type DraftHistory = Record<HistoryCommand, Snapshot[]>;
type NativeResult = { text: string; selection: DraftRange };
type NativeDraftHistory = {
  groups: WeakMap<Snapshot, Snapshot[]>;
  redoRanges: DraftRange[];
  evictedRedoPrefix?: number;
};
const historyLimit = 50;
export function createNativeDraftHistory(): NativeDraftHistory {
  return { groups: new WeakMap(), redoRanges: [] };
}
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
  const result = [...entries.slice(1 - historyLimit), { text, mentions, selection: {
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

function mentionsOutsideEdit(previous: DraftValue, text: string, start: number, oldEnd: number) {
  const delta = text.length - previous.text.length;
  const mentions: DraftMention[] = [];
  for (const mention of previous.mentions) {
    if (mention.start + mention.label.length + 1 <= start) mentions.push(mention);
    else if (mention.start >= oldEnd) mentions.push({ ...mention, start: mention.start + delta });
  }
  return mentions;
}

function findNativeSnapshot(draft: ChatDraft, command: HistoryCommand, native: NativeDraftHistory, result: NativeResult) {
  const steps = draft.history![command];
  const { text, selection } = result;
  const oldEnd = selection.end - (text.length - draft.text.length);
  let start = selection.start;
  if (command === "undo") {
    // Undo selects the restored range. Redo collapses it to its end, even after the caret moves.
    if (native.redoRanges.length === historyLimit) {
      const oldest = native.redoRanges.shift()!;
      // Everything before this minimum survives every evicted redo.
      native.evictedRedoPrefix = Math.min(native.evictedRedoPrefix ?? oldest.start, oldest.start);
    }
    native.redoRanges.push(selection);
  } else {
    const range = native.redoRanges.pop();
    if (range) start = range.end === oldEnd ? range.start : 0;
    else start = native.evictedRedoPrefix ?? 0;
  }
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i], group = native.groups.get(step);
    if (!group) break;
    // A completed IME replacement can have the same text as its pre-composition snapshot.
    if (step.text === text) return { snapshot: step, keep: i };
    for (let j = group.length - 1; j >= 0; j--) {
      if (group[j].text === text) {
        const [snapshot] = group.splice(j);
        return { snapshot, keep: i + 1 };
      }
    }
    // A missing intermediate state could have the same text as an older draft with a different ID.
    if (group[0] !== step) break;
  }
  // Beyond the snapshot budget only carry current bindings across verified, untouched text.
  const prefix = start <= oldEnd && start <= selection.end && draft.text.slice(0, start) === text.slice(0, start) ? start : 0;
  const suffixStart = oldEnd >= prefix && draft.text.slice(oldEnd) === text.slice(selection.end) ? oldEnd : draft.text.length;
  const mentions = mentionsOutsideEdit(draft, text, prefix, suffixStart);
  return { snapshot: { text, mentions, selection }, keep: steps.length };
}

export function restoreDraftSnapshot(
  draft: ChatDraft, command: HistoryCommand, selection: DraftRange, native: NativeDraftHistory, result?: NativeResult,
) {
  const history = draft.history;
  if (!history) return null;
  const steps = history[command];
  const { snapshot, keep } = result ? findNativeSnapshot(draft, command, native, result)
    : { snapshot: steps.at(-1), keep: steps.length - 1 };
  if (!snapshot) return null;
  const back = command === "undo" ? "redo" : "undo";
  const inverse = appendSnapshot(history[back], draft, selection);
  const step = inverse.at(-1);
  if (result && step) native.groups.set(step, [step]);
  return {
    draft: {
      text: snapshot.text, mentions: snapshot.mentions, version: newDraftVersion(),
      history: { ...history, [command]: steps.slice(0, keep), [back]: inverse },
    },
    selection: snapshot.selection,
  };
}

// Prefer the actual pre-input selection. For IME composition and collapsed
// deletions the final caret disambiguates edits between identical labels.
export function editChatDraft(previous: ChatDraft, text: string, caret: number, edit?: DraftEdit, native?: NativeDraftHistory): ChatDraft {
  const { selection, picked, coalesce } = edit ?? {};
  if (text === previous.text && !picked && selection?.start === selection?.end) return previous;
  const version = newDraftVersion();
  // The canvas editor supplies edit metadata from the first keystroke, before any mention is picked.
  if (!edit && !previous.mentions.length && !previous.history) return { text, mentions: [], version };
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
  const mentions = mentionsOutsideEdit(previous, text, start, oldEnd);
  if (picked) {
    mentions.push(picked);
    mentions.sort((a, b) => a.start - b.start);
  }
  const prior = previous.history?.undo ?? [];
  const before = selection ?? { start: oldEnd, end: oldEnd };
  const grouped = coalesce && prior.length > 0 && !previous.history?.redo.length;
  const undo = grouped ? prior : appendSnapshot(prior, previous, before);
  const step = undo.at(-1);
  if (native) {
    native.redoRanges.length = 0;
    native.evictedRedoPrefix = undefined;
    if (step) native.groups.set(step, grouped ? appendSnapshot(native.groups.get(step) ?? [step], previous, before) : [step]);
  }
  return {
    text, mentions, version,
    history: { undo, redo: [] },
  };
}
