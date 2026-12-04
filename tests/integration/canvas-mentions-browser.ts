import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { chromium, expect, type Locator, type Page, type Route } from "@playwright/test";
import { build } from "esbuild";
import { chatCanvasContext } from "@fumiao/original-api/chat-canvas.js";
import type { ChatContextInput } from "@fumiao/original-api/chat-draft.js";
import { newNode } from "../../apps/web/canvas-editor/types.js";
import { canvasesFixture } from "../helpers/canvases.js";

const first = "1".repeat(32);
const other = "2".repeat(32);
const label = "@视频 2 ";
const bundle = await build({
  stdin: {
    resolveDir: join(process.cwd(), "apps/web"), loader: "tsx", contents: `
      import {createRoot} from "react-dom/client";
      import {useState} from "react";
      import {FloatingCanvasAgent} from "./canvas-editor/FloatingCanvasAgent";
      const nodes = ["A","B"].map(id => ({id, title:"视频 2"}));
      function Canvas() {
        const [items, setItems] = useState(nodes);
        const [instance, setInstance] = useState<number|null>(0);
        const [director, setDirector] = useState(false);
        const [stageHost, setStageHost] = useState(null);
        return <><button onClick={()=>setItems(nodes.slice(1))}>删除节点 A</button>
          <button onClick={()=>setInstance(null)}>离开画布</button>
          <button onClick={()=>setInstance(n=>(n??0)+1)}>重开助手</button>
          <button onClick={()=>setDirector(true)}>进入导演台</button>
          {director && <div ref={setStageHost}/>}
          {instance!==null && <FloatingCanvasAgent key={instance} portalHost={stageHost} visible isAdmin workspace={1} userId={1} projectId={window.testCanvas?.id ?? "canvas"}
            allowedModels={["fixed"]} canvasNodes={items} selectedNodes={[]} activeScript={null}
            runs={new Map()} getCanvasRevision={async()=>window.testCanvas?.revision ?? 7} onCanvasRevision={async()=>{}}
            onCanvasSend={()=>{}} onClose={()=>{}} onRecharge={()=>{}} onApplyChatToCanvas={async()=>{}} />}</>;
      }
      createRoot(document.getElementById("root")).render(<Canvas/>);
    `,
  },
  bundle: true, write: false, jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
});

type Posted = { uid: string; text: string; model: string; context: Omit<NonNullable<ChatContextInput>, "writeback"> };

async function composer(
  t: test.TestContext,
  onPost?: (route: Route, count: number) => Promise<"lost" | void>,
  onCreate?: (id: string, route: Route) => Promise<"lost" | void>,
  canvas?: { id: string; revision: number },
) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  t.after(() => browser.close());
  if (canvas) await page.addInitScript(value => Object.assign(window, { testCanvas: value }), canvas);
  const script = bundle.outputFiles[0].text;
  const posted: Posted[] = [];
  const ids = [first, other];
  const conversation = (id: string) => ({
    id, title: id === first ? "原对话" : id === other ? "另一段对话" : "新建的对话", model: "fixed",
    revision: 1, updated: 1, active_turn: null, can_delete: true,
  });
  await page.route(/^https?:\/\/mentions\.test\//, async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ contentType: "text/html", body: '<meta charset="utf-8"><div id="root"></div><script src="/app.js"></script>' });
    if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: script });
    if (path === "/api/chat/config") return route.fulfill({ json: {
      models: { forbidden: { label: "受限模型", provider: "test" }, fixed: { label: "固定价", provider: "test" } },
      default_model: "forbidden", credits: { available: 10 }, pricing: { revision: 1, items: [{ key: "fixed|reply", amount: 1 }] },
    } });
    if (path === "/api/workspace/scripts") return route.fulfill({ json: { items: [] } });
    if (path === "/api/chats") {
      if (route.request().method() === "GET") return route.fulfill({ json: { conversations: ids.map(conversation) } });
      const created = crypto.randomUUID().replaceAll("-", "");
      ids.unshift(created);
      if (await onCreate?.(created, route) === "lost") return;
      return route.fulfill({ json: { conversation: conversation(created), messages: [] } });
    }
    if (path.endsWith("/events")) return route.fulfill({ contentType: "text/event-stream", body: ": live\n\n" });
    if (path.endsWith("/messages")) {
      posted.push(route.request().postDataJSON());
      if (await onPost?.(route, posted.length) === "lost") return;
    }
    return route.fulfill({ json: { conversation: conversation(path.split("/")[3] || first), messages: [] } });
  });
  await page.goto("https://mentions.test/");
  const input = page.getByRole("textbox", { name: "发送消息" });
  const send = page.getByRole("button", { name: "发送", exact: true });
  await expect(page.getByRole("button", { name: "对话模型：固定价" })).toBeEnabled();
  const pick = async (index: number) => {
    await page.getByRole("button", { name: "引用剧本或画布节点" }).click();
    await page.getByRole("option", { name: /视频 2/ }).nth(index).click();
  };
  const switchTo = async (title: string) => {
    await page.getByRole("button", { name: "对话历史", exact: true }).click();
    await page.getByRole("button", { name: title, exact: true }).click();
  };
  return { page, input, send, pick, switchTo, posted };
}

