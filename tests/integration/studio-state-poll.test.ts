import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import {
  chromium,
  expect,
  type Browser,
  type Locator,
  type Page,
  type Request,
} from "@playwright/test";
import type { CreditEntry, StudioState } from "../../apps/web/studio/state.js";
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

async function openStudio(prepare?: (page: Page) => Promise<void>) {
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
    await prepare?.(page);
    await page.goto("/studio");
    const name = page.locator(".account [data-current-name]");
    await expect(name).toBeVisible();
    return { context, page, name };
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function saveNickname(page: Page, nickname: string) {
  await page.locator(".account").click();
  await page.locator('.menu-item[data-nav="settings"]').click();
  await page.locator('[data-act="settings-tab"][data-value="profile"]').click();
  await page.locator("#nickname").fill(nickname);
  await page.getByRole("button", { name: "保存更改" }).click();
}

const ledgerEntries: CreditEntry[] = Array.from({ length: 51 }, (_, index) => ({
  id: 100 - index,
  action: "adjust",
  amount: 1,
  balance: 100 - index,
  created: 1_700_000_000 - index,
  note: `几何验收流水 ${index + 1}`,
}));
const rechargeConfig = {
  min_yuan: 1,
  max_yuan: 100,
  methods: [{ id: "test", label: "本机测试" }],
  orders: [],
};
const rechargeOrders = Array.from({ length: 31 }, (_, index) => ({
  id: `geometry-order-${index}`,
  amount: (index + 1) * 100,
  credits: (index + 1) * 10,
  created: 1_700_000_000 - index,
  method: "test",
  state: "paid",
}));
const settingsFailure = "暂时无法保存验收设置";
const pluginId = "geometry-settings-test";
const extensionFixture = {
  format: 1,
  id: pluginId,
  label: "验收扩展",
  version: "1.0.0",
  adapterVersion: "1.0.0",
  extensionOnly: true,
  settingsPages: [
    {
      id: "export",
      title: "导出设置",
      view: "fields",
      fields: [{ id: "format", label: "字幕格式", options: ["SRT", "WebVTT"] }],
    },
  ],
  contributes: {
    version: 1,
    settingsPages: [
      {
        id: "preview",
        title: "验收插件预览",
        program:
          '{ view() { return { schema: 1, title: "验收插件预览", blocks: [{ type: "text", text: "插件预览已加载" }] }; } }',
      },
    ],
  },
};

async function box(locator: Locator) {
  await expect(locator).toBeVisible();
  const bounds = await locator.boundingBox();
  assert.ok(bounds, `${locator} has no bounds`);
  return bounds;
}

async function verticalGap(above: Locator, below: Locator) {
  const [upper, lower] = await Promise.all([box(above), box(below)]);
  return lower.y - upper.y - upper.height;
}

async function closeSettingsDialog(dialog: Locator) {
  await dialog.getByRole("button", { name: "关闭对话框" }).click();
  await expect(dialog).toBeHidden();
}

async function checkHistoryFooter({
  list,
  rows,
  more,
  pageSize,
}: {
  list: Locator;
  rows: Locator;
  more: Locator;
  pageSize: number;
}) {
  await expect(rows).toHaveCount(pageSize);
  const last = rows.last();
  await last.scrollIntoViewIfNeeded();
  await more.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 0.5 });
  await expect(more).toBeInViewport();
  expect(
    await verticalGap(last, more),
    `${more} gap below the last row`,
  ).toBeGreaterThanOrEqual(8);
  const [listBounds, action] = await Promise.all([box(list), box(more)]);
  expect(
    Math.abs(action.x + action.width / 2 - listBounds.x - listBounds.width / 2),
    `${more} centered under the list`,
  ).toBeLessThanOrEqual(2);
  await more.click();
  await expect(rows).toHaveCount(pageSize + 1);
  await expect(more).toHaveCount(0);
}

async function expectErrorColor(message: Locator) {
  const danger = await message.evaluate((element) => {
    const probe = document.createElement("span");
    probe.style.color = getComputedStyle(element).getPropertyValue("--danger");
    return probe.style.color;
  });
  assert.ok(danger, "Missing danger color");
  await expect(message).toHaveCSS("color", danger);
}

async function checkLedgerFooter(scope: Locator) {
  const list = scope.locator(".credit-ledger");
  await checkHistoryFooter({
    list,
    rows: list.locator(".credit-ledger-row"),
    more: scope.getByRole("button", { name: "加载更多", exact: true }),
    pageSize: 50,
  });
}

