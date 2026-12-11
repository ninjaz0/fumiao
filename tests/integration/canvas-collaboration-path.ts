import assert from "node:assert/strict";
import { expect, type BrowserContext, type Page } from "@playwright/test";
import type { Project } from "../../apps/web/canvas-editor/types.js";

export async function verifyCanvasCollaboration(
  context: BrowserContext,
  page: Page,
  origin: string,
  workspace: number,
) {
  const headers = { Origin: origin, "X-Workspace-Id": String(workspace) };
  const response = await context.request.post("/api/canvases", {
    headers,
    data: { title: "协作验证 " + Date.now() },
  });
  assert.equal(response.status(), 200);
  const project: Project = await response.json();
  const url = origin + "/canvas/" + project.id + "?workspace=" + workspace;
  const second = await context
    .browser()!
    .newContext({
      baseURL: origin,
      storageState: await context.storageState(),
    });
  try {
    const observer = await second.newPage();
    await observer.goto(url);
    await expect(
      observer.getByRole("button", { name: "添加便签" }),
    ).toBeVisible();
    await page.goto(url);
    await page.getByRole("button", { name: "分享画布" }).click();
    const share = page.getByRole("dialog", { name: "分享画布" });
    await expect(
      share.getByRole("textbox", { name: "画布分享链接" }),
    ).toHaveValue(url);
    await page.getByRole("button", { name: "分享画布" }).click();
    await page.getByRole("button", { name: "添加便签" }).click();
    await expect(page.locator(".kind-sticky")).toHaveCount(1);
    await observer.bringToFront();
    await expect(observer.locator(".kind-sticky")).toHaveCount(1, {
      timeout: 14000,
    });
    const snapshot: Project = await (
      await second.request.get("/api/canvases/" + project.id, { headers })
    ).json();
    const at = "/api/canvases/" + project.id + "/document";
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = observer.waitForRequest(
      (req) => req.method() === "PUT" && req.url().endsWith(at),
    );
    await observer.route("**" + at, async (route) => {
      await hold;
      await route.continue();
    });
    try {
      await observer.getByRole("button", { name: "添加便签" }).click();
      await started;
      const remote = await context.request.put(at, {
        headers,
        data: {
          expected_revision: snapshot.revision,
          title: snapshot.title + " 另一成员",
          document: snapshot.document,
        },
      });
      assert.equal(remote.status(), 200, await remote.text());
    } finally {
      release();
    }
    await expect(
      observer.getByRole("alert").filter({ hasText: /其他成员|保存冲突/ }),
    ).toBeVisible();
    await expect(observer.locator(".kind-sticky")).toHaveCount(2);
    const current: Project = await (
      await context.request.get("/api/canvases/" + project.id, { headers })
    ).json();
    assert.equal(current.document.nodes.length, 1);
    assert.equal(current.title, snapshot.title + " 另一成员");
    console.log(
      "PASS two separate canvas sessions receive saved changes and retain the local draft on a concurrent edit",
    );
  } finally {
    await second.close();
  }
}

