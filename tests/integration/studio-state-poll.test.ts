import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium, expect, type Browser, type Page } from "@playwright/test";
import { settings, setTab } from "./studio-settings-browser.js";

let baseURL: string;
let username: string;
let password: string;
let harness: ChildProcess;
let browser: Browser;
before(
  async () => {
    harness = spawn(
      process.execPath,
      ["--import", "tsx", "tests/integration/smoke-studio-nest.ts", "--serve"],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let output = "";
    const started = new Promise<void>((resolve) => {
      harness.stdout!.on("data", (chunk: Buffer) => {
        output = (output + chunk.toString()).slice(-16000);
        const origin = output.match(
          /Isolated Studio (http:\/\/[^\s]+)\/studio/,
        );
        const login = output.match(/Synthetic login (\S+) \/ (\S+)\r?\n/);
        if (!origin || !login) return;
        [baseURL, username, password] = [origin[1], login[1], login[2]];
        resolve();
      });
    });
    harness.stderr!.on("data", (chunk: Buffer) => {
      output = (output + chunk.toString()).slice(-16000);
    });
    const exited = once(harness, "exit").then(([code]) => {
      throw new Error(`Studio harness exited with ${code}`);
    });
    await Promise.race([started, exited]);
    browser = await chromium.launch({ headless: true });
  },
  { timeout: 190_000 },
);
after(
  async () => {
    await browser?.close();
    if (harness?.exitCode === null && harness.signalCode === null) {
      const closed = once(harness, "exit");
      const timer = setTimeout(() => harness.kill("SIGKILL"), 30_000);
      harness.kill("SIGTERM");
      await closed.finally(() => clearTimeout(timer));
    }
  },
  { timeout: 40_000 },
);

async function openStudio() {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1440, height: 1000 },
  });
  const login = await context.request.post("/api/login", {
    data: { name: username, password },
  });
  assert.equal(login.status(), 200);
  const page = await context.newPage();
  await page.goto("/studio");
  const name = page.locator(".account [data-current-name]");
  await expect(name).toBeVisible();
  return { context, page, name };
}

async function saveNickname(page: Page, nickname: string) {
  await page.locator(".account").click();
  await page.locator('.menu-item[data-nav="settings"]').click();
  await page.locator('[data-act="settings-tab"][data-value="profile"]').click();
  await page.locator("#nickname").fill(nickname);
  await page.getByRole("button", { name: "保存更改" }).click();
}

test("finishing a nickname save preserves subsequent edits across settings tabs", async () => {
  const { context, page, name } = await openStudio();
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  try {
    await page.route("**/api/me", async route => {
      await pending;
      await route.continue();
    });
    await saveNickname(page, "已提交昵称");
    const field = page.getByLabel("昵称", { exact: true });
    await field.fill("还在修改的昵称");
    release();
    await expect(name).toHaveText("已提交昵称");
    await expect(page.locator("#profile-form [role=status]")).toBeEmpty();
    await setTab(page, "credits");
    await setTab(page, "profile");
    await expect(field).toHaveValue("还在修改的昵称");
    const save = page.getByRole("button", { name: "保存更改" });
    await page.route("**/api/me", route => route.fulfill({
      status: 503, json: { detail: "暂时无法保存昵称" },
    }), { times: 1 });
    await save.click();
    await expect(page.locator("#profile-form [role=status]")).toHaveText("暂时无法保存昵称");
    await expect(field).toHaveValue("还在修改的昵称");
    await save.click();
    await expect(name).toHaveText("还在修改的昵称");
  } finally {
    release();
    await context.close();
  }
});

