import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium, expect, type Browser, type Page } from "@playwright/test";
import { openStudioChat } from "./studio-chat-navigation.js";

const evidence = process.env.GUEST_AUTH_EVIDENCE;
const viewport = { width: 1280, height: 800 };
const harness = spawn(
  process.execPath,
  ["--import", "tsx", "tests/integration/smoke-studio-nest.ts", "--serve"],
  { stdio: ["ignore", "pipe", "pipe"] },
);
const closed = once(harness, "close");
let browser: Browser | undefined;
let baseURL: string;
let credentials: { name: string; password: string };

before(
  async () => {
    const signal = AbortSignal.timeout(180_000);
    let output = "";
    harness.stdout.on("data", (chunk: Buffer) => {
      output = (output + chunk.toString()).slice(-16000);
      const ready = output.match(
        /Isolated Studio (http:\/\/[^\s]+)\/studio\r?\nSynthetic login (\S+) \/ (\S+)\r?\n/,
      );
      if (ready) {
        credentials = { name: ready[2], password: ready[3] };
        harness.emit("studio-ready", ready[1]);
      }
    });
    harness.stderr.on("data", (chunk: Buffer) => {
      output = (output + chunk.toString()).slice(-16000);
    });
    [baseURL] = await Promise.race([
      once(harness, "studio-ready", { signal }),
      closed.then(([code]) => {
        throw new Error(
          `Studio harness exited (${code}): ${output.replace(/^Synthetic login .*$/gm, "Synthetic login [redacted]")}`,
        );
      }),
    ]);
    browser = await chromium.launch();
  },
  { timeout: 190_000 },
);

after(
  async () => {
    try {
      await browser?.close();
    } finally {
      if (
        harness.pid &&
        harness.exitCode === null &&
        harness.signalCode === null
      ) {
        harness.kill("SIGTERM");
      }
      await closed;
    }
  },
  { timeout: 40_000 },
);

async function screenshot(page: Page, name: string) {
  if (evidence)
    await page.screenshot({
      path: join(evidence, `${name}.png`),
      animations: "disabled",
    });
}

test("the home page offers one Studio entry per navigation group for the current session", async () => {
  const context = await browser!.newContext({ baseURL, viewport, reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      const entry = page.locator(".top-actions").getByRole("link");
      await expect(entry).toHaveCount(1);
      await expect(entry).toHaveAccessibleName("登录工作台");
      await expect(page.locator(".foot-links").getByRole("link")).toHaveText(["登录", "注册", "回到顶部"]);
      await entry.click();
      await expect(page.getByRole("heading", { name: "登录工作台" })).toBeVisible();
    }
    assert.equal((await context.request.post("/api/login", { data: credentials })).status(), 200);
    await page.goto("/");
    await expect(page.locator(".top-actions").getByRole("link")).toHaveAccessibleName("进入工作台");
    await expect(page.locator(".foot-links").getByRole("link")).toHaveText(["工作台", "回到顶部"]);
  } finally {
    await context.close();
  }
});

test("guest Studio offers help and a home link without JavaScript", async () => {
  const context = await browser!.newContext({
    baseURL,
    javaScriptEnabled: false,
    viewport,
  });
  try {
    assert.equal((await context.request.get("/api/workspaces")).status(), 401);
    const page = await context.newPage();
    const response = await page.goto("/studio");
    assert.equal(response?.status(), 200);
    const loading = page.getByRole("status", { name: "弗淼 AIGC 正在加载" });
    const login = page.getByRole("button", { name: "登录", exact: true });
    const help = page.getByText(/请启用 JavaScript/);
    console.log(
      `Guest/no JS: ${response.status()}, loading=${await loading.isVisible()}, login=${await login.isVisible()}, help=${await help.isVisible()}`,
    );
    await screenshot(page, "guest-no-js");
    await expect(help).toBeVisible();
    await expect(page.getByRole("link", { name: "返回首页" })).toHaveAttribute(
      "href",
      "/",
    );
    await expect(loading).toBeHidden();
    await expect(login).toBeHidden();
  } finally {
    await context.close();
  }
});

