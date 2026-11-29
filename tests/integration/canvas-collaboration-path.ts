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