async function checkHistoryGeometry(page: Page) {
  await setTab(page, "credits");
  await page.route("**/api/credits?before=51", (route) =>
    route.fulfill({ json: { history: ledgerEntries.slice(50) } }),
  );
  const card = page.locator(".ledger-card").filter({
    has: page.getByRole("heading", { name: "积分明细", exact: true, level: 3 }),
  });
  await checkLedgerFooter(card);

  await page.route("**/api/recharge", (route) =>
    route.fulfill({
      json: { ...rechargeConfig, orders: rechargeOrders.slice(0, 30) },
    }),
  );
  await page.route("**/api/recharge?before=geometry-order-29", (route) =>
    route.fulfill({
      json: { ...rechargeConfig, orders: rechargeOrders.slice(30) },
    }),
  );
  await page.getByRole("button", { name: "充值记录", exact: true }).click();
  const recharge = page.getByRole("dialog", { name: "充值记录" });
  await checkHistoryFooter({
    list: recharge.locator(".recharge-orders"),
    rows: recharge.getByRole("button", { name: /积分.*已到账/ }),
    more: recharge.getByRole("button", { name: "加载更多", exact: true }),
    pageSize: 30,
  });
  await closeSettingsDialog(recharge);

  await setTab(page, "creditAdmin");
  await page.route(
    "**/api/admin/credits?workspace=*",
    (route) =>
      route.fulfill({
        json: { accounts: [], history: ledgerEntries.slice(0, 50) },
      }),
    { times: 1 },
  );
  await page.route("**/api/admin/credits?workspace=*&before=51", (route) =>
    route.fulfill({ json: { accounts: [], history: ledgerEntries.slice(50) } }),
  );
  await page.getByRole("button", { name: "明细", exact: true }).first().click();
  await checkLedgerFooter(page.getByRole("dialog", { name: /积分明细$/ }));
}