for (const focused of ["输入框", "引用按钮", "外部控件"]) {
  test(`自动恢复历史对话时保留${focused}的焦点`, async t => {
    const { page, input, posted } = await composer(t);
    await page.evaluate(() => sessionStorage.clear());
    const historyURL = /\/api\/chats(?:\?|$)/;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route(historyURL, async route => {
      await held;
      await route.fallback();
    }, { times: 1 });
    const started = page.waitForRequest(historyURL);
    await page.reload();
    await started;
    const mention = page.getByRole("button", { name: "引用剧本或画布节点" });
    const elsewhere = page.getByRole("button", { name: "离开画布" });
    const restored = page.waitForRequest(request => new URL(request.url()).pathname === "/api/chats/" + first);
    const originalInput = await input.elementHandle();
    assert.ok(originalInput);
    try {
      await input.focus();
      if (focused === "引用按钮") {
        await page.keyboard.press("Tab");
        await expect(mention).toBeFocused();
      } else if (focused === "外部控件") await elsewhere.focus();
    } finally {
      release();
    }
    await restored;
    await expect.poll(() => originalInput.evaluate(el => el.isConnected)).toBe(false);
    if (focused === "输入框") {
      await page.keyboard.type("abc");
      await expect(input).toHaveValue("abc");
      await expect(input).toBeFocused();
    } else if (focused === "引用按钮") {
      await expect(mention).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("listbox")).toBeVisible();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await expect(input).toHaveValue(label);
      assert.equal(posted.length, 0);
    } else {
      await expect(elsewhere).toBeFocused();
    }
  });
}

test("输入带空格的完整节点名，第一次 Enter 选择引用，继续写后发送", async t => {
  const { page, input, posted } = await composer(t);
  await input.fill("镜头@视频");
  await input.press("Space");
  await input.press("2");
  await expect(page.getByRole("option")).toHaveCount(2);
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(input).toHaveValue("镜头" + label);
  assert.equal(posted.length, 0);
  await page.keyboard.insertText("继续");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await input.press("Enter");
  await expect.poll(() => posted.length).toBe(1);
  assert.deepEqual(posted[0].context.node_ids, ["B"]);
  assert.equal(posted[0].text, "镜头" + label + "继续");
});

test("邮箱保持原文，输入法确认键和主动结束搜索均不会选错节点", async t => {
  const { page, input, posted } = await composer(t);
  await input.fill("editor@example.com");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await page.keyboard.insertText(" ＠视频");
  await expect(page.getByRole("listbox")).toBeVisible();
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true, keyCode: 229 });
  await expect(input).toHaveValue("editor@example.com ＠视频");
  await expect(page.getByRole("listbox")).toBeVisible();
  await input.press("Escape");
  await page.keyboard.insertText("原文");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await input.press("Shift+Enter");
  assert.equal(posted.length, 0);
  await input.press("Enter");
  await expect.poll(() => posted.length).toBe(1);
  assert.equal(posted[0].text, "editor@example.com ＠视频原文\n");
  assert.deepEqual(posted[0].context.node_ids || [], []);
});

test("删除同名引用后系统撤销恢复原节点，刷新后仍按顺序发送两个 ID", async t => {
  const { page, input, send, pick, posted } = await composer(t);
  await pick(1);
  await pick(0);
  await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 6));
  await input.press("Backspace");
  await expect(input).toHaveValue(label);
  await input.press("ControlOrMeta+z");
  await expect(input).toHaveValue(label + label);
  await page.reload();
  await send.click();
  await expect.poll(() => posted.length).toBe(1);
  assert.deepEqual(posted[0].context.node_ids, ["B", "A"]);
});

test("切换会话并刷新后，撤销与重做仍只改变原草稿中的指定引用", async t => {
  const { page, input, send, pick, switchTo, posted } = await composer(t);
  await pick(0);
  await pick(1);
  await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(1, 2));
  await page.keyboard.insertText("音");
  await switchTo("另一段对话");
  await input.fill("另一个草稿");
  await switchTo("原对话");
  await page.reload();
  await input.press("ControlOrMeta+z");
  await expect(input).toHaveValue(label + label);
  await input.press("ControlOrMeta+Shift+z");
  await expect(input).toHaveValue("@音频 2 " + label);
  await send.click();
  await expect.poll(() => posted.length).toBe(1);
  assert.deepEqual(posted[0].context.node_ids, ["B"]);
  await switchTo("另一段对话");
  await expect(input).toHaveValue("另一个草稿");
});

test("浏览器编辑菜单按顺序撤销、重做删除操作，手工重输的同名标签保持普通文本", async t => {
  const { page, input, send, pick, posted } = await composer(t);
  await pick(1);
  await pick(0);
  await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 6));
  await input.press("Backspace");
  await input.press("ControlOrMeta+z");
  await expect(input).toHaveValue(label + label);
  for (const [command, value] of [["redo", label], ["undo", label + label]]) {
    assert.ok(await input.evaluate((_, cmd) => document.execCommand(cmd), command));
    await expect(input).toHaveValue(value);
  }
  await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(6, 12));
  await page.keyboard.insertText(label);
  await input.press("Escape");
  await send.click();
  await expect.poll(() => posted.length).toBe(1);
  assert.equal(posted[0].text, label + label);
  assert.deepEqual(posted[0].context.node_ids, ["B"]);
});

