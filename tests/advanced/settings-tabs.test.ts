import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  pluginTab,
  resolvePluginTab,
} from "../../apps/web/studio/settings-tabs.js";
import type { PluginPageEntry } from "@fumiao/plugin-sdk/contributions.js";
import type { InstalledSettingsPage } from "@fumiao/plugin-sdk/settings-pages.js";

function page(plugin: string, legacy: boolean): PluginPageEntry {
  const page = legacy ? "nodes" : "summary";
  return {
    key: `plugin:${plugin}:${page}`,
    plugin,
    page,
    title: plugin,
    legacy,
    version: "1",
    icon: "sliders",
    group: "services",
    order: 0,
    audience: "admin",
  };
}

test("gpu resolves to the first visible legacy page, even when page IDs repeat across packages", () => {
  const entries = [
    page("extension", false),
    page("first", true),
    page("second", true),
  ];
  assert.equal(resolvePluginTab("gpu", entries, false), "plugin:first:nodes");
  assert.equal(
    resolvePluginTab(pluginTab(entries[2]), entries, false),
    "plugin:second:nodes",
  );
});

test("only a missing page list enables the old GPU panel", () => {
  assert.equal(resolvePluginTab("gpu", undefined, true), "gpu");
  assert.equal(resolvePluginTab("gpu", undefined, false), "profile");
  assert.equal(resolvePluginTab("gpu", [], true), "profile");
  assert.equal(
    resolvePluginTab("gpu", [page("extension", false)], true),
    "profile",
  );
});

test("a removed or hidden page returns to profile settings and fixed tabs stay selected", () => {
  assert.equal(resolvePluginTab("plugin:removed:summary", [], true), "profile");
  assert.equal(resolvePluginTab("credits", [], false), "credits");
});

function renderedTabs(html: string) {
  const tabs = new Map<string, { current: boolean; label: string }>();
  const button = /<button\b([^>]*data-act="settings-tab"[^>]*)>([\s\S]*?)<\/button>/gu;
  for (const [, attributes, content] of html.matchAll(button)) {
    const key = attributes.match(/data-value="([^"]+)"/u)?.[1];
    const label = content.match(/<span\b[^>]*>([^<]*)<\/span>/u)?.[1];
    assert.ok(key && label && !tabs.has(key), attributes);
    tabs.set(key, { current: attributes.includes('aria-current="page"'), label });
  }
  return tabs;
}

test("Studio routes GPU and extension settings with duplicate titles to the selected page", async (t) => {
  if (!Object.hasOwn(globalThis, "React")) {
    Object.assign(globalThis, { React });
    t.after(() => { Reflect.deleteProperty(globalThis, "React"); });
  }
  const extensions = createRequire(import.meta.url).extensions;
  if (!extensions[".css"]) {
    extensions[".css"] = () => {};
    t.after(() => { delete extensions[".css"]; });
  }
  const modulePath = "../../apps/web/studio/Settings.tsx";
  const { Settings } = await import(modulePath);
  const legacy = { ...page("worker-nodes", true), title: "设备" };
  const publicPage = { ...page("activity", false), audience: "member", title: "成员进度" } as const;
  const extension = "extension/printer/output";
  for (const published of [false, true]) {
    const gpu = published ? legacy.key : "gpu";
    const routes = [
      { tab: "gpu", admin: gpu, member: "profile" },
      { tab: extension, admin: extension, member: "profile" },
    ];
    if (published) {
      routes.push(
        { tab: legacy.key, admin: gpu, member: "profile" },
        { tab: publicPage.key, admin: publicPage.key, member: publicPage.key },
      );
    }
    for (const sameTitle of [false, true]) {
      const form: InstalledSettingsPage = {
        plugin: "printer", label: "合成输出", id: "output", title: sameTitle ? legacy.title : "导出",
        view: "fields", version: "1", revision: 1, removing: false,
        fields: [{ id: "style", label: "输出格式", options: ["简短", "详细"] }],
        values: { style: "详细" },
      };
      const gpuLabel = published && sameTitle ? "设备 · worker-nodes (nodes)" : "设备";
      const formLabel = sameTitle ? "设备 · 合成输出 (printer)" : "导出";
      for (const role of ["admin", "member"] as const) {
        const state = {
          me: { id: 7, name: "fixture", role }, workspace_id: 2, jobs: [], model_catalog: {},
          model_groups: {}, workspaces: [], nodes: [], gpu_models: {}, studio_plugins: true,
          gpu_node_settings: { id: "worker-nodes", version: "1", enabled: true, pending: 0, title: legacy.title },
          plugin_pages: published ? [publicPage, legacy] : undefined, settings_pages: [form],
        };
        for (const route of routes) {
          const html = renderToStaticMarkup(createElement(Settings, {
            state, tab: route.tab, visit: 0, draft: { current: null }, modelPreferences: { scope: "", search: "" },
          }));
          const context = JSON.stringify({ published, sameTitle, role, tab: route.tab });
          const expected = route[role];
          const tabs = renderedTabs(html);
          const selected = [...tabs].filter(([, item]) => item.current).map(([id]) => id);
          assert.deepEqual(selected, [expected], context);
          assert.equal(tabs.get(gpu)?.label, role === "admin" ? gpuLabel : undefined, context);
          assert.equal(tabs.get(extension)?.label, role === "admin" ? formLabel : undefined, context);
          assert.equal(tabs.get(publicPage.key)?.label, published ? "成员进度" : undefined, context);
          assert.equal(html.includes("<h2>成员进度</h2>"), expected === publicPage.key, context);
          assert.equal(html.includes("<h2>个人资料</h2>"), expected === "profile", context);
          assert.equal(html.includes("输出格式"), expected === extension, context);
          assert.equal(/<option\b[^>]*\sselected\b[^>]*>详细<\/option>/u.test(html), expected === extension, context);
        }
      }
    }
  }
});
