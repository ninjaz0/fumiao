import type { Project } from "./types";

export type UploadReport = { text: string; details: string[] };

const storageKey = "fm-canvas-upload-report";
const hashPrefix = "#upload-report-";

export function prepareUploadReport(userId: number, workspace: number, report: UploadReport, knownPath?: string) {
  const hash = hashPrefix + crypto.randomUUID();
  const store = (path: string) => sessionStorage.setItem(storageKey, JSON.stringify({
    userId, workspace, path, hash, report,
  }));
  try {
    store(knownPath ?? location.pathname);
    // Check the full report before creating a project. Only its eventual URL may claim it.
    if (!knownPath) sessionStorage.removeItem(storageKey);
  } catch {
    return null;
  }
  return (destination: string) => {
    const url = new URL(destination, location.origin);
    try {
      if (knownPath !== url.pathname) store(url.pathname);
    } catch {
      return null;
    }
    url.hash = hash;
    return url.href;
  };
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