async function checkCreditForms(page: Page) {
  await setTab(page, "creditAdmin");
  await page.getByRole("button", { name: "调整", exact: true }).first().click();
  const adjustment = page.getByRole("dialog", { name: "调整积分" });
  const select = adjustment.getByRole("combobox", { name: "操作" });
  const amount = adjustment.getByRole("spinbutton", { name: "积分数量" });
  const note = adjustment.getByRole("textbox", { name: "原因" });
  const adjust = adjustment.getByRole("button", { name: "确认调整" });
  const [direction, quantity] = await Promise.all([box(select), box(amount)]);
  expect(Math.abs(direction.x - quantity.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(direction.width - quantity.width)).toBeLessThanOrEqual(1);
  const labelTop = await select.evaluate((element) => {
    const label =
      element instanceof HTMLSelectElement ? element.labels?.[0] : null;
    if (!label) throw new Error("Missing adjustment direction label");
    return label.getBoundingClientRect().top;
  });
  expect(direction.y - labelTop).toBeGreaterThanOrEqual(16);
  await expect(adjustment.getByRole("alert")).toHaveCount(0);
  await amount.fill("2");
  await note.fill("验收调整");
  await page.route("**/api/admin/credits/adjust", (route) =>
    route.fulfill({ status: 503, json: { detail: settingsFailure } }),
  );
  await adjust.click();
  const adjustmentError = adjustment.getByRole("alert");
  await expect(adjustmentError).toHaveText(settingsFailure);
  await expectErrorColor(adjustmentError);
  expect(await verticalGap(adjustmentError, adjust)).toBeGreaterThanOrEqual(8);
  await closeSettingsDialog(adjustment);

  await setTab(page, "credits");
  await page.route("**/api/recharge", (route) =>
    route.fulfill({ json: rechargeConfig }),
  );
  await page.getByRole("button", { name: "充值", exact: true }).click();
  const recharge = page.getByRole("dialog", { name: "充值积分" });
  const methods = recharge.getByRole("group", { name: "付款方式" });
  const create = recharge.getByRole("button", { name: "创建充值订单" });
  await expect(recharge.getByRole("alert")).toHaveCount(0);
  const gap = await verticalGap(methods, create);
  assert.ok(
    gap >= 12 && gap <= 20,
    `Recharge button follows the payment methods by ${gap}px`,
  );
  await page.route("**/api/recharge/orders", (route) =>
    route.fulfill({ status: 503, json: { detail: settingsFailure } }),
  );
  await create.click();
  const rechargeError = recharge.getByRole("alert");
  await expect(rechargeError).toHaveText(settingsFailure);
  await expectErrorColor(rechargeError);
  expect(await verticalGap(rechargeError, create)).toBeGreaterThanOrEqual(8);
}

async function checkPluginGeometry(page: Page) {
  await setTab(page, "plugins");
  const paymentCard = page.locator(".plugin-connection").filter({
    has: page.getByRole("switch", { name: "充值渠道开关" }),
  });
  await paymentCard.getByRole("button", { name: "设置", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "充值渠道 · 设置" });
  const paymentsEnabled = drawer.getByRole("switch", { name: "充值渠道开关" });
  if (!(await paymentsEnabled.isChecked())) await paymentsEnabled.click();
  await expect(paymentsEnabled).toBeChecked();
  const labels = ["网关 HTTPS 地址", "商户号", "商户密钥", "通道号（可选）"];
  for (const method of ["支付宝", "USDT-Plasma"]) {
    const merchant = drawer.locator("section").filter({
      has: page.getByRole("heading", { name: method, exact: true }),
    });
    const configure = merchant.getByText("配置商户", { exact: true });
    await configure.click();
    for (let index = 1; index < labels.length; index++) {
      const previous = merchant.getByLabel(labels[index - 1], { exact: true });
      const next = merchant.getByText(labels[index], { exact: true });
      expect(
        await verticalGap(previous, next),
        `${method} gap before ${labels[index]}`,
      ).toBeGreaterThanOrEqual(8);
    }
    const channel = merchant.getByLabel("通道号（可选）", { exact: true });
    const merchantSave = merchant.getByRole("button", { name: "保存商户配置" });
    expect(await verticalGap(channel, merchantSave)).toBeGreaterThanOrEqual(8);
    const [channelBounds, saveBounds] = await Promise.all([
      box(channel),
      box(merchantSave),
    ]);
    expect(Math.abs(channelBounds.x - saveBounds.x)).toBeLessThanOrEqual(2);
    await configure.click();
  }
  await drawer.getByRole("button", { name: "关闭插件设置" }).click();
  await expect(drawer).toBeHidden();

  await setTab(page, `extension/${pluginId}/export`);
  const extension = page.locator(".settings-content");
  const form = extension.locator("form").filter({ has: page.getByRole("combobox", { name: "字幕格式" }) });
  const format = form.getByRole("combobox", { name: "字幕格式" });
  const save = form.getByRole("button", { name: "保存", exact: true });
  expect(
    await verticalGap(extension.getByText("验收扩展 · 1.0.0"), form),
  ).toBeGreaterThanOrEqual(8);
  expect((await box(format)).height).toBeGreaterThanOrEqual(32);
  expect(await verticalGap(format, save)).toBeGreaterThanOrEqual(8);
  const fieldsetInsets = await form.locator("fieldset").evaluate((fieldset) => {
    const card = fieldset.parentElement;
    if (!card) throw new Error("Missing extension settings card");
    const field = fieldset.getBoundingClientRect();
    const bounds = card.getBoundingClientRect();
    const style = getComputedStyle(card);
    return [
      field.left -
        bounds.left -
        parseFloat(style.borderLeftWidth) -
        parseFloat(style.paddingLeft),
      bounds.right -
        field.right -
        parseFloat(style.borderRightWidth) -
        parseFloat(style.paddingRight),
    ];
  });
  for (const inset of fieldsetInsets)
    expect(Math.abs(inset)).toBeLessThanOrEqual(1);
  await format.selectOption("WebVTT");
  await page.route(`**/api/admin/plugins/${pluginId}/pages/export`, (route) =>
    route.fulfill({ status: 503, json: { detail: settingsFailure } }),
  );
  await save.click();
  const status = extension.getByRole("status");
  await expect(status).toHaveText(settingsFailure);
  expect(await verticalGap(form, status)).toBeGreaterThanOrEqual(8);
  await expectErrorColor(status);

  const viewFailure = "插件预览暂不可用，无法读取当前工作区的验收设置";
  await page.route(
    `**/api/plugins/${pluginId}/pages/preview/view`,
    (route) => route.fulfill({ status: 503, json: { detail: viewFailure } }),
    { times: 1 },
  );
  await setTab(page, `plugin:${pluginId}:preview`);
  const alert = extension.getByRole("alert");
  const retry = extension.getByRole("button", { name: "重试", exact: true });
  await expect(alert).toHaveText(viewFailure);
  const [message, action] = await Promise.all([box(alert), box(retry)]);
  const retryGap = Math.max(
    action.x - message.x - message.width,
    action.y - message.y - message.height,
  );
  expect(retryGap).toBeGreaterThanOrEqual(8);
  await retry.click();
  await expect(alert).toHaveCount(0);
  await expect(extension.getByText("插件预览已加载")).toBeVisible();
}

const geometryChecks = [
  {
    surface: "history footers",
    check: checkHistoryGeometry,
    prepare: (page: Page) =>
      page.route("**/api/state", async (route) => {
        const response = await route.fetch();
        const state: StudioState = await response.json();
        await route.fulfill({
          response,
          json: { ...state, credit_history: ledgerEntries.slice(0, 50) },
        });
      }),
  },
  { surface: "credit forms", check: checkCreditForms },
  {
    surface: "plugin forms and retry",
    check: checkPluginGeometry,
    prepare: async (page: Page) => {
      const payments: unknown = JSON.parse(
        await readFile("plugins/payments/payments.fmplugin.json", "utf8"),
      );
      for (const file of [payments, extensionFixture]) {
        const install = await page.request.post("/api/admin/plugins/import", {
          headers: { Origin: baseURL },
          data: { file },
        });
        assert.equal(install.status(), 201, await install.text());
      }
    },
  },
];

for (const viewport of [
  { width: 1440, height: 1000 },
  { width: 375, height: 667 },
]) {
  for (const theme of ["light", "dark"]) {
    const layout = `${viewport.width}×${viewport.height} ${theme}`;
    for (const { surface, check, prepare } of geometryChecks) {
      test(`#190 ${surface} at ${layout}`, { timeout: 60_000 }, async () => {
        const { context, page } = await openStudio(async (page) => {
          await page.emulateMedia({ reducedMotion: "reduce" });
          await prepare?.(page);
        });
        try {
          await settings(page);
          await page.setViewportSize(viewport);
          const html = page.locator("html");
          if ((await html.getAttribute("data-theme")) !== theme)
            await page.getByRole("button", { name: "切换外观主题" }).click();
          await expect(html).toHaveAttribute("data-theme", theme);
          await page.evaluate(async () => {
            await document.fonts.ready;
          });
          await check(page);
        } finally {
          await context.close();
        }
      });
    }
  }
}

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
    let showPoll!: () => void;
    const firstShown = new Promise<void>((resolve) => { showPoll = resolve; });
    const started = performance.now();
    const time = () => performance.now() - started;
    const reads = new Map<Request, { started: number; response?: number; finished?: number; failed?: string }>();
    try {
      const login = await context.request.post("/api/login", {
        data: { name: username, password },
      });
      assert.equal(login.status(), 200);
      const page = await context.newPage();
      page.on("request", (request) => {
        if (new URL(request.url()).pathname === "/api/state") reads.set(request, { started: time() });
      });
      page.on("response", (response) => {
        const read = reads.get(response.request());
        if (read) read.response = time();
      });
      page.on("requestfinished", (request) => {
        const read = reads.get(request);
        if (read) read.finished = time();
      });
      page.on("requestfailed", (request) => {
        const read = reads.get(request);
        if (read) read.failed = request.failure()?.errorText ?? "failed";
      });
      const firstNickname = "来自慢速首读的昵称";
      const pollNickname = "来自后续轮询的昵称";
      let intercepted = 0;
      await page.route("**/api/state", async (route) => {
        const first = ++intercepted === 1;
        const response = await route.fetch();
        const state: StudioState = await response.json();
        if (first) await new Promise((resolve) => setTimeout(resolve, 24_000));
        else await firstShown;
        await route.fulfill({
          response,
          json: { ...state, me: { ...state.me, nickname: first ? firstNickname : pollNickname } },
        });
      });
      await page.goto("/studio", { waitUntil: "domcontentloaded" });
      const name = page.locator(".account [data-current-name]");
      await expect(name).toHaveText(firstNickname, { timeout: 35_000 });
      const [first, ...others] = reads.values();
      assert.ok(first?.response !== undefined);
      const arrived = first.response;
      await expect.poll(() => first.finished).toBeDefined();
      assert.equal(first.failed, undefined, "slow first state read was abandoned");
      assert.ok(others.every((read) => read.started >= arrived),
        "another state read started before the first response arrived");
      showPoll();
      await expect(name).toHaveText(pollNickname, { timeout: 12_000 });
    } finally {
      showPoll();
      console.log("Slow first state read and subsequent polls:", JSON.stringify([...reads.values()]));
      await context.close();
    }
  },
);
