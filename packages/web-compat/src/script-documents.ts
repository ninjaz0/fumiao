import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export const MAX_SCRIPT_BYTES = 512 * 1024;
export const SCRIPT_DOC_KINDS = ["outline", "script", "assets", "shotlist", "notes"] as const;
export type ScriptDocKind = (typeof SCRIPT_DOC_KINDS)[number];

export type ScriptEntryType = "file" | "directory";

export type ScriptDocumentSummary = {
  id: string;
  path: string;
  name: string;
  parent_path: string;
  entry_type: ScriptEntryType;
  doc_kind: ScriptDocKind;
  canvas_id: string | null;
  series_id: string | null;
  revision: number;
  char_count: number;
  line_count: number;
  preview: string;
  updated: number;
  can_delete: boolean;
};

export type ScriptDocumentDetail = ScriptDocumentSummary & {
  body_md: string;
};

export type ScriptSearchMatch = {
  start: number;
  end: number;
  line: number;
  column: number;
  before: string;
  text: string;
  after: string;
};

export type ScriptSearchFileResult = {
  id: string;
  path: string;
  doc_kind: string;
  revision: number;
  body_md: string;
  matches: ScriptSearchMatch[];
  truncated: boolean;
};

export type ScriptSearchCanvasResult = {
  canvas_id: string;
  canvas_title: string;
  revision: number;
  nodes: {
    node_id: string;
    node_title: string;
    node_type: string;
    field: "text" | "prompt";
    current_text: string;
    matches: ScriptSearchMatch[];
    truncated: boolean;
  }[];
};

// Bound the directory confirmation to every descendant's public ID and revision.
export function computeScriptDescendantsSignature(
  entries: ReadonlyArray<{ id: string; revision: number }>,
): string {
  const canonical = entries.map(({ id, revision }) => `${id}:${Number(revision)}`).sort().join(",");
  return bytesToHex(sha256(canonical));
}
