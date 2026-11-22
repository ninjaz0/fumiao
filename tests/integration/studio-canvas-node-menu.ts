import { expect, type Page } from "@playwright/test";
import { request, settings, setTab } from "./studio-settings-browser.js";

export async function verifyCanvasNodeMenu(
  page: Page,
  workspace: number,
  installed = false,
) {
  if (!installed) {
    await setTab(page, "plugins");
    await page
      .getByLabel("选择插件文件")
      .setInputFiles(
        "plugins/example-review-notes/example-review-notes.fmplugin.json",
      );
    await expect(
      page.getByText(/画布节点.*检查节点文案|检查节点文案.*画布节点/),
    ).toBeVisible();
    await page.getByRole("button", { name: "确认导入", exact: true }).click();
    const toggle = page.getByRole("switch", { name: "审片备注开关" });
    const enabled = await request(
      page,
      "/api/admin/plugins/example-review-notes/state",
      "POST",
      () => toggle.click(),
    );
    expect(enabled.ok()).toBe(true);
  }
  const headers = {
    Origin: new URL(page.url()).origin,
    "X-Workspace-Id": String(workspace),
  };
  const created = await page.request.post("/api/canvases", {
    headers,
    data: { title: "节点菜单验收" },
  });
  const project = await created.json();
  const path = "/api/canvases/" + project.id;
  const doc = {
    nodes: [
      {
        id: "script",
        type: "text",
        x: 0,
        y: 0,
        title: "镜头文案",
        text: "海面日出",
      },
    ],
    edges: [],
  };
  const saved = await page.request.put(path + "/document", {
    headers,
    data: {
      expected_revision: project.revision,
      title: project.title,
      document: doc,
    },
  });
  expect(saved.ok()).toBe(true);
  await page.goto("/canvas/" + project.id + "?workspace=" + workspace);
  const node = page.locator('.react-flow__node[data-id="script"]');
  const openMenu = async () => {
    await node.click({ button: "right" });
    await page.getByRole("button", { name: "检查节点文案" }).click();
    return page.getByRole("dialog", { name: "检查节点文案" });
  };
  const dialog = await openMenu();
  const endpoint = "**/api/plugins/example-review-notes/actions/check-copy";
  let original: unknown;
  await page.route(
    endpoint,
    async (route) => {
      original = route.request().postDataJSON();
      const committed = await route.fetch();
      expect(committed.ok()).toBe(true);
      await route.abort();
    },
    { times: 1 },
  );
  await dialog.getByRole("button", { name: "执行" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  const [retried] = await Promise.all([
    page.waitForRequest(endpoint),
    dialog.getByRole("button", { name: "执行" }).click(),
  ]);
  expect(retried.postDataJSON()).toEqual(original);
  await expect(
    page.getByText("节点文案 4 字，旁白 0 字", { exact: true }),
  ).toBeVisible();
  // Another editor commits while this one still holds the previous revision.
  const current = await (await page.request.get(path, { headers })).json();
  expect(
    (
      await page.request.put(path + "/document", {
        headers,
        data: {
          expected_revision: current.revision,
          title: project.title,
          document: {
            ...doc,
            nodes: [{ ...doc.nodes[0], text: "同事的稿件" }],
          },
        },
      })
    ).ok(),
  ).toBe(true);
  await node.getByText("海面日出", { exact: true }).dblclick();
  const input = page.getByRole("textbox", { name: "文本内容" });
  await input.fill("我的本地稿件");
  await input.press("Tab");
  const conflict = await openMenu();
  await conflict.getByRole("button", { name: "执行" }).click();
  await expect(conflict.getByRole("alert")).toContainText(
    /保存冲突|修改已保留/,
  );
  await conflict.getByRole("button", { name: "取消" }).click();
  await expect(node.getByText("我的本地稿件", { exact: true })).toBeVisible();
  const remote = await (await page.request.get(path, { headers })).json();
  expect(remote.document.nodes[0].text).toBe("同事的稿件");
  await page.goto("/studio?workspace=" + workspace);
  await settings(page);
}
