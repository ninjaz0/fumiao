import type { Project } from "./types";

export type UploadReport = { text: string; details: string[] };

const storageKey = "fm-canvas-upload-report";
const hashPrefix = "#upload-report-";

export function uploadReportURL(path: string, userId: number, workspace: number, report: UploadReport) {
  const url = new URL(path, location.origin);
  url.hash = hashPrefix + crypto.randomUUID();
  sessionStorage.setItem(storageKey, JSON.stringify({
    userId, workspace, path: url.pathname, hash: url.hash, report,
  }));
  return url.href;
}

// Only the project navigation that waited for this upload can claim its report.
export function takeUploadReport(userId: number, workspace: number, project: Pick<Project, "id" | "workspace">): UploadReport | null {
  const hash = location.hash;
  const hasReportToken = hash.startsWith(hashPrefix);
  if (hasReportToken) history.replaceState(history.state, "", location.pathname + location.search);
  try {
    const stored = sessionStorage.getItem(storageKey);
    if (!stored) return null;
    sessionStorage.removeItem(storageKey);
    if (!hasReportToken || project.workspace !== workspace) return null;
    const entry = JSON.parse(stored);
    if (entry?.hash !== hash || entry.userId !== userId || entry.workspace !== workspace ||
        entry.path !== "/canvas/" + project.id) return null;
    const report = entry.report;
    if (typeof report?.text === "string" && Array.isArray(report.details) &&
        report.details.every((detail: unknown) => typeof detail === "string")) return report;
  } catch {}
  return null;
}