export async function verifyAssistantUndoDuringCollaboration(
  context: BrowserContext,
  page: Page,
  origin: string,
  workspace: number,
) {
  const headers = { Origin: origin, "X-Workspace-Id": String(workspace) };
  const created = await context.request.post("/api/canvases", {
    headers, data: { title: "等待助手的画布" },
  });
  assert.equal(created.status(), 200);
  const project: Project = await created.json();
  const url = "/api/canvases/" + project.id;
  const changes = "**" + url + "/changes?*";
  const projectRoute = "**" + url;
  const chatUpdates = /\/api\/chats\/[^/?]+(?:\/events\?.*|\/messages)?$/;
  const collaborator = await context.browser()!.newContext({
    baseURL: origin, storageState: await context.storageState(),
  });
  try {
    await page.goto("/studio");
    await page.locator('nav [data-nav="canvas"]').click();
    await page.locator('a[href*="/canvas/' + project.id + '"]').first().click();
    const title = page.getByRole("textbox", { name: "画布名称" });
    await expect(title).toHaveValue(project.title);
    const localTitle = "助手编辑前的本地标题";
    await title.fill(localTitle);
    await title.press("Tab");
    await expect(page.locator(".save-state")).toHaveText("已保存");
    await page.getByRole("button", { name: "AI 创作助手", exact: true }).click();
    const agent = page.locator(".fm-floating-agent");
    const receipt = agent.getByText("已更新画布", { exact: true });
    const rename = async (twice = false) => {
      await agent.getByRole("textbox", { name: "发送消息" }).fill(twice
        ? "先把画布改名为海湾片场，再改名为海岸片场"
        : "把画布改名为海岸片场");
      await agent.getByRole("button", { name: "发送", exact: true }).click();
    };
    const undoRename = async (expectedTitle = project.title) => {
      await page.locator(".canvas-workspace").focus();
      await page.keyboard.press("Control+z");
      await expect(title).toHaveValue(expectedTitle);
      await expect(page.locator(".save-state")).toHaveText("已保存");
    };
    const sendTwoRenamesWithDelayedReceipt = async (pollFirst: boolean) => {
      let releaseChat!: () => void;
      const chatHeld = new Promise<void>((resolve) => { releaseChat = resolve; });
      await page.route(chatUpdates, async (route) => {
        if (route.request().method() === "POST") {
          const response = await route.fetch();
          await chatHeld;
          await route.fulfill({ response });
        } else {
          await chatHeld;
          await route.continue();
        }
      });
      try {
        await rename(true);
        if (pollFirst) {
          await expect(title).toHaveValue("海岸片场", { timeout: 20000 });
        } else {
          await expect.poll(async () => {
            const response = await context.request.get(url, { headers, maxRetries: 1 });
            const saved: Project = await response.json();
            return saved.title;
          }, { timeout: 20000 }).toBe("海岸片场");
          await expect(title).toHaveValue(project.title);
        }
        await expect(receipt).toHaveCount(0);
      } finally {
        releaseChat();
      }
      await expect(receipt).toHaveCount(2, { timeout: 20000 });
      await page.unroute(chatUpdates);
    };
    await sendTwoRenamesWithDelayedReceipt(true);
    await undoRename(localTitle);
    await undoRename();
    console.log("PASS consecutive assistant edits received by polling first are undoable together and preserve earlier local undo");

    let pausePolling = true;
    await page.route(changes, async (route) => {
      if (!pausePolling) return route.continue();
      const since = new URL(route.request().url()).searchParams.get("since");
      await route.fulfill({ json: { revision: Number(since) } });
    });
    await agent.getByRole("button", { name: "新对话", exact: true }).click();
    await sendTwoRenamesWithDelayedReceipt(false);
    await expect(title).toHaveValue("海岸片场");
    await undoRename();
    console.log("PASS consecutive assistant edits received by the receipt first are undoable together");

    let releaseRead!: () => void;
    const readHeld = new Promise<void>((resolve) => { releaseRead = resolve; });
    await page.route(projectRoute, async (route) => {
      const response = await route.fetch();
      await readHeld;
      await route.fulfill({ response });
    });
    try {
      await rename();
      await expect(receipt).toHaveCount(3, { timeout: 20000 });
      await title.focus();
      const read = page.waitForResponse((response) => response.url() === origin + url);
      releaseRead();
      await (await read).finished();
      await page.evaluate(() => new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }));
      await expect(title).toHaveValue(project.title);
    } finally {
      releaseRead();
      await page.unroute(projectRoute);
    }
    await page.locator(".canvas-workspace").focus();
    pausePolling = false;
    await expect(title).toHaveValue("海岸片场", { timeout: 20000 });
    await undoRename();
    console.log("PASS an assistant change deferred by a focused title remains undoable after polling resumes");

    pausePolling = true;
    const collaboratorTitle = "协作者已修改海岸片场";
    let collaboratorEdit: Project | undefined;
    await page.route(projectRoute, async (route) => {
      const response = await route.fetch();
      if (!collaboratorEdit && response.ok() && route.request().method() === "GET") {
        const assistant: Project = await response.json();
        if (assistant.title === "海岸片场") {
          const updated = await collaborator.request.put(url + "/document", {
            headers,
            data: { expected_revision: assistant.revision, title: collaboratorTitle, document: assistant.document },
          });
          assert.equal(updated.status(), 200, await updated.text());
          collaboratorEdit = await updated.json();
          return route.fulfill({ json: collaboratorEdit });
        }
      }
      return route.fulfill({ response });
    });
    await rename();
    await expect(title).toHaveValue(collaboratorTitle, { timeout: 20000 });
    await page.locator(".canvas-workspace").focus();
    await page.keyboard.press("Control+z");
    await expect(title).toHaveValue(collaboratorTitle);
    await expect(page.locator(".save-state")).toHaveText("已保存");
    const current: Project = await (await collaborator.request.get(url, { headers })).json();
    assert.equal(current.revision, collaboratorEdit!.revision);
    assert.equal(current.title, collaboratorTitle);
    console.log("PASS an assistant refresh containing a newer remote save cannot undo that save");
  } finally {
    await page.unroute(projectRoute);
    await page.unroute(changes);
    await page.unroute(chatUpdates);
    await collaborator.close();
  }
}
