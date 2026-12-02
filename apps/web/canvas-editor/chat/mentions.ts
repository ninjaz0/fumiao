export type ChatReference = { kind: "script" | "node"; id: string; label: string };
export type DraftMention = ChatReference & { start: number };
export type ChatDraft = { text: string; mentions: DraftMention[] };

export function readChatDraft(key: string): ChatDraft {
  const text = sessionStorage.getItem(key) || "";
  const stored = text && sessionStorage.getItem(key + "-mentions");
  if (stored) {
    try {
      const mentions = JSON.parse(stored).filter((m: DraftMention) =>
        (m.kind === "script" || m.kind === "node") && typeof m.id === "string" &&
        typeof m.label === "string" && Number.isInteger(m.start) && m.start >= 0 &&
        text.startsWith("@" + m.label, m.start),
      );
      return { text, mentions };
    } catch { /* A plain-text draft can still be restored. */ }
  }
  return { text, mentions: [] };
}

export function storeChatDraft(key: string, { text, mentions }: ChatDraft) {
  if (text) sessionStorage.setItem(key, text);
  else sessionStorage.removeItem(key);
  if (mentions.length) sessionStorage.setItem(key + "-mentions", JSON.stringify(mentions));
  else sessionStorage.removeItem(key + "-mentions");
}

// The caret disambiguates edits between adjacent references with identical labels.
export function editChatDraft(previous: ChatDraft, text: string, caret: number, picked?: DraftMention): ChatDraft {
  if (!previous.mentions.length) return { text, mentions: picked ? [picked] : [] };
  if (text === previous.text && !picked) return previous;
  let oldEnd = previous.text.length, newEnd = text.length;
  while (newEnd > caret && oldEnd > 0 && previous.text[oldEnd - 1] === text[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  let start = 0;
  const prefixLimit = Math.min(picked?.start ?? newEnd, oldEnd);
  while (start < prefixLimit && previous.text[start] === text[start]) start++;
  const mentions: DraftMention[] = [];
  for (const mention of previous.mentions) {
    if (mention.start + mention.label.length + 1 <= start) mentions.push(mention);
    else if (mention.start >= oldEnd) mentions.push({ ...mention, start: mention.start + text.length - previous.text.length });
  }
  if (picked) {
    mentions.push(picked);
    mentions.sort((a, b) => a.start - b.start);
  }
  return { text, mentions };
}
