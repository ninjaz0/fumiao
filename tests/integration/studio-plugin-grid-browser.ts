import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { chromium, expect, type Browser, type Locator, type Page, type Request } from "@playwright/test";
import { settings, setTab } from "./studio-settings-browser.js";

const harness = spawn(
  process.execPath,
  ["--import", "tsx", "tests/integration/smoke-studio-nest.ts", "--serve"],
  { stdio: ["ignore", "pipe", "pipe"] },
);
const exited = once(harness, "exit");
const cards = ".plugin-connections > .plugin-connection";
let browser: Browser | undefined;
let page: Page;

before(
  async () => {
    let output = "";
    const ready = new Promise<RegExpMatchArray>((resolve) => {
      const collect = (chunk: Buffer) => {
        output = (output + chunk.toString()).slice(-16000);
        const match = output.match(
          /Isolated Studio (http:\/\/[^\s]+)\/studio\r?\nSynthetic login (\S+) \/ (\S+)\r?\n/,
        );
        if (match) resolve(match);
      };
      harness.stdout.on("data", collect);
      harness.stderr.on("data", collect);
    });
    const [, origin, name, password] = await Promise.race([
      ready,
      exited.then(([code]) => {
        throw new Error(
          `Studio exited with ${code}: ${output.replace(/^Synthetic login .*$/gm, "[redacted]")}`,
        );
      }),
    ]);
    browser = await chromium.launch();
    const context = await browser.newContext({
      baseURL: origin,
      viewport: { width: 1280, height: 900 },
      colorScheme: "light",
    });
    const login = await context.request.post("/api/login", {
      data: { name, password },
    });
    assert.equal(login.status(), 200);
    for (const id of ["flow", "gpu", "muse"]) {
      const file = JSON.parse(
        await readFile(`plugins/${id}/${id}.fmplugin.json`, "utf8"),
      );
      const install = await context.request.post("/api/admin/plugins/import", {
        headers: { Origin: origin },
        data: { file },
      });
      assert.equal(install.status(), 201, await install.text());
    }
    page = await context.newPage();
    await page.goto("/studio");
    await settings(page);
    await setTab(page, "plugins");
    await expect(page.locator(cards)).toHaveCount(3);
  },
  { timeout: 190_000 },
);

after(
  async () => {
    try {
      await browser?.close();
    } finally {
      harness.kill("SIGTERM");
      await exited;
    }
  },
  { timeout: 40_000 },
);

async function gridGeometry() {
  return page.locator(cards).evaluateAll((elements) => {
    const box = elements.map((element) => element.getBoundingClientRect());
    const [first, second, third] = box;
    const columns = new Set(box.map(({ x }) => x)).size;
    return {
      columns,
      topOffset: columns === 2 ? second.top - first.top : null,
      rowGaps:
        columns === 2
          ? [third.top - Math.max(first.bottom, second.bottom)]
          : [second.top - first.bottom, third.top - second.bottom],
      footerInsets: elements.map((element, i) => {
        const { left, right, bottom } = box[i];
        const footer = element
          .querySelector(".plugin-card-foot")!
          .getBoundingClientRect();
        const style = getComputedStyle(element);
        return [
          footer.left - left - parseFloat(style.borderLeftWidth),
          right - footer.right - parseFloat(style.borderRightWidth),
          bottom - footer.bottom - parseFloat(style.borderBottomWidth),
        ];
      }),
    };
  });
}

test("plugin grid owns spacing and footers in both themes and on narrow screens", async () => {
  const footerInsets = Array.from({ length: 3 }, () => [0, 0, 0]);
  for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width: 1280, height: 900 });
    if (theme === "dark") await page.getByRole("button", { name: "切换外观主题" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

    for (const [width, height, columns] of [
      [320, 568, 1], [390, 844, 1], [480, 960, 1],
      [1120, 800, 2], [1280, 900, 2], [1440, 900, 2],
    ]) {
      await page.setViewportSize({ width, height });
      await expect.poll(gridGeometry, { message: `${theme}, ${width}×${height}` }).toEqual({
        columns,
        topOffset: columns === 2 ? 0 : null,
        rowGaps: columns === 2 ? [14] : [14, 14],
        footerInsets,
      });
      await expect(page.locator(".plugin-heading p")).toHaveCSS("margin-bottom", "0px");
    }
  }
});