test("history dialogs retain their rows and retry pagination in place", async () => {
  const { context, page } = await openStudio();
  const orders = Array.from({ length: 31 }, (_, i) => ({
    id: "order-" + i, amount: 100, credits: 10, created: 1000 - i, method: "test", state: "paid",
  }));
  const history = Array.from({ length: 51 }, (_, i) => ({
    id: 100 - i, action: "adjust", amount: 1, created: 1000 - i,
  }));
  const cases = [
    {
      tab: "credits", open: '[data-act="recharge-history"]', row: ".recharge-order-row",
      first: "**/api/recharge", next: "**/api/recharge?before=*",
      initial: { orders: orders.slice(0, 30) }, last: { orders: orders.slice(30) }, count: 30,
    },
    {
      tab: "creditAdmin", open: '[data-act="credit-history"]', row: ".credit-ledger-row",
      first: "**/api/admin/credits?workspace=*", next: "**/api/admin/credits?workspace=*&before=*",
      initial: { accounts: [], history: history.slice(0, 50) }, last: { history: history.slice(50) }, count: 50,
    },
  ];
  try {
    await settings(page);
    await page.setViewportSize({ width: 375, height: 667 });
    for (const view of cases) {
      await setTab(page, view.tab);
      await page.route(view.first, route => route.fulfill({ json: view.initial }), { times: 1 });
      await page.locator(view.open).first().click();
      const dialog = page.getByRole("dialog");
      const rows = dialog.locator(view.row);
      await expect(rows).toHaveCount(view.count);
      let release!: () => void;
      const pending = new Promise<void>(resolve => { release = resolve; });
      await page.route(view.next, async route => {
        await pending;
        await route.fulfill({ status: 503, json: { detail: "暂时无法读取记录" } });
      }, { times: 1 });
      try {
        await dialog.getByRole("button", { name: "加载更多" }).click();
        await expect(dialog.getByRole("button", { name: "正在加载…" })).toBeDisabled();
      } finally {
        release();
      }
      await expect(dialog.getByRole("alert")).toHaveText("暂时无法读取记录");
      await expect(dialog.getByRole("alert")).toBeInViewport();
      await expect(rows).toHaveCount(view.count);
      await expect(dialog.getByRole("button", { name: "重试" })).toBeFocused();
      await page.route(view.next, route => route.fulfill({ json: view.last }), { times: 1 });
      await page.keyboard.press("Enter");
      await expect(rows).toHaveCount(view.count + 1);
      await expect(dialog.getByRole("alert")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    }
  } finally {
    await context.close();
  }
});

test("pending settings writes retain their dialogs, inputs, and inline errors", async () => {
  const { context, page } = await openStudio();
  const dialog = page.locator("#modal[open]");
  const close = dialog.getByRole("button", { name: "关闭对话框" });
  async function failSave(path: string, submit: () => Promise<void>) {
    const action = dialog.locator('button[type="submit"]');
    const before = await action.count() ? await action.boundingBox() : null;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route("**" + path, async route => {
      await pending;
      await route.fulfill({ status: 503, json: { detail: "暂时无法保存" } });
    }, { times: 1 });
    try {
      await Promise.all([page.waitForRequest(r => new URL(r.url()).pathname === path), submit()]);
      await expect(close).toBeDisabled();
      if (before) assert.equal((await action.boundingBox())?.width, before.width, path + " submit button width");
      await page.keyboard.press("Escape");
      await page.mouse.click(1, 1);
      await expect(dialog).toBeVisible();
    } finally {
      release();
    }
    await expect(dialog.getByRole("alert")).toHaveText("暂时无法保存");
    await expect(dialog.getByRole("alert")).toBeInViewport();
    await expect(close).toBeEnabled();
  }
  try {
    await settings(page);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await setTab(page, "profile");
    await page.getByRole("button", { name: "更改密码" }).click();
    await dialog.getByLabel("当前密码").fill("current-password");
    await dialog.getByLabel("新密码", { exact: true }).fill("new-password");
    const confirm = dialog.getByLabel("确认新密码");
    await confirm.fill("different-password");
    await dialog.getByRole("button", { name: "保存" }).click();
    await expect(confirm).toBeFocused();
    await expect(confirm).toHaveAccessibleDescription("两次输入的密码不一致");
    await confirm.fill("new-password");
    await failSave("/api/me/password", () => page.keyboard.press("Enter"));
    await expect(confirm).toHaveValue("new-password");
    await expect(confirm).toBeFocused();
    await page.route("**/api/me/password", route => route.fulfill({ json: {} }), { times: 1 });
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();

    await page.getByRole("button", { name: "更改头像" }).click();
    const upload = dialog.locator('input[type="file"]');
    const pickerButton = dialog.getByRole("button", { name: "上传头像" });
    const chooser = await context.newCDPSession(page);
    try {
      await chooser.send("Page.setInterceptFileChooserDialog", { enabled: true, cancel: true });
      await upload.evaluate(input => input.addEventListener("cancel", event => {
        if (event.isTrusted) input.setAttribute("data-picker-cancelled", "true");
      }, { once: true }));
      await pickerButton.click();
      await expect(upload).toHaveAttribute("data-picker-cancelled", "true");
      await expect(pickerButton).toBeFocused();
    } finally {
      await chooser.send("Page.setInterceptFileChooserDialog", { enabled: false });
      await chooser.detach();
    }
    const file = { name: "avatar.png", mimeType: "image/png", buffer: Buffer.from("test") };
    await failSave("/api/me/avatar", () => upload.setInputFiles(file));
    await expect(upload).toHaveValue("");
    await failSave("/api/me/avatar", () => upload.setInputFiles(file));
    await close.click();

    await setTab(page, "workspaces");
    await page.getByRole("button", { name: "创建团队" }).click();
    await dialog.getByRole("button", { name: "创建", exact: true }).click();
    await expect(dialog.getByLabel("团队名称")).toHaveAccessibleDescription("请输入团队名称");
    await dialog.getByLabel("团队名称").fill("待创建团队");
    await failSave("/api/workspaces", () => dialog.getByRole("button", { name: "创建", exact: true }).click());
    await expect(dialog.getByLabel("团队名称")).toHaveValue("待创建团队");
    await close.click();

    await setTab(page, "team");
    await page.getByRole("button", { name: "添加成员" }).click();
    await dialog.getByLabel("用户名").fill("bad user");
    assert.ok(await dialog.getByLabel("用户名").evaluate((input: HTMLInputElement) => input.validity.patternMismatch));
    await dialog.getByLabel("用户名").fill("pending-user");
    await dialog.getByLabel("初始密码").fill("test-password");
    await failSave("/api/users", () => dialog.getByRole("button", { name: "添加", exact: true }).click());
    await expect(dialog.getByLabel("用户名")).toHaveValue("pending-user");
    await close.click();

    await setTab(page, "invites");
    await page.locator('[data-act="invite"]').click();
    await dialog.getByRole("button", { name: "创建邀请码" }).click();
    await expect(dialog.locator('[name="label"]')).toHaveAccessibleDescription("请填写邀请码名称");
    await dialog.locator('[name="label"]').fill("待创建邀请码");
    await failSave("/api/invite-codes", () => dialog.getByRole("button", { name: "创建邀请码" }).click());
    await expect(dialog.locator('[name="label"]')).toHaveValue("待创建邀请码");
    await close.click();

    await setTab(page, "credits");
    await page.route("**/api/recharge", route => route.fulfill({
      json: { min_yuan: 1, max_yuan: 100, methods: [{ id: "test", label: "本机测试" }], orders: [] },
    }), { times: 1 });
    await page.getByRole("button", { name: "充值", exact: true }).click();
    await failSave("/api/recharge/orders", () => dialog.getByRole("button", { name: "创建充值订单" }).click());
    await expect(dialog.locator('[name="yuan"]')).toHaveValue("10");
  } finally {
    await context.close();
  }
});

test(
  "state polls slower than the poll interval still update Studio",
  { timeout: 60_000 },
  async () => {
    const { context, page, name } = await openStudio();
    try {
      const nickname = "慢速轮询昵称";
      const reads = { started: 0, finished: 0, inFlight: 0, maxInFlight: 0 };
      await page.route("**/api/state", async (route) => {
        reads.started++;
        reads.maxInFlight = Math.max(reads.maxInFlight, ++reads.inFlight);
        try {
          const response = await route.fetch();
          const state = await response.json();
          await new Promise((resolve) => setTimeout(resolve, 7200));
          await route.fulfill({
            response,
            json: { ...state, me: { ...state.me, nickname } },
          });
          reads.finished++;
        } finally {
          reads.inFlight--;
        }
      });
      try {
        await expect(name).toHaveText(nickname, { timeout: 22_000 });
      } finally {
        if (process.env.STUDIO_EVIDENCE)
          await page.screenshot({
            path: join(
              process.env.STUDIO_EVIDENCE,
              `state-poll-${process.env.STUDIO_LABEL || "run"}.png`,
            ),
          });
        console.log(`Slow state reads: ${JSON.stringify(reads)}`);
      }
      assert.equal(reads.maxInFlight, 1, "periodic state reads overlapped");
    } finally {
      await context.close();
    }
  },
);

test(
  "a superseded state read that never answers does not stop polling",
  { timeout: 60_000 },
  async () => {
    const { context, page, name } = await openStudio();
    try {
      let reads = 0;
      await page.route("**/api/state", async (route) => {
        if (++reads === 1) return;
        const response = await route.fetch();
        const state = await response.json();
        await route.fulfill({
          response,
          json: { ...state, me: { ...state.me, nickname: `轮询${reads}` } },
        });
      });
      await expect.poll(() => reads, { timeout: 8_000 }).toBe(1);
      await saveNickname(page, "资料已保存");
      await expect
        .poll(() => reads, { timeout: 5_000 })
        .toBeGreaterThanOrEqual(2);
      const saved = reads;
      await expect(name).toHaveText(`轮询${saved}`);
      await expect
        .poll(() => reads, { timeout: 16_000 })
        .toBeGreaterThanOrEqual(saved + 2);
      await expect(name).toHaveText(`轮询${saved + 2}`);
      console.log(`Superseded hung state read, later reads: ${reads}`);
    } finally {
      await context.close();
    }
  },
);

test(
  "the latest state read that never answers is abandoned after its deadline",
  { timeout: 75_000 },
  async () => {
    const { context, page, name } = await openStudio();
    try {
      const started: number[] = [];
      await page.route("**/api/state", async (route) => {
        started.push(Date.now());
        if (started.length === 1) return;
        const response = await route.fetch();
        const state = await response.json();
        await route.fulfill({
          response,
          json: { ...state, me: { ...state.me, nickname: "超时后恢复" } },
        });
      });
      await expect(name).toHaveText("超时后恢复", { timeout: 40_000 });
      const gap = started[1] - started[0];
      console.log(`Hung state read replaced after ${gap}ms`);
      assert.ok(gap >= 19_000, `poll overlapped the hung read after ${gap}ms`);
    } finally {
      await context.close();
    }
  },
);

test(
  "a first state read slower than the poll deadline still opens Studio",
  { timeout: 60_000 },
  async () => {
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 1440, height: 1000 },
    });
    try {
      const login = await context.request.post("/api/login", {
        data: { name: username, password },
      });
      assert.equal(login.status(), 200);
      const page = await context.newPage();
      let reads = 0;
      await page.route("**/api/state", async (route) => {
        const read = ++reads;
        const response = await route.fetch();
        if (read === 1)
          await new Promise((resolve) => setTimeout(resolve, 24_000));
        await route.fulfill({ response });
      });
      const started = Date.now();
      await page.goto("/studio");
      await expect(page.locator(".account [data-current-name]")).toBeVisible({
        timeout: 35_000,
      });
      console.log(
        `Slow first state read opened Studio after ${Date.now() - started}ms`,
      );
      assert.equal(reads, 1, "slow first state read was abandoned");
    } finally {
      await context.close();
    }
  },
);
