// Each entry is one process, in execution order. Only the two node:test
// batches share a command, and both must keep file concurrency at one.
type StudioSuite = {
  runner: [string, ...string[]];
  files: string[];
  args?: string[];
  needsStudio?: boolean;
};

const serial = (...files: string[]): StudioSuite => ({
  runner: ["tsx", "--test", "--test-concurrency=1"],
  files,
});
const test = (file: string): StudioSuite => ({ runner: ["tsx", "--test"], files: [file] });
const script = (file: string, ...args: string[]): StudioSuite => ({
  runner: ["tsx"],
  files: [file],
  args,
});
const node = (file: string): StudioSuite => ({
  runner: ["node", "--import", "tsx"],
  files: [file],
});

export const studioSuites: StudioSuite[] = [
  serial("creative-film-api.ts", "cutout-api.ts", "director-photo-api.ts", "fusion-render-api.ts"),
  serial(
    "canvas-mentions-browser.ts",
    "composer-option-select-keyboard-browser.ts",
    "sidebar-motion-browser.ts",
    "chat-motion-browser.ts",
    "canvas-surfaces-browser.ts",
    "canvas-commerce-quotes-browser.ts",
    "creative-film-browser.ts",
    "model-access-canvas-browser.ts",
    "model-access-chat-browser.ts",
    "model-access-image-history-browser.ts",
  ),
  script("smoke-studio-nest.ts", "--routes"),
  script("smoke-studio-nest.ts", "--canvas-batch-recovery"),
  script("smoke-studio-nest.ts", "--muse-runtime"),
  test("studio-bootstrap-retry.test.ts"),
  test("canvas-replace-cancel-browser.ts"),
  script("asset-action-pending-browser.ts"),
  script("reference-picker-browser.ts"),
  script("canvas-delete-browser.ts"),
  script("storyboard-reopen-browser.ts"),
  test("studio-state-poll.test.ts"),
  script("canvas-dialog-error-browser.ts"),
  test("canvas-search-browser.ts"),
  test("guest-auth-browser.ts"),
  script("asset-preview-name-browser.ts"),
  script("team-workspace-entry-browser.ts"),
  test("model-search-browser.ts"),
  test("chat-settings-spacing-browser.ts"),
  test("studio-plugin-grid-browser.ts"),
  script("legacy-gpu-models-browser.ts"),
  node("chat-draft-limit-browser.ts"),
  script("canvas-sticky-keyboard-browser.ts"),
  script("canvas-escape-browser.ts"),
  script("canvas-node-entry-browser.ts"),
  script("canvas-leave-browser.ts"),
  script("script-workspace-fusion-browser.ts"),
  script("library-tab-focus-browser.ts"),
  script("library-initial-tab-browser.ts"),
  script("studio-view-motion-browser.ts"),
  script("job-detail-browser.ts"),
  script("mobile-asset-composer-browser.ts"),
  script("mobile-layout-browser.ts"),
  test("auth-switch-browser.ts"),
  test("register-username-browser.ts"),
  test("auth-password-mobile-browser.ts"),
  test("mp4-download-browser.ts"),
  node("library-capped-selection-browser.ts"),

  test("oliverbuild-browser.ts"),
  test("credit-adjust-idempotency-browser.ts"),
  { ...script("studio-chat-freshness.ts"), needsStudio: true },
  { ...script("studio-chat-delete-history-poll.ts"), needsStudio: true },
  { ...test("studio-chat-missing.test.ts"), needsStudio: true },
];

export const studioExclusions: Record<string, string> = {
  "benchmark-admin-state.ts": "Manual admin state benchmark",
  "benchmark-studio-canvas-list.ts": "Manual canvas list benchmark",
  "benchmark-workspace-load.ts": "Manual smoke --benchmark-workspace comparison",
  "canvas-media-refs-bench.ts": "Manual canvas media reference benchmark",
  "library-bulk-bench.ts": "Manual library bulk operation benchmark",
  "shot-pack-bench.ts": "Manual shot pack benchmark",
  "state-jobs-bench.ts": "Manual job state benchmark",
  "plugin-authors.test.ts": "Separate pnpm test:plugin-authors CI step builds the SDK first",
  "studio-model-access-transport.ts":
    "Smoke preloads the provider fixture via NODE_OPTIONS --import",
  "studio-nest-https.ts": "Only runs under pnpm test:studio:https",
  "studio-nest-replicas.ts": "Only runs under pnpm test:studio:replicas",
  "studio-remote-provider.ts": "Separate pnpm test:studio:remote-provider CI step",
  "studio-chat-tools.ts": "Only runs under pnpm test:studio:remote-provider",
  "studio-chat-package.ts": "Only runs under pnpm test:studio:remote-provider",
};