for (const replay of [false, true]) {
  for (const inactive of [false, true]) {
    test(`${replay ? "重放丢失回执" : "等待发送回执"}时保留${inactive ? "已切走" : "当前"}会话中的同名新引用`, async t => {
      let release!: () => void;
      const receipt = new Promise<void>(resolve => { release = resolve; });
      t.after(() => release());
      const { page, input, send, pick, switchTo, posted } = await composer(t, async (route, n) => {
        if (n === 1 && replay) {
          await route.abort("failed");
          return "lost";
        }
        if (n === (replay ? 2 : 1)) await receipt;
      });
      await pick(0);
      await send.click();
      await expect.poll(() => posted.length).toBe(1);
      assert.deepEqual(posted[0].context.node_ids, ["A"]);
      await input.fill("");
      await pick(1);
      if (replay) {
        await page.reload();
        await page.getByRole("button", { name: "确认上次发送" }).click();
        await expect.poll(() => posted.length).toBe(2);
        assert.deepEqual(posted[1], posted[0]);
      }
      if (inactive) {
        await switchTo("另一段对话");
        await input.fill("其他会话的草稿");
      }
      const confirmed = page.waitForResponse(r => new URL(r.url()).pathname === "/api/chat/config");
      release();
      await confirmed;
      if (inactive) {
        await expect(input).toHaveValue("其他会话的草稿");
        await switchTo("原对话");
      }
      await expect(input).toHaveValue(label);
      await send.click();
      await expect(input).toHaveValue("");
      assert.deepEqual(posted.at(-1)?.context.node_ids, ["B"]);
      assert.notEqual(posted.at(-1)?.uid, posted[0].uid);
    });
  }
}

test("新会话创建期间编辑同名引用，回执后重开能发送新草稿", async t => {
  const { page, input, send, pick, posted } = await composer(t);
  let release!: () => void;
  const creating = new Promise<void>(resolve => { release = resolve; });
  t.after(() => release());
  await page.route("**/api/chats", async route => {
    if (route.request().method() === "POST") await creating;
    return route.fallback();
  });
  await page.getByTitle("新对话", { exact: true }).click();
  await pick(0);
  const creatingRequest = page.waitForRequest(r => r.method() === "POST" && new URL(r.url()).pathname === "/api/chats");
  await send.click();
  assert.deepEqual((await creatingRequest).postDataJSON().context.node_ids, ["A"]);
  await input.fill("");
  await pick(1);
  release();
  await expect.poll(() => posted.length).toBe(1);
  assert.deepEqual(posted[0].context.node_ids, ["A"]);
  await expect(send).toBeEnabled();
  await page.reload();
  await expect(input).toHaveValue(label);
  await send.click();
  await expect.poll(() => posted.length).toBe(2);
  assert.deepEqual(posted[1].context.node_ids, ["B"]);
});

async function enterDirectorDuringFirstSend({page, send, pick}: Awaited<ReturnType<typeof composer>>) {
  await page.getByTitle("新对话", { exact: true }).click();
  await pick(0);
  const started = page.waitForRequest(r => r.method() === "POST" && new URL(r.url()).pathname === "/api/chats");
  await send.click();
  await started;
  await page.getByRole("button", { name: "进入导演台" }).click();
  await expect(page.locator(".fm-floating-agent[data-stage]")).toBeVisible();
}

for (const outcome of ["发送成功", "发送回执丢失", "创建回执丢失", "创建失败"] as const) {
  test(`被动进入导演台接续首条消息，${outcome}后当前输入框及刷新均可恢复`, async t => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    t.after(() => release());
    const created: string[] = [];
    const chat = await composer(t, async (route, n) => {
      if (outcome === "发送回执丢失" && n === 1) {
        await route.abort("failed");
        return "lost";
      }
    }, async (id, route) => {
      created.push(id);
      await gate;
      if (outcome === "创建回执丢失" && created.length === 1) {
        await route.abort("failed");
        return "lost";
      }
    });
    const { page, input, send, posted } = chat;
    if (outcome === "创建失败") {
      await page.route("**/api/chats", async route => {
        await gate;
        await route.fulfill({ status: 503, json: { detail: "创建暂时失败" } });
      }, { times: 1 });
    }
    await enterDirectorDuringFirstSend(chat);
    await expect(input).toHaveValue(label);
    await expect(send).toBeDisabled();
    release();
    if (outcome === "创建失败" || outcome === "创建回执丢失") {
      const alert = page.getByRole("alert");
      if (outcome === "创建失败") await expect(alert).toContainText("创建暂时失败");
      else await expect(alert).toBeVisible();
      await expect(send).toBeEnabled();
      assert.equal(posted.length, 0);
      await page.reload();
      await expect(input).toHaveValue(label);
      await send.click();
    } else if (outcome === "发送回执丢失") {
      const confirm = page.getByRole("button", { name: "确认上次发送" });
      await expect(confirm).toBeVisible();
      await expect(send).toBeDisabled();
      await page.reload();
      await confirm.click();
    }
    for (const reload of [false, true]) {
      if (reload) await page.reload();
      await expect(input).toHaveValue("");
      await expect(send).toBeDisabled();
      await page.getByRole("button", { name: "对话历史", exact: true }).click();
      await expect(page.locator(`[data-conversation="${created.at(-1)}"] .fm-chat-conversation-open`)).toHaveAttribute("aria-current", "page");
    }
    assert.equal(created.length, outcome === "创建回执丢失" ? 2 : 1);
    assert.deepEqual(posted[0].context.node_ids, ["A"]);
    assert.equal(posted.length, outcome === "发送回执丢失" ? 2 : 1);
    if (outcome === "发送回执丢失") assert.deepEqual(posted[1], posted[0]);
  });
}