test("plugin drawer and contributed settings page keep their own heading styles", async () => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const gpu = page.locator(cards).filter({
    has: page.getByRole("switch", { name: "GPU 节点开关" }),
  });
  await gpu.getByRole("button", { name: "设置", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: /GPU 节点/ });
  const title = drawer.getByRole("heading", { level: 3 });
  await expect(title).toHaveCSS("font-size", "16px");
  await expect(title).toHaveCSS("font-weight", "650");
  await drawer.getByRole("button", { name: "关闭插件设置" }).click();
  await setTab(page, "plugin:gpu:nodes");
  const heading = page.locator(".plugin-page > .page-heading");
  await expect(heading).toHaveText(/GPU 实例/);
  await expect(heading).toHaveCSS("margin-bottom", "0px");
});

test("reopening the same plugin during its exit outlives the old drawer's timer", async t => {
  const tab = await page.context().newPage();
  t.after(() => tab.close());
  await tab.goto("/studio");
  await settings(tab);
  await setTab(tab, "plugins");
  await tab.clock.install();
  await tab.addStyleTag({ content: ":root { --motion-sheet-exit: 1500ms !important }" });
  const opener = tab.locator(cards).filter({ hasText: "GPU 节点" }).getByRole("button", { name: "设置", exact: true });
  const drawer = tab.getByRole("dialog", { name: /GPU 节点/ });
  await opener.click();
  await expect(drawer).toBeVisible();
  await tab.keyboard.press("Escape");
  // A click without a preceding pointerdown or keydown does not finish a pending exit.
  await opener.evaluate((button: HTMLButtonElement) => {
    const old = document.querySelector<HTMLDialogElement>("dialog.plugin-drawer");
    if (!old || old.open) throw new Error("Expected the closed drawer to still be mounted");
    button.click();
  });
  await expect(drawer).toBeVisible();
  await tab.clock.fastForward(1600);
  await expect(drawer.getByRole("button", { name: "关闭插件设置" })).toBeEnabled();
});

test("installed versions show a disabled import action while an uninstalled plugin remains importable (#58)", async () => {
  await setTab(page, "plugins");
  const imports: string[] = [];
  const onRequest = (request: Request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/admin/plugins/import") {
      imports.push(request.url());
    }
  };
  page.on("request", onRequest);
  try {
    for (const id of ["flow", "gpu", "muse", "example-reading-time"]) {
      await page.getByLabel("选择插件文件").setInputFiles(`plugins/${id}/${id}.fmplugin.json`);
      const preview = page.locator("form.plugin-overview");
      await expect(preview).toBeVisible();
      if (id === "example-reading-time") {
        await expect(preview.getByRole("button", { name: "确认导入" })).toBeEnabled();
      } else {
        await expect(preview.getByRole("button", { name: "已安装", exact: true })).toBeDisabled();
        await expect(preview.getByRole("status")).toHaveText("当前已安装相同版本，无需重复导入");
      }
      await preview.getByRole("button", { name: "取消", exact: true }).click();
      await expect(preview).toHaveCount(0);
    }
    assert.deepEqual(imports, []);
  } finally {
    page.off("request", onRequest);
  }
});

const serviceName = "隔离验收 Flow 服务";

async function ensureFlowService() {
  const url = "/api/admin/connections";
  const existing = await page.request.get(url);
  assert.equal(existing.status(), 200);
  if ((await existing.json()).some((service: { name: string }) => service.name === serviceName)) return;
  const created = await page.request.post(url, {
    headers: { Origin: new URL(page.url()).origin },
    data: {
      name: serviceName,
      pluginId: "flow",
      version: "2.0.0",
      config: { baseUrl: "https://1.1.1.1", apiKey: "synthetic-flow" },
    },
  });
  assert.equal(created.status(), 201, await created.text());
}

