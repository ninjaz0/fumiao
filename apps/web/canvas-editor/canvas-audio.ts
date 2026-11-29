import {
  directorAudioEvidenceMismatch,
  directorAudioTargets,
  directorShotIds,
  directorTargetKey,
  type DirectorAudioInputs,
  type DirectorTarget,
} from "@fumiao/web-compat/director.js";
import type { Doc, Job } from "./types";

const completed = (job: Job) => job.status === "done" && Boolean(job.result);

export function directorCompletedAudioNodes(document: Doc, runs: ReadonlyMap<number, Job>): string[] {
  return document.nodes.filter((node) => {
    const ids = [node.narration_pending, ...node.dialogue_lines?.map((line) => line.audio_pending) ?? []];
    return ids.some((id) => {
      const job = id ? runs.get(id) : undefined;
      return job?.kind === "audio" && completed(job) && Boolean(job.inputs?.director_basis);
    });
  }).map(({ id }) => id);
}

export function directorAudioPromotion(document: Doc, runs: Job[], styles: DirectorAudioInputs) {
  const byId = new Map(runs.map((job) => [job.id, job]));
  const members = new Set(document.director ? directorShotIds(document.shots ?? [], document.director) : []);
  let changed = false;
  const nodes = document.nodes.map((node) => {
    const allowed = new Set(directorAudioTargets(node).map(directorTargetKey));
    const canApply = (target: DirectorTarget, id?: number | null, applied?: number | null) => {
      const job = id ? byId.get(id) : undefined;
      if (job?.kind !== "audio" || !completed(job) || !job.inputs?.director_basis) return;
      if ((applied ?? 0) > job.id) return "superseded";
      if (!members.has(node.id) || !allowed.has(directorTargetKey(target))) return "stale";
      const style = styles[directorTargetKey(target)];
      if (!style) return;
      const line = node.dialogue_lines?.find((entry) => entry.id === target.line_id);
      if (job.prompt.trim() !== (line?.text ?? node.narration_text)?.trim() || line?.audio_stale?.includes(job.id)) return "stale";
      return directorAudioEvidenceMismatch({ model: job.model, ...job.inputs }, style, job) ? "stale" : "matches";
    };
    const narration = canApply({ node_id: node.id, stage: "narration" }, node.narration_pending, node.narration_job);
    let dialogueChanged = false;
    const lines = node.dialogue_lines?.map((line) => {
      const result = canApply({ node_id: node.id, stage: "dialogue", line_id: line.id }, line.audio_pending, line.audio_job);
      if (!result) return line;
      dialogueChanged = true;
      const { audio_stale: previousStale, ...selected } = line;
      if (result === "matches") {
        return { ...selected, audio_pending: null, audio_job: line.audio_pending };
      }
      const stale = (previousStale ?? []).filter((id) => id === line.audio_job);
      if (result === "stale") stale.push(line.audio_pending!);
      return { ...selected, audio_pending: null, ...(stale.length ? { audio_stale: [...new Set(stale)] } : {}) };
    });
    if (!narration && !dialogueChanged) return node;
    changed = true;
    return {
      ...node, ...(dialogueChanged ? { dialogue_lines: lines } : {}),
      ...(narration ? {
        narration_pending: null,
        ...(narration === "matches" ? { narration_job: node.narration_pending } : {}),
      } : {}),
    };
  });
  return changed ? { ...document, nodes } : document;
}

export function promoteOrdinaryCanvasAudio(document: Doc, runs: ReadonlyMap<number, Job>) {
  let changed = false;
  const nodes = document.nodes.map((node) => {
    const narration = node.narration_pending ? runs.get(node.narration_pending) : undefined;
    const promoteNarration = narration && !narration.inputs?.director_basis && completed(narration) &&
      narration.prompt.trim() === (node.narration_text ?? "").trim() &&
      (narration.inputs?.instruction ?? "").trim() === (node.narration_instruction ?? "").trim();

    let dialogueChanged = false;
    const dialogue = node.dialogue_lines?.map((line) => {
      const job = line.audio_pending ? runs.get(line.audio_pending) : undefined;
      if (!job || job.inputs?.director_basis || !completed(job) || job.prompt.trim() !== line.text.trim() ||
        line.audio_stale?.includes(job.id)) return line;
      dialogueChanged = true;
      return { ...line, audio_job: job.id, audio_pending: null, audio_stale: undefined };
    });

    if (!promoteNarration && !dialogueChanged) return node;
    changed = true;
    return {
      ...node,
      ...(promoteNarration ? { narration_job: narration.id, narration_pending: null } : {}),
      ...(dialogueChanged ? { dialogue_lines: dialogue } : {}),
    };
  });
  return changed ? { ...document, nodes } : document;
}