for (const action of ["改选同名引用", "打开新对话", "切换历史对话", "切换历史后新建对话"] as const) {
  test(`导演台${action}后，旧创建回执保留当前选择`, async t => {
    let release!: () => void;
    const creating = new Promise<void>(resolve => { release = resolve; });
    t.after(() => release());
    const chat = await composer(t, undefined, () => creating);
    const { page, input, send, pick, switchTo, posted } = chat;
    const newChat = page.getByTitle("新对话", { exact: true });
    await enterDirectorDuringFirstSend(chat);
    if (action === "改选同名引用") {
      await input.fill("");
      await pick(1);
      await expect(send).toBeEnabled();
    } else if (action === "打开新对话") {
      await newChat.click();
    } else {
      await switchTo("另一段对话");
      if (action === "切换历史后新建对话") {
        await newChat.click();
        await expect(input).toHaveValue("");
      }
    }
    const received = page.waitForResponse("**/messages");
    release();
    await received;
    assert.deepEqual(posted[0].context.node_ids, ["A"]);
    for (const reload of [false, true]) {
      if (reload) await page.reload();
      await expect(input).toHaveValue(action === "改选同名引用" ? label : "");
      await page.getByRole("button", { name: "对话历史", exact: true }).click();
      const selected = page.locator(".fm-chat-conversation-open[aria-current=page]");
      if (action === "切换历史对话") await expect(selected).toHaveText("另一段对话");
      else await expect(selected).toHaveCount(0);
      await page.getByRole("button", { name: "关闭对话历史" }).click();
    }
    if (action === "改选同名引用") {
      await send.click();
      await expect(input).toHaveValue("");
      assert.deepEqual(posted[1].context.node_ids, ["B"]);
      assert.notEqual(posted[0].uid, posted[1].uid);
    } else {
      await newChat.click();
      await expect(input).toHaveValue("");
      assert.equal(posted.length, 1);
    }
  });
}

for (const order of [[0, 1], [1, 0]]) {
  test(`画布和导演台分别创建对话，${order[0] ? "导演台" : "画布"}先收到创建回执时仍能恢复各自的引用草稿`, async t => {
    const creations: { id: string; release: () => void }[] = [];
    const destinations: string[] = [];
    const { page, input, send, pick, posted } = await composer(t, async route => {
      destinations.push(new URL(route.request().url()).pathname.split("/")[3]);
    }, id => new Promise<void>(release => { creations.push({ id, release }); }));
    t.after(() => creations.forEach(c => c.release()));
    const newChat = page.getByTitle("新对话", { exact: true });
    const history = page.getByRole("button", { name: "对话历史", exact: true });
    const edits = ["画布草稿", "导演台草稿"];
    for (const i of [0, 1]) {
      if (i === 1) {
        await page.getByRole("button", { name: "进入导演台" }).click();
        await expect(page.locator(".fm-floating-agent[data-stage]")).toBeVisible();
      }
      await newChat.click();
      await input.fill("");
      await pick(i);
      await send.click();
      await expect.poll(() => creations.length).toBe(i + 1);
      await input.press("End");
      await page.keyboard.insertText(edits[i]);
    }
    for (const i of order) {
      const receipt = page.waitForResponse("**/api/chats/" + creations[i].id + "/messages");
      creations[i].release();
      await receipt;
    }
    const ids = creations.map(c => c.id);
    assert.deepEqual(destinations, order.map(i => ids[i]));
    assert.deepEqual(posted.map(p => [p.text, p.context.node_ids]), order.map(i => [label, [i ? "B" : "A"]]));
    assert.notEqual(posted[0].uid, posted[1].uid);

    await page.reload();
    const row = (i: number) => page.locator(`[data-conversation="${ids[i]}"] .fm-chat-conversation-open`);
    await history.click();
    await expect(row(1)).toHaveAttribute("aria-current", "page");
    for (const i of [1, 0]) {
      if (i === 0) await history.click();
      await row(i).click();
      await expect(input).toHaveValue(label + edits[i]);
      await input.press("ControlOrMeta+z");
      await expect(input).toHaveValue(label);
      await send.click();
      await expect(input).toHaveValue("");
      assert.equal(destinations.at(-1), ids[i]);
      assert.deepEqual(posted.at(-1)?.context.node_ids, [i ? "B" : "A"]);
    }
    assert.equal(posted.length, 4);
    assert.equal(new Set(posted.map(p => p.uid)).size, 4);
  });
}