test("service-list failures preserve plugin cards and can recover inside a plugin drawer (#67)", async () => {
  await ensureFlowService();
  const endpoint = "**/api/admin/connections";
  let reads = 0;
  await setTab(page, "profile");
  await page.route(endpoint, (route) => {
    if (route.request().method() !== "GET" || ++reads > 2) return route.continue();
    return route.fulfill({ status: 503, json: { detail: "服务列表暂不可用" } });
  });
  const drawer = page.getByRole("dialog", { name: /Flow2API/ }).and(page.locator("dialog[open]"));
  try {
    await setTab(page, "plugins");
    const error = page.getByRole("alert").filter({ hasText: "服务列表暂不可用" });
    await expect(error).toBeVisible();
    const grid = page.locator(cards);
    await expect(grid).toHaveCount(3);
    await grid.filter({ hasText: "Flow2API" }).getByRole("button", { name: "设置", exact: true }).click();
    const localError = drawer.getByRole("alert").filter({ hasText: "服务列表暂不可用" });
    await expect(localError).toBeVisible();
    const retry = localError.getByRole("button", { name: "重试", exact: true });
    await retry.click();
    await expect.poll(() => reads).toBe(2);
    await expect(retry).toBeEnabled();
    await expect(localError).toBeVisible();
    await retry.click();
    await expect(drawer.getByText(serviceName, { exact: true })).toBeVisible();
    await expect(localError).toHaveCount(0);
    await drawer.getByRole("button", { name: "关闭插件设置" }).click();
    await expect(drawer).toHaveCount(0);
    await expect(grid).toHaveCount(3);
    assert.equal(reads, 3);
  } finally {
    await page.unroute(endpoint);
    const close = drawer.getByRole("button", { name: "关闭插件设置" });
    if (await close.isVisible()) await close.click();
  }
});

test("each connection test replaces the last outcome for that service (#66)", async () => {
  await ensureFlowService();
  await setTab(page, "profile");
  await setTab(page, "plugins");
  await page.locator(cards).filter({ hasText: "Flow2API" })
    .getByRole("button", { name: "设置", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: /Flow2API/ });
  const service = drawer.locator(".plugin-service-card").filter({ hasText: serviceName });
  const probe = service.getByRole("button", { name: "测试连接", exact: true });
  const successes = service.getByRole("status").filter({ hasText: "连接成功" });
  const failures = service.getByRole("alert").filter({ hasText: "连接测试超时" });
  const endpoint = "**/api/admin/connections/*/health";
  const statuses = [200, 504, 200, 504];
  let sent = 0;
  await page.route(endpoint, (route) => {
    const status = statuses[sent++];
    assert.ok(status, "Unexpected extra connection test");
    return route.fulfill(status === 200
      ? { status, json: { ready: true, models: ["veo-3.1"] } }
      : { status, json: { detail: "连接测试超时" } });
  });
  try {
    for (const status of statuses) {
      await probe.click();
      await expect(status === 200 ? successes : failures).toBeVisible();
      await expect(status === 200 ? failures : successes).toHaveCount(0);
    }
    assert.equal(sent, statuses.length);
  } finally {
    await page.unroute(endpoint);
    await drawer.getByRole("button", { name: "关闭插件设置" }).click();
  }
});

async function retryRemoval(dialog: Locator, confirm: Locator, endpoint: string) {
  const requests: unknown[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(endpoint, async route => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) {
      await gate;
      return route.fulfill({ status: 503, json: { detail: "移除请求暂时失败" } });
    }
    return route.continue();
  });
  try {
    await confirm.click();
    await expect(confirm).toBeDisabled();
    await page.keyboard.press("Escape");
    await page.mouse.click(5, 5);
    await expect(dialog).toBeVisible();
    assert.equal(requests.length, 1);
    release();
    await expect(dialog.getByRole("alert")).toHaveText("移除请求暂时失败");
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    assert.deepEqual(requests, [requests[0], requests[0]]);
  } finally {
    release();
    await page.unroute(endpoint);
  }
}

test("the contributed GPU removal dialog locks Escape and the backdrop while removing an instance", async () => {
  const origin = new URL(page.url()).origin;
  const pair = await page.request.post("/api/plugins/gpu/pages/nodes/actions/pair", {
    headers: { Origin: origin }, data: { payload: { name: "测试实例", models: ["breeze-tts-2"] } },
  });
  assert.equal(pair.status(), 200);
  const code = / ([A-Za-z0-9_-]{43})$/.exec((await pair.json()).result.value)?.[1];
  assert.ok(code);
  const secret = randomBytes(32).toString("base64url");
  const enrollment = await page.request.post("/agent/gpu/enroll", {
    headers: { Authorization: "Bearer " + secret }, data: { code, secret },
  });
  assert.equal(enrollment.status(), 200);
  await setTab(page, "plugins");
  await setTab(page, "plugin:gpu:nodes");
  await page.getByRole("button", { name: "移除", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "移除", exact: true });
  await retryRemoval(dialog, dialog.getByRole("button", { name: /^(确定|处理中…)$/ }), "**/api/plugins/gpu/pages/nodes/actions/remove");
  await expect(page.getByText("测试实例", { exact: true })).toHaveCount(0);
});