test("login returns to the requested canvas and preserves its workspace", async () => {
  const context = await browser!.newContext({ baseURL, viewport });
  try {
    const page = await context.newPage();
    await page.goto("/canvas?workspace=1");
    const url = new URL(page.url());
    assert.equal(url.pathname, "/studio");
    assert.equal(url.searchParams.get("next"), "/canvas");
    assert.equal(url.searchParams.get("workspace"), "1");
    await page.getByLabel("用户名").fill(credentials.name);
    await page.locator('[name="pw"]').fill(credentials.password);
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await expect(page).toHaveURL(/\/canvas\?workspace=1$/);
    await expect(page.getByRole("heading", { name: "画布", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "新建画布", exact: true }).click();
    await expect(page.locator(".react-flow")).toBeVisible();
    const project = new URL(page.url()).pathname + new URL(page.url()).search;
    await context.clearCookies();
    await page.goto(project);
    await expect(page.getByRole("heading", { name: "登录工作台" })).toBeVisible();
    assert.equal(new URL(page.url()).searchParams.get("next"), project.split("?")[0]);
    await page.getByLabel("用户名").fill(credentials.name);
    await page.locator('[name="pw"]').fill(credentials.password);
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await expect(page).toHaveURL(baseURL + project);
    await expect(page.locator(".react-flow")).toBeVisible();
    const workspaceResponse = await context.request.get("/api/workspaces");
    assert.ok(workspaceResponse.ok());
    const { workspace_id: fallbackWorkspace } = await workspaceResponse.json();
    await page.goto("/canvas?workspace=987654321");
    await expect(page).toHaveURL(`${baseURL}/canvas?workspace=${fallbackWorkspace}`);
    await expect(page.getByText("无法进入原工作区，已打开「个人空间」。")).toBeVisible();
  } finally {
    await context.close();
  }
});

test("failed payment navigation offers a way back to Studio while JSON clients keep the same error", async () => {
  const context = await browser!.newContext({ baseURL, viewport });
  try {
    const page = await context.newPage();
    const path = "/api/recharge/orders/FM00000000000000000000000005/pay";
    for (const [status, message] of [[401, "请先登录"], [404, "充值订单不存在"]] as const) {
      if (status === 404)
        assert.equal((await context.request.post("/api/login", { data: credentials })).status(), 200);
      const response = await page.goto(path);
      assert.equal(response?.status(), status);
      assert.match(response.headers()["content-type"], /^text\/html\b/);
      await expect(page.getByRole("heading", { name: "无法跳转支付页面" })).toBeVisible();
      await expect(page.getByText(message, { exact: true })).toBeVisible();
      await page.getByRole("link", { name: "返回工作台" }).click();
      await expect(page).toHaveURL(baseURL + "/studio");
      const json = await context.request.get(path, { headers: { Accept: "application/json" } });
      assert.equal(json.status(), status);
      assert.match(json.headers()["content-type"], /^application\/json\b/);
      assert.equal((await json.json()).detail, message);
    }
  } finally {
    await context.close();
  }
});

test("login opens a payment receipt and ignores an external return target", async () => {
  const context = await browser!.newContext({ baseURL, viewport });
  try {
    const page = await context.newPage();
    const id = "FM-LOCAL-RECEIPT";
    await page.route(`**/api/recharge/orders/${id}`, (route) => route.fulfill({
      json: {
        id, workspace: 1, method: "alipay", method_label: "支付宝",
        amount: 100, credits: 10, created: 1, state: "paid",
        can_pay: false, payment_url: "",
      },
    }));
    await page.goto(`/studio?recharge=${id}&next=%2F%2Fexample.invalid`);
    await page.getByLabel("用户名").fill(credentials.name);
    await page.locator('[name="pw"]').fill(credentials.password);
    await page.getByRole("button", { name: "登录", exact: true }).click();
    const receipt = page.getByRole("dialog", { name: "充值订单" });
    await expect(receipt.getByText("已到账")).toBeVisible();
    await expect(receipt.getByRole("button", { name: "刷新支付结果" })).toBeHidden();
    await expect(page).toHaveURL(`${baseURL}/studio`);
  } finally {
    await context.close();
  }
});

test("JavaScript guest login, registration history, and retired invites still work", async () => {
  const context = await browser!.newContext({ baseURL, viewport });
  try {
    const page = await context.newPage();
    const login = page.getByRole("heading", { name: "登录工作台" });
    const register = page.getByRole("heading", { name: "注册账户" });
    await page.goto("/studio");
    await expect(login).toBeVisible();
    await expect(
      page.getByRole("button", { name: "登录", exact: true }),
    ).toBeEnabled();
    await expect(page.getByText(/请启用 JavaScript/)).toBeHidden();
    await screenshot(page, "guest-login");
    await page.getByRole("link", { name: "注册", exact: true }).click();
    await expect(page).toHaveURL(/\/studio#register$/);
    await expect(register).toBeVisible();
    await page.goBack();
    await expect(login).toBeVisible();
    await page.goForward();
    await expect(register).toBeVisible();
    await page.reload();
    await expect(register).toBeVisible();
    await expect(page.getByLabel("邀请码")).toBeVisible();
    await screenshot(page, "guest-register");

    await page.goto("/studio?workspace=1#invite=retired");
    await expect(page).toHaveURL(/\/studio\?workspace=1$/);
    await expect(login).toBeVisible();
    await expect(
      page.getByRole("alert").filter({ hasText: "邀请链接已停用" }),
    ).toHaveText("邀请链接已停用，请向管理员获取邀请码后注册。");
  } finally {
    await context.close();
  }
});


test("the public footer returns to the top of the document at phone and desktop widths (#73)", async () => {
  const context = await browser!.newContext({ baseURL, reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    for (const size of [{ width: 375, height: 667 }, viewport]) {
      await page.setViewportSize(size);
      await page.goto("/");
      const backToTop = page.getByRole("link", { name: "回到顶部", exact: true });
      await backToTop.scrollIntoViewIfNeeded();
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(size.height);
      await backToTop.click();
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    }
  } finally {
    await context.close();
  }
});

test("the desktop sidebar restores both preferences after a phone resize (#71)", async () => {
  const context = await browser!.newContext({ baseURL, viewport, reducedMotion: "reduce" });
  try {
    assert.equal((await context.request.post("/api/login", { data: credentials })).status(), 200);
    const page = await context.newPage();
    await page.goto("/studio");
    const collapse = page.getByRole("button", { name: "收起侧边栏" });
    const expand = page.getByRole("button", { name: "展开侧边栏" });
    const brand = page.getByRole("button", { name: "去首页", exact: true });
    await collapse.click();
    for (const expanded of [true, false]) {
      await (expanded ? expand : collapse).click();
      const selected = expanded ? collapse : expand;
      await expect(selected).toBeEnabled();
      for (const size of [{ width: 375, height: 667 }, { width: 760, height: 844 }]) {
        await page.setViewportSize(size);
        await expect(page.getByRole("button", { name: "打开导航" })).toHaveAttribute("aria-expanded", "false");
        await page.setViewportSize(viewport);
        await expect(selected).toBeVisible();
        await expect(selected).toBeEnabled();
        await expect(brand).toHaveCount(expanded ? 1 : 0);
      }
    }
  } finally {
    await context.close();
  }
});

test("chat starters preserve, replace and restore drafts according to the user's choice (#29)", async () => {
  const context = await browser!.newContext({ baseURL, viewport });
  try {
    assert.equal((await context.request.post("/api/login", { data: credentials })).status(), 200);
    const page = await context.newPage();
    await page.goto("/studio");
    await openStudioChat(page);
    await page.locator(".fm-chat-new").click();
    const composer = page.getByRole("textbox", { name: "发送消息" });
    const confirm = page.getByRole("button", { name: "替换当前草稿" });
    const starters = ["帮我构思一段视频脚本", "把灵感整理成拍摄提纲"];
    for (const [index, text] of starters.entries()) {
      const starter = page.getByRole("button", { name: text, exact: true });
      const draft = ["原有草稿", "第一行\n第二行 📝"][index];
      await composer.fill("");
      await starter.click();
      await expect(composer).toHaveValue(text);
      await expect(confirm).toHaveCount(0);
      await composer.fill(draft);
      await starter.click();
      await expect(confirm).toBeVisible();
      await expect(composer).toHaveValue(draft);
      await page.getByRole("button", { name: "取消", exact: true }).click();
      await expect(confirm).toHaveCount(0);
      await expect(composer).toHaveValue(draft);
      await page.getByRole("button", { name: "去首页", exact: true }).click();
      await openStudioChat(page);
      await expect(composer).toHaveValue(draft);
      await starter.click();
      await confirm.click();
      await expect(composer).toHaveValue(text);
      await page.getByRole("button", { name: "去首页", exact: true }).click();
      await openStudioChat(page);
      await expect(composer).toHaveValue(text);
    }
  } finally {
    await context.close();
  }
});
