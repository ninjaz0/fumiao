import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { chromium, expect, type Route } from "@playwright/test";
import { build } from "esbuild";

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
          {instance!==null && <FloatingCanvasAgent key={instance} portalHost={stageHost} visible isAdmin workspace={1} userId={1} projectId="canvas"
            allowedModels={["fixed"]} canvasNodes={items} selectedNodes={[]} activeScript={null}
            runs={new Map()} getCanvasRevision={async()=>7} onCanvasRevision={async()=>{}}
            onCanvasSend={()=>{}} onClose={()=>{}} onRecharge={()=>{}} onApplyChatToCanvas={async()=>{}} />}</>;
      }
      createRoot(document.getElementById("root")).render(<Canvas/>);
    `,
  },
  bundle: true, write: false, jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
});

type Posted = { uid: string; text: string; model: string; context: { node_ids?: string[] } };

async function composer(t: test.TestContext, onPost?: (route: Route, count: number) => Promise<"lost" | void>, onCreate?: (id: string) => Promise<void>) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  t.after(() => browser.close());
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
      await onCreate?.(created);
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