for (const editFromHistory of [false, true]) {
  test(`创建回执返回前${editFromHistory ? "从历史打开新对话并改稿" : "离开画布"}，重开仍能确认原请求并找回后续草稿`, async t => {
    let release!: () => void;
    const creation = new Promise<void>(resolve => { release = resolve; });
    t.after(() => release());
    const { page, input, send, pick, switchTo, posted } = await composer(t, async (route, n) => {
      if (n === 1) {
        await route.abort("failed");
        return "lost";
      }
    }, () => creation);
    await page.getByTitle("新对话", { exact: true }).click();
    await pick(0);
    const started = page.waitForRequest(r => r.method() === "POST" && new URL(r.url()).pathname === "/api/chats");
    await send.click();
    await started;
    await input.fill("");
    await pick(1);
    await page.getByRole("button", { name: "离开画布" }).click();
    await expect(input).toHaveCount(0);
    if (editFromHistory) {
      await page.getByRole("button", { name: "重开助手" }).click();
      await switchTo("新建的对话");
      await pick(0);
    }
    const lost = page.waitForEvent("requestfailed", r => r.url().endsWith("/messages"));
    release();
    await lost;
    await page.reload();
    await page.getByRole("button", { name: "确认上次发送" }).click();
    await expect(send).toBeEnabled();
    assert.deepEqual(posted[1], posted[0]);
    assert.deepEqual(posted[0].context.node_ids, ["A"]);
    await expect(input).toHaveValue(label);
    await send.click();
    await expect(input).toHaveValue("");
    assert.deepEqual(posted[2].context.node_ids, [editFromHistory ? "A" : "B"]);
  });
}

test("重开助手并确认 A 后，迟到的原回执仍保留 B 的待确认请求", async t => {
  let release!: () => void;
  const original = new Promise<void>(resolve => { release = resolve; });
  t.after(() => release());
  const { page, input, send, pick, posted } = await composer(t, async (route, n) => {
    if (n === 1) await original;
    if (n === 3) {
      await route.abort("failed");
      return "lost";
    }
  });
  await pick(0);
  await send.click();
  await expect.poll(() => posted.length).toBe(1);
  await page.getByRole("button", { name: "重开助手" }).click();
  const confirm = page.getByRole("button", { name: "确认上次发送" });
  await expect(confirm).toBeVisible();
  await input.fill("");
  await pick(1);
  await confirm.click();
  await expect(send).toBeEnabled();
  assert.deepEqual(posted[1], posted[0]);
  await send.click();
  await expect(confirm).toBeVisible();
  assert.deepEqual(posted[2].context.node_ids, ["B"]);
  const settled = page.waitForResponse(r => new URL(r.url()).pathname === "/api/chat/config");
  release();
  await settled;
  await page.reload();
  await confirm.click();
  await expect(input).toHaveValue("");
  assert.deepEqual(posted[3], posted[2]);
});

test("旧版待确认请求原样重放，缺少草稿版本时保留同名引用", async t => {
  const { page, input, send, posted } = await composer(t);
  const legacy = { uid: "prior", text: label, model: "fixed", expected_revision: 1, price_revision: 1,
    retry: null, context: { project: "canvas", node: "", canvas_assistant: true, expected_revision: 6, node_ids: ["A"] } };
  await page.evaluate(({ cid, body }) => {
    const scope = "fm-chat-1-1-canvas-";
    const key = scope + "-draft-" + cid;
    sessionStorage.setItem(key, body.text);
    sessionStorage.setItem(key + "-mentions", JSON.stringify([{ kind: "node", id: "B", label: "视频 2", start: 0 }]));
    sessionStorage.setItem(scope + "-pending-send-" + cid, JSON.stringify({ cid, body }));
  }, { cid: first, body: legacy });
  await page.reload();
  await page.getByRole("button", { name: "确认上次发送" }).click();
  await expect.poll(() => posted.length).toBe(1);
  assert.deepEqual(posted[0], legacy);
  await expect(send).toBeEnabled();
  await expect(input).toHaveValue(label);
  await send.click();
  await expect.poll(() => posted.length).toBe(2);
  assert.deepEqual(posted[1].context.node_ids, ["B"]);
});

test("普通 HTTP 预览也可编辑、刷新与撤销引用草稿", async t => {
  const { page, input, pick } = await composer(t);
  await page.goto("http://mentions.test/");
  await expect(page.getByRole("button", { name: "对话模型：固定价" })).toBeEnabled();
  assert.equal(await page.evaluate(() => window.isSecureContext), false);
  await pick(0);
  await input.press("ControlOrMeta+a");
  await input.press("Backspace");
  await page.reload();
  await input.press("ControlOrMeta+z");
  await expect(input).toHaveValue(label);
});

