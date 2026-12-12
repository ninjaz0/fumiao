import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Job, StudioState } from "../../apps/web/studio/state.js";

Object.assign(globalThis, { React });
const historyModule = "../../apps/web/studio/History.tsx";
const { Queue } = await import(historyModule);
const noop = () => {};

test("Queue failed and cancelled jobs say 重新编辑 across model availability", () => {
  const cases: { status: Job["status"]; shown: boolean }[] = [
    { status: "failed", shown: true },
    { status: "cancelled", shown: true },
    { status: "queued", shown: false },
    { status: "running", shown: false },
    { status: "done", shown: false },
  ];
  for (const { status, shown } of cases) {
    for (const available of [false, true]) {
      for (const model of ["synthetic", "storyboard"]) {
        const job: Job = {
          id: 42, author: "Synthetic", owner: 1, kind: "video", model,
          prompt: "灯塔", status, refs: [], seconds: 5, created: 0, ratio: "16:9", quality: 0,
        };
        const state = {
          jobs: [job],
          workspaces: [],
          workspace_id: 1,
          me: { id: 1, name: "Synthetic", role: "user" },
          video_models: { synthetic: "Synthetic model" },
          model_access: { synthetic: available },
          model_catalog: {},
        } satisfies Pick<StudioState, "jobs" | "workspaces" | "workspace_id" | "me" | "video_models" | "model_access" | "model_catalog">;
        const html = renderToStaticMarkup(createElement(Queue, {
          state, delta: 0, detail: noop, cancel: noop, cancelling: new Set(), edit: noop,
        }));
        const action = html.match(/<button\b[^>]*\bdata-act="edit"[^>]*>.*?<\/button>/u)?.[0];
        if (shown && model !== "storyboard") {
          assert.ok(action, html);
          assert.match(action, />重新编辑<\/button>$/u);
          assert.equal(action.includes(' disabled=""'), !available, action);
        } else {
          assert.equal(action, undefined, `${status}, ${model}`);
        }
      }
    }
  }
});