test("plugin removal stays open during submission and can retry a failed request in place", async () => {
  await setTab(page, "plugins");
  const card = page.locator(cards).filter({ hasText: "GPU 节点" });
  await card.getByRole("button", { name: "设置", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: /GPU 节点/ });
  await drawer.getByRole("button", { name: "移除插件", exact: true }).click();
  await retryRemoval(drawer, drawer.getByRole("button", { name: "确认移除", exact: true }), "**/api/admin/plugins/*/state");
  await expect(card).toHaveCount(0);
});

test("a lost rollback receipt cannot reverse the confirmed plugin version", async () => {
  const headers = { Origin: new URL(page.url()).origin };
  const file = JSON.parse(await readFile("plugins/example-reading-time/example-reading-time.fmplugin.json", "utf8"));
  const installed = async (): Promise<{ version: string; revision: number }> => {
    const response = await page.request.get("/api/admin/plugins");
    assert.equal(response.status(), 200);
    return (await response.json()).find((plugin: { id: string }) => plugin.id === file.id);
  };
  const install = async (version: string, revision?: number) => {
    const response = await page.request.post("/api/admin/plugins/import", {
      headers, data: { file: { ...file, version }, revision },
    });
    assert.equal(response.status(), 201, await response.text());
  };
  await install("1.0.0");
  await install("1.1.0", (await installed()).revision);
  const approved = await installed();
  await page.goto("/studio");
  await settings(page);
  await setTab(page, "plugins");
  await page.locator(cards).filter({ hasText: file.label }).getByRole("button", { name: "设置", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: new RegExp(file.label) });
  await drawer.getByText("版本与更新", { exact: true }).click();
  await drawer.getByRole("button", { name: "回到 1.0.0", exact: true }).click();
  const confirm = drawer.getByRole("button", { name: "确认回退", exact: true });
  const path = "**/api/admin/plugins/" + file.id + "/rollback";
  const revisions: number[] = [];
  await page.route(path, async route => {
    revisions.push(route.request().postDataJSON().revision);
    if (revisions.length === 1) {
      await route.fulfill({ status: 503, json: { detail: "回退服务暂时不可用" } });
      return;
    }
    const response = await route.fetch();
    assert.ok(response.ok(), await response.text());
    await route.abort("failed");
  });
  try {
    await confirm.click();
    await expect(drawer.getByRole("alert")).toHaveText("回退服务暂时不可用");
    await confirm.click();
    await expect.poll(async () => (await installed()).version).toBe("1.0.0");
    await expect(confirm).toHaveCount(0);
    await expect(drawer.getByRole("button", { name: "回到 1.1.0", exact: true })).toBeVisible();
    await expect(drawer.getByText("已回到 1.0.0", { exact: true })).toBeVisible();
    assert.deepEqual(revisions, [approved.revision, approved.revision]);
    assert.equal((await installed()).revision, approved.revision + 1);
  } finally {
    await page.unroute(path);
    await drawer.getByRole("button", { name: "关闭插件设置" }).click();
  }
});

test("disabling a redeem code identifies that code and leaves the other code in its batch usable", async () => {
  await setTab(page, "redeemAdmin");
  const batch = "同批次的两张兑换码";
  await page.getByLabel("批次名称").fill(batch);
  await page.getByLabel("生成张数").fill("2");
  await page.getByRole("button", { name: "批量生成" }).click();
  const rows = page.locator(".ledger-card > div > div").filter({ has: page.getByText(batch, { exact: true }) });
  await expect(rows).toHaveCount(2);
  const [prefix, sibling] = await rows.locator("code").allTextContents();
  const selected = rows.filter({ has: page.getByText(prefix, { exact: true }) });
  await selected.getByRole("button", { name: "停用" }).click();
  const dialog = page.getByRole("dialog", { name: "停用兑换码「" + prefix + "」？" });
  await expect(dialog).toContainText("该兑换码立即失效");
  await dialog.getByRole("button", { name: "停用", exact: true }).click();
  await expect(selected).toContainText("已停用");
  await expect(rows.filter({ has: page.getByText(sibling, { exact: true }) }).getByRole("button", { name: "停用" })).toBeEnabled();
});