test("所选节点被移除时提示名称，发送时仅携带仍存在的同名节点", async t => {
  const { page, send, pick, posted } = await composer(t);
  await pick(0);
  await pick(1);
  await page.getByRole("button", { name: "删除节点 A" }).click();
  await expect(page.getByRole("status").filter({ hasText: /视频 2.*已.*移除/ })).toBeVisible();
  await send.click();
  await expect.poll(() => posted.length).toBe(1);
  assert.deepEqual(posted[0].context.node_ids, ["B"]);
  assert.equal(posted[0].text, label + label);
});

async function splitNativeTyping(input: Locator) {
  // Chromium closes the undo unit even when selectionchange only reports the final caret.
  await input.evaluate((el: HTMLTextAreaElement) => {
    const end = el.selectionStart;
    el.setSelectionRange(end - 1, end);
    el.setSelectionRange(end, end);
  });
}

for (const reload of [false, true]) {
  test(`光标移回原位后，${reload ? "刷新后键盘" : "编辑菜单"}撤销只删除最后输入的字母`, async t => {
    const { page, input, send, pick, posted } = await composer(t);
    await pick(1);
    await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 2));
    await input.press("x");
    await input.press("ArrowLeft");
    await input.press("ArrowRight");
    await input.press("y");
    await expect(input).toHaveValue("@视xy频 2 ");
    if (reload) {
      await page.reload();
      await input.press("ControlOrMeta+z");
    } else {
      assert.ok(await input.evaluate(() => document.execCommand("undo")));
    }
    await expect(input).toHaveValue("@视x频 2 ");
    await send.click();
    await expect.poll(() => posted.length).toBe(1);
    assert.equal(posted[0].text, "@视x频 2 ");
    assert.deepEqual(posted[0].context.node_ids || [], []);
  });
}

for (const reload of [false, true]) {
  test(`${reload ? "刷新后" : "在原编辑框中"}撤销引用后仍可用键盘撤销之前的输入，再重做同名节点 B`, async t => {
    const { page, input, send, posted } = await composer(t);
    await input.pressSequentially("hello @");
    await page.getByRole("option", { name: /视频 2/ }).nth(1).click();
    if (reload) await page.reload();
    await input.press("ControlOrMeta+z");
    await expect(input).toHaveValue("hello @");
    if (!reload) assert.ok(await input.evaluate(() => document.queryCommandEnabled("undo")));
    let prefix = "hello @";
    let undos = 0;
    while (prefix) {
      await input.press("ControlOrMeta+z");
      const restored = await input.inputValue();
      assert.ok(restored.length < prefix.length && prefix.startsWith(restored), "键盘撤销应继续移除之前的输入");
      prefix = restored;
      undos++;
    }
    for (let i = 0; i < undos; i++) await input.press("ControlOrMeta+Shift+z");
    await expect(input).toHaveValue("hello @");
    await input.press("ControlOrMeta+Shift+z");
    await expect(input).toHaveValue("hello " + label);
    await send.click();
    await expect.poll(() => posted.length).toBe(1);
    assert.deepEqual(posted[0].context.node_ids, ["B"]);
  });
}

test("从空草稿点击 @ 和同名节点 B 后，原生编辑菜单可以撤销与重做两次", async t => {
  const { input, send, pick, posted } = await composer(t);
  await pick(1);
  for (const [command, value] of [["undo", "@"], ["undo", ""], ["redo", "@"], ["redo", label]]) {
    assert.ok(await input.evaluate((_, cmd) => document.queryCommandEnabled(cmd), command), command);
    assert.ok(await input.evaluate((_, cmd) => document.execCommand(cmd), command));
    await expect(input).toHaveValue(value);
  }
  await send.click();
  await expect.poll(() => posted.length).toBe(1);
  assert.equal(posted[0].text, label);
  assert.deepEqual(posted[0].context.node_ids, ["B"]);
});

test("替换同名引用后继续输入，编辑菜单可逐步撤销回原节点", async t => {
  const { input, send, pick, posted } = await composer(t);
  await pick(0);
  await input.press("ControlOrMeta+a");
  await pick(1);
  await input.press("x");
  for (const value of [label, "@", label]) {
    assert.ok(await input.evaluate(() => document.execCommand("undo")));
    await expect(input).toHaveValue(value);
  }
  await send.click();
  await expect.poll(() => posted.length).toBe(1);
  assert.deepEqual(posted[0].context.node_ids, ["A"]);
});

for (const committed of ["试", "视"]) {
  test(`输入法多次更新为「${committed}」，一次撤销恢复被修改的同名引用`, async t => {
    const { page, input, send, pick, posted } = await composer(t);
    await pick(1);
    await pick(0);
    await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(1, 2));
    const ime = await page.context().newCDPSession(page);
    await ime.send("Input.imeSetComposition", { text: "shi", selectionStart: 3, selectionEnd: 3 });
    await ime.send("Input.imeSetComposition", { text: committed, selectionStart: 1, selectionEnd: 1 });
    await ime.send("Input.insertText", { text: committed });
    await expect(input).toHaveValue("@" + committed + "频 2 " + label);
    if (committed === "试") await page.reload();
    await input.press("ControlOrMeta+z");
    await expect(input).toHaveValue(label + label);
    await send.click();
    await expect.poll(() => posted.length).toBe(1);
    assert.deepEqual(posted[0].context.node_ids, ["B", "A"]);
  });
}

