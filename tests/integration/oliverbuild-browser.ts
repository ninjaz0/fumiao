import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import test from "node:test";
import { chromium, expect } from "@playwright/test";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { canvasRunsFixture } from "../helpers/canvas-runs.js";
import { fakeGateway } from "../helpers/oliverbuild.js";
import { settings, setTab } from "./studio-settings-browser.js";

// Use localhost for Studio and 127.0.0.1 for the synthetic issuer so that
// Strict cookies and the cross-site return are exercised by Chromium.
const scenario =
  "OliverBuild guest conflict, password sign-in, linking, OIDC sign-in, unlink and account creation in Chromium";
test(scenario, { timeout: 120_000 }, async (t) => {
  // node:test runs after hooks in registration order. Drain clients before
  // servers so an in-flight browser request can't hold app.close() open.
  const cleanup = new AsyncDisposableStack();
  t.after(() => cleanup.disposeAsync());
  const f = await canvasRunsFixture();
  cleanup.defer(() => f.cleanup());
  await f.db.query("UPDATE users SET email='synthetic@example.test' WHERE id=$1", [f.member.id]);
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  await probe[Symbol.asyncDispose]();
  assert.ok(address && typeof address !== "string");
  const origin = "http://localhost:" + address.port;
  delete process.env.FUMIAO_OLIVERBUILD_DEFAULT_SPEND_POLICY;
  const { issuer, state } = await fakeGateway(t, origin);
  const app = await createOriginalApp(f.p);
  cleanup.defer(async () => {
    app.getHttpServer().closeAllConnections();
    await app.close();
  });
  await app.listen(0, "127.0.0.1");
  const web = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "apps/web",
      "-H",
      "127.0.0.1",
      "-p",
      String(address.port),
    ],
    {
      env: {
        ...process.env,
        API_INTERNAL_URL: await app.getUrl(),
        FUMIAO_REPOSITORY_ROOT: process.cwd(),
        NEXT_TELEMETRY_DISABLED: "1",
      },
      stdio: "inherit",
    },
  );
  const closed = once(web, "exit");
  cleanup.defer(async () => {
    const timer = setTimeout(() => web.kill("SIGKILL"), 10_000);
    web.kill("SIGTERM");
    await closed.finally(() => clearTimeout(timer));
  });
  await expect
    .poll(
      async () => {
        try {
          const response = await fetch(origin + "/health", { signal: AbortSignal.timeout(2_000) });
          await response.text();
          return response.ok;
        } catch {
          return false;
        }
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  const browser = await chromium.launch();
  cleanup.defer(() => browser.close());
  const page = await browser.newPage({ baseURL: origin });
  const profile = async () => {
    await settings(page);
    await setTab(page, "profile");
  };
  const policy = async () => {
    const wallet = await page.request.get("/api/v1/creative/wallet");
    assert.equal(wallet.status(), 200);
    assert.equal(wallet.headers()["x-fumiao-web"], "next");
    return (await wallet.json()).policy;
  };
  await page.route("**/*", (route) =>
    [issuer, origin].includes(new URL(route.request().url()).origin)
      ? route.continue()
      : route.abort(),
  );
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click({ timeout: 5000 });
  const authorize = async (name: string) => {
    await click(name);
    await page.locator("a").filter({ hasText: "授权" }).click({ timeout: 5000 });
  };
  await page.goto(origin + "/studio");
  await authorize("用 OliverBuild 账号登录");
  await expect(page.locator(".auth-form").getByRole("alert")).toContainText("请先用原方式登录");
  await page.locator('[name="user"]').fill("member");
  await page.locator('[name="pw"]').fill("canvas-storage-fixture");
  await click("登录");
  await profile();
  assert.equal(await policy(), "plan_only");
  await authorize("绑定 OliverBuild 账号");
  await expect(page.getByText("已绑定 OliverBuild 账号。", { exact: true })).toBeVisible();
  await page.context().clearCookies();
  await page.goto(origin + "/studio");
  await authorize("用 OliverBuild 账号登录");
  await profile();
  await expect(page.locator(".profile-readonly")).toHaveText("member");
  assert.equal(await policy(), "plan_only");
  await click("解除绑定");
  await click("确认解除绑定");
  await expect(page.locator(".auth-form").getByRole("alert")).toContainText("已解除绑定");
  // A fresh subject signs up without a pre-existing Fumiao account.
  state.profile = { sub: randomUUID(), preferred_username: "new-member" };
  await authorize("用 OliverBuild 账号登录");
  await expect(page.locator(".shell")).toBeVisible();
  assert.equal(await policy(), "auto_unlimited");
  await page.context().clearCookies();
  await page.route(origin + "/api/v1/auth/oliverbuild/status", (route) =>
    route.fulfill({ status: 404 }),
  );
  const disabled = page.waitForResponse(
    (r) => r.url().endsWith("/oliverbuild/status") && r.status() === 404,
  );
  await page.goto(origin + "/studio");
  await disabled;
  await expect(page.getByRole("button", { name: "登录", exact: true })).toBeVisible();
  await expect(page.getByText("用 OliverBuild 账号登录")).toHaveCount(0);
});
