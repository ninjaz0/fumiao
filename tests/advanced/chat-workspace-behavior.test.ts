import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { hasAvailableChatModels } from "../../apps/web/canvas-editor/chat/guidance.js";
import { loadChatWorkspace } from "../../apps/web/canvas-editor/chat/load-workspace.js";

Object.assign(globalThis, { React });
const composerModule = "../../apps/web/canvas-editor/chat/ChatComposer.tsx";
const { ChatPrompt, ChatDraftLimit } = await import(composerModule);
const noop = () => {};

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

test("Canvas and director prompts keep typed references and their picker while models load", () => {
  const references = { nodes: [], selected: [], script: null };
  const modes = [
    { stage: false, placeholder: "输入消息，@ 引用剧本或节点…" },
    { stage: true, placeholder: "描述场景、走位和运镜，@ 引用剧本或节点…" },
  ];
  const configurations = [
    { config: null, picker: true },
    { config: { models: { synthetic: {} } }, picker: true },
    { config: { models: {} }, picker: false },
  ];
  for (const { stage, placeholder } of modes) {
    for (const { config, picker } of configurations) {
      for (const text of ["参考 @分镜", "参考 ＠灯塔"]) {
        const html = renderToStaticMarkup(createElement(ChatPrompt, {
          references,
          stage,
          modelsAvailable: hasAvailableChatModels(config),
          conversationKey: "synthetic-chat",
          draft: { text, mentions: [] },
          inputRef: createRef<HTMLTextAreaElement>(),
          mentionButtonRef: noop,
          onDraft: noop,
          field: { "aria-label": "发送消息", value: text, maxLength: 12000, onChange: noop },
        }));
        assert.ok(html.includes(`>${text}</textarea>`), html);
        assert.ok(html.includes(`placeholder="${picker ? placeholder : "暂无可用模型"}"`), html);
        assert.equal(html.includes('aria-label="引用剧本或画布节点"'), picker, html);
      }
    }
  }
});

test("Embedded chat keeps initial history errors in either response order", async () => {
  for (const first of ["configuration", "history"]) {
    for (const inline of [true, false]) {
      for (const message of [null, "对话记录暂不可用", "无法读取对话记录"]) {
        const config = deferred();
        const history = deferred();
        const error = message === null ? null : new Error(message);
        const loaded = loadChatWorkspace(() => config.promise, () => history.promise, inline);
        const result = loaded.then(() => null, (error: unknown) => error);
        const finishHistory = () => error ? history.reject(error) : history.resolve();
        const ordered = first === "history" ? [finishHistory, config.resolve] : [config.resolve, finishHistory];
        ordered[0]();
        await Promise.resolve();
        ordered[1]();
        assert.equal(await result, inline ? error : null, `${first}, inline=${inline}, error=${message}`);
      }
    }
  }
});

test("Chat paste overflow notice clears with the sent draft", () => {
  for (const clipped of [1, 2, 345]) {
    for (const length of [10800, 11999, 12000]) {
      const before = renderToStaticMarkup(createElement(ChatDraftLimit, { length, clipped }));
      assert.ok(before.includes(`${length}/12000 字`), before);
      assert.ok(before.includes(`<span role="alert">，已达上限，粘贴内容末尾 ${clipped} 字未保留</span>`), before);
      const after = renderToStaticMarkup(createElement(ChatDraftLimit, { length: 0, clipped }));
      assert.equal(after, "");
    }
  }
  assert.equal(renderToStaticMarkup(createElement(ChatDraftLimit, { length: 10799, clipped: 1 })), "");
  assert.doesNotMatch(renderToStaticMarkup(createElement(ChatDraftLimit, { length: 12000, clipped: 0 })), /role="alert"/);
});
