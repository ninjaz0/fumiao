import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { join } from "node:path";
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
    await new Promise<void>((resolve, reject) => {
      let output = "";
      const timer = setTimeout(
        () => failed(new Error("Studio harness startup timed out")),
        180_000,
      );
      const cleanup = () => {
        clearTimeout(timer);
        harness.stdout!.off("data", read);
        harness.stderr!.off("data", read);
        harness.off("error", failed);
        harness.off("exit", exited);
      };
      const failed = (error: Error) => {
        cleanup();
        reject(error);
      };
      const exited = (code: number | null) =>
        failed(
          new Error(
            `Studio harness exited with ${code}: ${output.replace(/^Synthetic login .*$/gm, "Synthetic login [redacted]")}`,
          ),
        );
      const read = (chunk: Buffer) => {
        output = (output + chunk.toString()).slice(-16000);
        const origin = output.match(
          /Isolated Studio (http:\/\/[^\s]+)\/studio/,
        );
        const login = output.match(/Synthetic login (\S+) \/ (\S+)\r?\n/);
        if (!origin || !login) return;
        [baseURL, username, password] = [origin[1], login[1], login[2]];
        cleanup();
        resolve();
      };
      harness.stdout!.on("data", read);
      harness.stderr!.on("data", read);
      harness.once("error", failed);
      harness.once("exit", exited);
    });
    console.log("Started isolated Studio harness");
    browser = await chromium.launch({ headless: true });
  },
  { timeout: 190_000 },
);
after(
  async () => {
    try {
      await browser?.close();
    } finally {
      if (
        harness?.pid &&
        harness.exitCode === null &&
        harness.signalCode === null
      ) {
        const closed = once(harness, "exit");
        const timer = setTimeout(() => harness.kill("SIGKILL"), 30_000);
        harness.kill("SIGTERM");
        try {
          await closed;
        } finally {
          clearTimeout(timer);
        }
        console.log("Stopped isolated Studio harness");
      }
    }
  },
  { timeout: 40_000 },
);

async function authenticated(run: (page: Page) => Promise<void>) {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1440, height: 1000 },
  });
  try {
    const response = await context.request.post("/api/login", {
      data: { name: username, password },
    });
    assert.equal(response.status(), 200);
    await run(await context.newPage());
  } finally {
    await context.close();
  }
}

async function screenshot(page: Page, name: string) {
  if (process.env.STUDIO_EVIDENCE)
    await page.screenshot({
      path: join(process.env.STUDIO_EVIDENCE, name + ".png"),
      fullPage: true,
    });
}

const failures = ["503", "network"] as const;
const sequences = failures.flatMap(first => [[first], ...failures.map(second => [first, second])]);
for (const sequence of sequences) {
  for (const recovery of ["automatic", "explicit"] as const) {
    test(`bootstrap ${sequence.join(" then ")}: ${recovery} retry recovers Studio`, async () => {
      await authenticated(async (page) => {
        let requests = 0;
        await page.route("**/api/state", async (route) => {
          const failure = sequence[requests++];
          if (!failure) return route.continue();
          if (failure === "network") return route.abort("failed");
          return route.fulfill({
            status: 503,
            json: { detail: "工作台暂不可用" },
          });
        });
        await page.goto("/studio");
        const capture = sequence.length === 1 && sequence[0] === "503" && recovery === "automatic";
        if (process.env.STUDIO_BEFORE && capture) {
          await screenshot(page, "before-initial");
          await page.waitForTimeout(7100);
          await screenshot(page, "before-after-7s");
          console.log(
            `Before fix after 7s: state requests=${requests}, loading=${await page.locator(".loading-screen").isVisible()}`,
          );
        }
        const alert = page
          .getByRole("alert", { name: "工作台加载失败" })
          .filter({ hasText: "暂时无法打开工作台" });
        await expect(alert).toContainText("正在自动重试");
        const retry = alert.getByRole("button", {
          name: "立即重试",
          exact: true,
        });
        await expect(retry).toBeVisible();
        if (capture) await screenshot(page, "after-error");
        if (recovery === "explicit") {
          for (let i = 0; i < sequence.length; i++) {
            await retry.click();
            await expect.poll(() => requests).toBeGreaterThan(i + 1);
          }
        }
        await expect(page.locator(".account")).toBeVisible({ timeout: 6000 * sequence.length + 6000 });
        assert.ok(
          requests > sequence.length,
          `Expected retry, got ${requests} state requests`,
        );
        await expect(alert).toBeHidden();
        if (capture) await screenshot(page, "after-recovered");
        console.log(
          `${sequence.join(", ")} ${recovery}: visible Studio, state requests=${requests}`,
        );
      });
    });
  }
}

test("budget settings recover in place and keep edits with their policy", async () => {
  await authenticated(async (page) => {
    await page.route("**/api/budgets", route => route.fulfill({
      status: 503, json: { detail: "预算策略暂不可用" },
    }), { times: 1 });
    await page.goto("/studio");
    await settings(page);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await setTab(page, "budgets");
    const panel = page.locator(".settings-section");
    await expect(panel.getByRole("alert")).toHaveText(/预算策略暂不可用/);
    await expect(panel.getByText("正在加载预算策略…")).toBeHidden();
    await panel.getByRole("button", { name: "重试" }).click();
    const threshold = panel.getByLabel("告警阈值（积分）");
    await expect(threshold).toBeVisible();
    await expect(panel.getByRole("alert")).toBeHidden();
    const period = panel.getByLabel("统计周期");
    await period.selectOption("daily");
    const initialDaily = await threshold.inputValue();
    await period.selectOption("monthly");
    await threshold.fill("731");
    await period.selectOption("daily");
    await expect(threshold).toHaveValue(initialDaily);
    await period.selectOption("monthly");
    await expect(threshold).toHaveValue("731");
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/budgets", async route => {
      await pending;
      await route.continue();
    }, { times: 1 });
    try {
      await panel.getByRole("button", { name: /保存预算策略|更新预算策略/ }).click();
      await expect(panel.getByRole("button", { name: "正在保存…" })).toBeDisabled();
      await threshold.fill("732");
    } finally {
      release();
    }
    await expect(panel.getByRole("button", { name: "更新预算策略" })).toBeEnabled();
    await expect(panel.getByText(/积分（告警 731）/)).toBeVisible();
    await expect(threshold).toHaveValue("732");
  });
});

test("initial 401 keeps login behavior without bootstrap retry", async () => {
  await authenticated(async (page) => {
    let requests = 0;
    await page.route("**/api/state", (route) => {
      requests++;
      return route.fulfill({ status: 401, json: { detail: "请登录" } });
    });
    await page.goto("/studio");
    await expect(
      page.getByRole("heading", { name: "登录工作台" }),
    ).toBeVisible();
    await page.waitForTimeout(7100);
    assert.equal(requests, 1);
    await expect(
      page.getByRole("button", { name: "立即重试", exact: true }),
    ).toBeHidden();
  });
});

test("normal authenticated load is unchanged", async () => {
  await authenticated(async (page) => {
    await page.goto("/studio");
    await expect(page.locator(".account")).toBeVisible();
    await expect(
      page.getByRole("alert", { name: "工作台加载失败" }),
    ).toBeHidden();
  });
});

test("anonymous Studio still shows login", async () => {
  const context = await browser.newContext({ baseURL });
  try {
    const page = await context.newPage();
    await page.goto("/studio");
    await expect(
      page.getByRole("heading", { name: "登录工作台" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "立即重试", exact: true }),
    ).toBeHidden();
  } finally {
    await context.close();
  }
});