test("超长粘贴替换一个同名引用，菜单撤销后刷新重做只发送保留的引用", async t => {
  const { page, input, send, pick, posted } = await composer(t);
  await pick(1);
  await pick(0);
  await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 6));
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText("x".repeat(12_000)));
  await input.press("ControlOrMeta+v");
  const clipped = "x".repeat(11_994) + label;
  await expect(input).toHaveValue(clipped);
  await expect(page.getByRole("alert")).toContainText("粘贴内容末尾 6 字未保留");
  assert.ok(await input.evaluate(() => document.execCommand("undo")));
  await expect(input).toHaveValue(label + label);
  await page.reload();
  await input.press("ControlOrMeta+Shift+z");
  await expect(input).toHaveValue(clipped);
  await send.click();
  await expect.poll(() => posted.length).toBe(1);
  assert.equal(posted[0].text, clipped);
  assert.deepEqual(posted[0].context.node_ids, ["A"]);
});

test("浏览器在两次输入之间独立结束输入组时，撤销保留中间文本再恢复原节点", async t => {
  const { input, send, pick, posted } = await composer(t);
  await pick(1);
  await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 2));
  await input.press("x");
  await splitNativeTyping(input);
  await input.press("y");
  for (const value of ["@视x频 2 ", label]) {
    assert.ok(await input.evaluate(() => document.execCommand("undo")));
    await expect(input).toHaveValue(value);
  }
  await send.click();
  await expect.poll(() => posted.length).toBe(1);
  assert.deepEqual(posted[0].context.node_ids, ["B"]);
});

for (const retyped of [false, true]) {
  test(`原生撤销到同名的中间文本时，${retyped ? "手动重输的标签保持普通文本" : "保留未修改的引用"}`, async t => {
    const { page, input, send, pick, posted } = await composer(t);
    await pick(1);
    if (retyped) {
      await input.press("ControlOrMeta+a");
      await page.keyboard.insertText("@视频 ");
      await input.press("2");
      await input.press("Space");
    } else {
      await input.press("a");
    }
    await splitNativeTyping(input);
    await input.press("x");
    assert.ok(await input.evaluate(() => document.execCommand("undo")));
    await expect(input).toHaveValue(retyped ? label : label + "a");
    await send.click();
    await expect.poll(() => posted.length).toBe(1);
    assert.deepEqual(posted[0].context.node_ids || [], retyped ? [] : ["B"]);
  });
}

test("长草稿的中间快照已淘汰时，浏览器撤销保留原文且不会重绑更早的同名节点", async t => {
  const { page, input, send, pick, posted } = await composer(t);
  const prefix = "p".repeat(11_900) + " ";
  await input.fill(prefix);
  await pick(1);
  await input.evaluate((el: HTMLTextAreaElement, start) => el.setSelectionRange(start, el.value.length), prefix.length);
  await page.keyboard.insertText("@视频 ");
  await input.press("2");
  await input.press("Space");
  await splitNativeTyping(input);
  await input.pressSequentially("xxxxxxxx");
  for (let i = 0; i < 8 && await input.inputValue() !== prefix + label; i++) {
    assert.ok(await input.evaluate(() => document.execCommand("undo")));
  }
  await expect(input).toHaveValue(prefix + label);
  await send.click();
  await expect.poll(() => posted.length).toBe(1);
  assert.deepEqual(posted[0].context.node_ids || [], []);
});

async function pasteRepeatedly(page: Page, input: Locator, text: string, count = 1) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(value => navigator.clipboard.writeText(value), text);
  for (let i = 0; i < count; i++) await input.press("ControlOrMeta+v");
}

async function nativeHistory(input: Locator, command: "undo" | "redo", count: number, keyboard = false) {
  for (let i = 0; i < count; i++) {
    if (keyboard) await input.press(command === "undo" ? "ControlOrMeta+z" : "ControlOrMeta+Shift+z");
    else assert.ok(await input.evaluate((_, cmd) => document.execCommand(cmd), command));
  }
}

test("长粘贴的快照淘汰后，撤销六次并刷新仍发送 B 的 ID 和对应节点内容", async t => {
  const f = await canvasesFixture();
  t.after(() => f.cleanup());
  const canvas = await f.canvases.create(f.member, { title: "同名节点" }, String(f.team.public_id));
  const nodes = ["A", "B"].map((id, index) => ({
    ...newNode("video", index * 400, 80, 2), id, prompt: id === "A" ? "河岸的船" : "山顶的灯",
  }));
  const saved = await f.canvases.save(f.member, canvas.id, {
    expected_revision: canvas.revision, title: canvas.title, document: { nodes, edges: [] },
  });
  const { page, input, send, pick, posted } = await composer(t, undefined, undefined, { id: canvas.id, revision: saved.revision });
  await pick(1);
  const body = "p".repeat(11_000);
  await pasteRepeatedly(page, input, body);
  await pasteRepeatedly(page, input, "x", 8);
  await nativeHistory(input, "undo", 6);
  await expect(input).toHaveValue(label + body + "xx");
  await page.reload();
  await input.press("ControlOrMeta+Shift+z");
  await expect(input).toHaveValue(label + body + "xxx");
  await input.press("ControlOrMeta+z");
  await expect(input).toHaveValue(label + body + "xx");
  await send.click();
  await expect.poll(() => posted.length).toBe(1);
  assert.equal(posted[0].text, label + body + "xx");
  assert.deepEqual(posted[0].context.node_ids, ["B"]);
  const context = await f.db.transaction(sql =>
    chatCanvasContext(f.p, sql, f.member, String(f.team.id), { writeback: false, ...posted[0].context }));
  assert.deepEqual(context.references.map((r: { content: string }) => r.content), ["山顶的灯"]);
});

