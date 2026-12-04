import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { chromium, expect, type Browser, type Locator, type Page } from "@playwright/test";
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
  const desktop = { columns: 2, topOffset: 0, rowGaps: [14], footerInsets };
  expect(await gridGeometry()).toEqual(desktop);
  await expect(page.locator(".plugin-heading p")).toHaveCSS(
    "margin-bottom",
    "0px",
  );
  const theme = page.getByRole("button", { name: "切换外观主题" });
  await theme.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await gridGeometry()).toEqual(desktop);
  await page.setViewportSize({ width: 480, height: 960 });
  expect(await gridGeometry()).toEqual({
    columns: 1,
    topOffset: null,
    rowGaps: [14, 14],
    footerInsets,
  });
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
