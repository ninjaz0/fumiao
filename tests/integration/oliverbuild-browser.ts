import test from "node:test";
import { once } from "node:events";
import { createServer } from "node:http";
import { build } from "esbuild";
import { chromium, expect } from "@playwright/test";
import { forward } from "@fumiao/web-compat/proxy";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { canvasRunsFixture } from "../helpers/canvas-runs.js";
import { fakeGateway } from "../helpers/oliverbuild.js";

// Render the real login and profile components without building Next.js or
// starting workers. Keep the Web proxy, API, Strict cookies and OIDC redirects.
test("OliverBuild guest conflict, password sign-in, linking, OIDC sign-in and unlink in Chromium", async (t) => {
  const f = await canvasRunsFixture();
  t.after(() => f.cleanup());
  await f.db.query("UPDATE users SET email='synthetic@example.test' WHERE id=$1", [f.member.id]);
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `
        import {createRoot} from "react-dom/client";
        import Auth from "./apps/web/auth/Auth";
        import {Profile} from "./apps/web/studio/SettingsProfile";
        const root = createRoot(document.querySelector("main"));
        fetch("/api/state").then(async res => {
          root.render(res.ok
            ? <Profile state={await res.json()} draft={{current:null}} />
            : <Auth loadingLogo="/mark.svg" />);
        });`,
    },
    bundle: true,
    jsx: "automatic",
    write: false,
    outfile: "test.js",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  let backend: string;
  const web = createServer(async (req, res) => {
    const target = new URL(req.url!, "http://" + req.headers.host);
    if (target.pathname === "/studio") {
      res.setHeader("content-type", "text/html; charset=utf-8");
      res.end(
        '<!doctype html><html lang="zh-CN"><main></main><script src="/test.js"></script></html>',
      );
    } else if (target.pathname === "/test.js") {
      res.setHeader("content-type", "text/javascript");
      res.end(outputFiles.find((file) => file.path.endsWith("test.js"))!.contents);
    } else if (target.pathname.startsWith("/api/")) {
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers))
        if (typeof value === "string") headers.set(name, value);
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const response = await forward(
        new Request(target, {
          method: req.method,
          headers,
          body: chunks.length ? Buffer.concat(chunks) : undefined,
        }),
        backend,
      );
      response.headers.forEach((value, name) => res.setHeader(name, value));
      res.setHeader("set-cookie", response.headers.getSetCookie());
      res.statusCode = response.status;
      res.end(Buffer.from(await response.arrayBuffer()));
    } else res.writeHead(204).end();
  });
  web.listen(0, "127.0.0.1");
  await once(web, "listening");
  t.after(() => {
    web.close();
    web.closeAllConnections();
  });
  const address = web.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  const origin = "http://localhost:" + address.port;
  const { issuer } = await fakeGateway(t, origin);
  const app = await createOriginalApp(f.p);
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  backend = await app.getUrl();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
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
  await expect(page.getByRole("alert")).toContainText("请先用原方式登录");
  await page.locator('[name="user"]').fill("member");
  await page.locator('[name="pw"]').fill("canvas-storage-fixture");
  await click("登录");
  await authorize("绑定 OliverBuild 账号");
  await expect(page.getByText("已绑定 OliverBuild 账号。", { exact: true })).toBeVisible();
  await page.context().clearCookies();
  await page.goto(origin + "/studio");
  await authorize("用 OliverBuild 账号登录");
  await expect(page.locator(".profile-readonly")).toHaveText("member");
  await click("解除绑定");
  await click("确认解除绑定");
  await expect(page.getByRole("alert")).toContainText("已解除绑定");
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