for (const redo of [false, true]) {
  test(`快照淘汰后${redo ? "重做" : "撤销"}同名文本的粘贴，前后引用仍对应各自的位置`, async t => {
    const { page, input, send, pick, posted } = await composer(t);
    const prefix = "p".repeat(11_000) + " ";
    await input.fill(prefix);
    await pick(1);
    await pick(0);
    const middle = prefix.length + label.length;
    await input.evaluate((el: HTMLTextAreaElement, at) => el.setSelectionRange(at, at), middle);
    await pasteRepeatedly(page, input, label, 8);
    await nativeHistory(input, "undo", 8);
    if (redo) {
      await input.press("Home");
      await nativeHistory(input, "redo", 8);
    }
    await expect(input).toHaveValue(prefix + label.repeat(redo ? 10 : 2));
    // Leave only the first or last token so an ID misplaced on a plain duplicate cannot pass.
    const range = redo ? [prefix.length, middle + 8 * label.length] : [middle, middle + label.length];
    await input.evaluate((el: HTMLTextAreaElement, [start, end]) => el.setSelectionRange(start, end), range);
    await input.press("Backspace");
    await send.click();
    await expect.poll(() => posted.length).toBe(1);
    assert.deepEqual(posted[0].context.node_ids, redo ? ["A"] : ["B"]);
  });
}

test("淘汰的编辑位于引用内部时，撤销不重绑原标签，仍发送未改动的同名引用", async t => {
  const { page, input, send, pick, posted } = await composer(t);
  const prefix = "p".repeat(11_000) + " ";
  await input.fill(prefix);
  await pick(0);
  await pick(1);
  await input.evaluate((el: HTMLTextAreaElement, at) => el.setSelectionRange(at, at), prefix.length + 2);
  await pasteRepeatedly(page, input, "x");
  await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));
  await pasteRepeatedly(page, input, "y", 8);
  await nativeHistory(input, "undo", 9);
  await expect(input).toHaveValue(prefix + label + label);
  await send.click();
  await expect.poll(() => posted.length).toBe(1);
  assert.deepEqual(posted[0].context.node_ids, ["B"]);
});

test("原生重做超出草稿快照数量上限时，所有编辑之前的引用仍随消息发送", async t => {
  const { page, input, send, pick, posted } = await composer(t);
  await pick(1);
  await pasteRepeatedly(page, input, "x", 53);
  await nativeHistory(input, "undo", 53);
  await expect(input).toHaveValue(label);
  await nativeHistory(input, "redo", 53);
  await expect(input).toHaveValue(label + "x".repeat(53));
  await send.click();
  await expect.poll(() => posted.length).toBe(1);
  assert.deepEqual(posted[0].context.node_ids, ["B"]);
});

for (const keyboard of [false, true]) {
  test(`超出快照上限后用${keyboard ? "键盘" : "编辑菜单"}交错重做引用前后两次粘贴，仍发送节点 B`, async t => {
    const { page, input, send, pick, posted } = await composer(t);
    await pick(1);
    await pasteRepeatedly(page, input, "x", 50);
    await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0));
    await pasteRepeatedly(page, input, "y");
    await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));
    await pasteRepeatedly(page, input, "z");
    await nativeHistory(input, "undo", 52, keyboard);
    await expect(input).toHaveValue(label);
    const draftKey = `fm-chat-1-1-canvas--draft-${first}`;
    const storedRedoCount = await page.evaluate(key => JSON.parse(sessionStorage.getItem(key + "-editor")!).history.redo.length, draftKey);
    assert.equal(storedRedoCount, 50);
    await nativeHistory(input, "redo", 51, keyboard);
    const beforeLast = "y" + label + "x".repeat(50);
    await expect(input).toHaveValue(beforeLast);
    const mentions = await page.evaluate(key => JSON.parse(sessionStorage.getItem(key + "-mentions") || "[]"), draftKey);
    assert.deepEqual(mentions, [{ kind: "node", id: "B", label: "视频 2", start: 1 }]);
    await nativeHistory(input, "redo", 1, keyboard);
    await expect(input).toHaveValue(beforeLast + "z");
    await send.click();
    await expect.poll(() => posted.length).toBe(1);
    assert.equal(posted[0].text, beforeLast + "z");
    assert.deepEqual(posted[0].context.node_ids, ["B"]);
  });
}
