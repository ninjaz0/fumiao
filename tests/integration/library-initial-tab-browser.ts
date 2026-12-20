import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { MAX_ASSET_SELECTION } from "@fumiao/original-api/asset-limits";
import { verifyFavoriteNavigation } from "../helpers/studio-favorite-navigation.js";
import type { Asset, Job, StudioState } from "../../apps/web/studio/state.js";

// The library opens on the tab that holds the newest work, whether a job or an
// upload made it. Once a tab has been picked, leaving and coming back keeps the
// tab the person was on.

const harness = spawn(process.execPath, ["--import", "tsx", "tests/integration/smoke-studio-nest.ts", "--serve"], {
  stdio: ["ignore", "pipe", "pipe"],
});
const exited = once(harness, "exit");
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const [, origin, user, password] = await new Promise<RegExpMatchArray>((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`Studio harness startup timed out\n${output}`)), 180_000);
    const collect = (chunk: Buffer) => {
      output += chunk.toString();
      const match = output.match(/Isolated Studio (http:\/\/[^\s]+)\/studio\nSynthetic login ([^\s]+) \/ ([^\s]+)/);
      if (match) { clearTimeout(timer); resolve(match); }
    };
    harness.stdout.on("data", collect);
    harness.stderr.on("data", collect);
    harness.once("exit", (code) => { clearTimeout(timer); reject(new Error(`Studio harness exited: ${code}\n${output}`)); });
  });
  browser = await chromium.launch();
  const login = await browser.newPage({ baseURL: origin });
  await login.goto("/studio");
  await login.locator('[name="user"]').fill(user);
  await login.locator('[name="pw"]').fill(password);
  await login.locator('.auth-form [type="submit"]').click();
  await expect(login.locator(".shell")).toBeVisible();
  const storageState = await login.context().storageState();
  await login.close();

  const context = await browser.newContext({
    baseURL: origin,
    storageState,
    reducedMotion: "reduce",
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  try {
    const now = Math.floor(Date.now() / 1000);
    const pixel = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      "base64",
    );
    const videoJob = (state: StudioState, created: number): Job => ({
      id: 987654321,
      owner: state.me.id,
      author: state.me.name,
      kind: "video",
      model: "MiniMax H3",
      prompt: "一段视频",
      status: "done",
      refs: [],
      seconds: 5,
      created,
      ratio: "16:9",
      quality: 480,
    });
    const imageUpload = (state: StudioState, created: number): Asset => ({
      id: "0123456789abcdef0123456789abcdef",
      owner: state.me.id,
      kind: "ref",
      mime: "image/png",
      name: "上传.png",
      w: 64,
      h: 64,
      created,
    });
    type Library = (state: StudioState) => Pick<StudioState, "jobs" | "assets"> & Partial<Pick<StudioState, "favorites">>;
    let library: Library = () => ({ jobs: [], assets: [] });
    let refreshGate: Promise<void> | undefined;
    await page.route("**/api/state", async (route) => {
      await refreshGate;
      const response = await route.fetch();
      const state: StudioState = await response.json();
      await route.fulfill({ response, json: { ...state, ...library(state) } });
    });
    await page.route(
      (url) => url.pathname.startsWith("/media/"),
      (route) => route.fulfill({ contentType: "image/png", body: pixel }),
    );

    const types = page.getByRole("tablist", { name: "资产类型" });
    const tab = (name: string) => types.getByRole("tab", { name, exact: true });
    const arrive = async (expected: string, fromHome = false) => {
      const entry = fromHome ? page.getByRole("button", { name: "打开资产" }) : page.locator('nav [data-nav="library"]');
      await entry.click();
      await expect(tab(expected)).toHaveAttribute("aria-selected", "true");
    };
    const home = () => page.locator('nav [data-nav="home"]').click();
    const uploadedLast: Library = (state) => ({
      jobs: [videoJob(state, now - 600)],
      assets: [imageUpload(state, now - 60)],
    });
    const generatedLast: Library = (state) => ({
      jobs: [videoJob(state, now - 60)],
      assets: [imageUpload(state, now - 600)],
    });
    for (const [setup, expected, label] of [
      [uploadedLast, "图片", "an image uploaded after a video job"],
      [generatedLast, "视频", "a video job made after an image upload"],
      [(state: StudioState) => ({ jobs: [videoJob(state, now)], assets: [{ ...imageUpload(state, now), created: undefined }] }), "视频", "an upload without a timestamp"],
    ] as const) {
      library = setup;
      await page.goto("/studio");
      await arrive(expected);
      console.log(`The library opens on ${expected} for ${label}`);
    }

    library = () => ({ jobs: [], assets: [] });
    await page.goto("/studio");
    await arrive("视频");
    console.log("The library opens on 视频 for an empty library");
    const multiSelect = page.getByRole("button", { name: "多选", exact: true });
    const empty = page.locator("#library-grid .empty-state");
    for (const kind of ["视频", "图片", "语音"]) {
      await tab(kind).click();
      await expect(empty).toHaveText(`生成或上传的${kind}会出现在这里`);
      await expect(multiSelect).toHaveCount(0);
    }
    await page.getByRole("tab", { name: "收藏夹" }).click();
    await expect(empty).toHaveText("还没有收藏。在作品上点星标，就会收在这里");
    await expect(multiSelect).toHaveCount(0);

    const memberState: StudioState = await (await context.request.get("/api/state")).json();
    const headers = { Origin: origin, "X-Workspace-Id": String(memberState.workspace_id) };
    const upload = await context.request.post("/api/assets", {
      headers: { ...headers, "Content-Type": "image/png" },
      data: pixel,
    });
    assert.equal(upload.status(), 200, await upload.text());
    const asset: Asset = await upload.json();
    const assetKey = "asset:" + asset.id;
    const peerFavorite = async (favorite: boolean) => {
      const response = await context.request.put("/api/favorites", { headers, data: { keys: [assetKey], favorite } });
      assert.equal(response.status(), 200, await response.text());
      assert.equal((await response.json()).favorites.includes(assetKey), favorite);
    };
    await peerFavorite(true);
    const otherIds = Array.from({ length: MAX_ASSET_SELECTION }, (_, i) => (i + 1).toString(16).padStart(32, "0"));
    library = state => ({
      jobs: [],
      assets: [asset, ...otherIds.map(id => ({ ...imageUpload(state, now), id }))],
      favorites: [...state.favorites, ...otherIds.map(id => "asset:" + id)],
    });
    await page.goto("/studio");
    await arrive("图片");
    await page.getByRole("tab", { name: "收藏夹" }).click();
    await multiSelect.click();
    const all = page.getByRole("checkbox", { name: "全选当前分类" });
    const first = page.locator(`[data-act="select-asset"][data-key="${assetKey}"]`);
    const checkedCards = page.locator("#library-grid").getByRole("checkbox", { checked: true });
    const count = page.locator(".selection-count");
    await all.click();
    await expect(count).toHaveText(`已选择 ${MAX_ASSET_SELECTION} 项内容`);
    await expect(first).toBeChecked();
    await expect(checkedCards).toHaveCount(MAX_ASSET_SELECTION);
    await peerFavorite(false);
    await expect(first).toHaveCount(0, { timeout: 20_000 });
    await expect(count).toHaveText(`已选择 ${MAX_ASSET_SELECTION} 项内容`);
    await expect(checkedCards).toHaveCount(MAX_ASSET_SELECTION - 1);
    await expect(all).toBeChecked();
    await all.click();
    await expect(count).toHaveText("已选择 1 项内容");
    await expect(checkedCards).toHaveCount(0);
    await expect(all).not.toBeChecked();
    const saved = page.waitForResponse(response => response.request().method() === "PUT" &&
      new URL(response.url()).pathname === "/api/favorites");
    await page.getByRole("group", { name: "批量操作" }).getByRole("button", { name: "收藏", exact: true }).click();
    const receipt = await saved;
    assert.deepEqual(receipt.request().postDataJSON(), { keys: [assetKey], favorite: true });
    assert.equal(receipt.status(), 200, await receipt.text());
    const afterSave: StudioState = await (await context.request.get("/api/state", { headers })).json();
    assert.ok(afterSave.favorites.includes(assetKey));
    await expect(first).toBeChecked();

    // A tab someone picked outranks the newest work when they come back.
    library = uploadedLast;
    await page.goto("/studio");
    await arrive("图片", true);
    await home();
    library = generatedLast;
    await page.waitForResponse(response => response.url().endsWith("/api/state") && response.ok(), { timeout: 15000 });
    await arrive("视频");
    // Explicitly picking the already selected tab must count as a preference.
    await tab("视频").click();
    await home();
    library = uploadedLast;
    await page.waitForResponse(response => response.url().endsWith("/api/state") && response.ok(), { timeout: 15000 });
    await arrive("视频", true);
    await tab("语音").click();
    await expect(tab("语音")).toHaveAttribute("aria-selected", "true");
    await home();
    await expect(types).not.toBeVisible();
    await arrive("语音");
    await home();
    await arrive("语音", true);
    console.log("Leaving the library and coming back keeps the tab the person picked");

    let writtenFavorites: string[] = [];
    library = state => ({
      jobs: [],
      favorites: writtenFavorites,
      assets: Array.from({ length: 80 }, (_, i) => ({
        ...imageUpload(state, now - i),
        id: (i + 1).toString(16).padStart(32, "0"),
      })),
    });
    await page.goto("/studio?page=library");
    const cards = page.locator("#library-grid .asset-card");
    await expect(cards).toHaveCount(80);
    await page.locator('[data-act="start-select"]').click();
    await cards.first().locator(".asset-preview").click();
    await tab("图片").press("Enter");
    await expect(cards.first().locator(".asset-preview")).toHaveAttribute("aria-pressed", "true");
    await page.locator('[data-act="cancel-select"]').click();
    const opener = cards.nth(50).locator(".asset-preview");
    await opener.scrollIntoViewIfNeeded();
    await opener.focus();
    const scroll = await page.evaluate(() => scrollY);
    assert.ok(scroll > 0);
    await opener.press("Enter");
    await expect(page.locator('[data-act="close-detail"]')).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(opener).toBeFocused();
    assert.equal(await page.evaluate(() => scrollY), scroll);

    let releaseFavorite!: () => void;
    const firstWrite = new Promise<void>(resolve => { releaseFavorite = resolve; });
    const writes: boolean[] = [];
    await page.route("**/api/favorites", async route => {
      const { keys, favorite } = route.request().postDataJSON();
      writes.push(favorite);
      if (writes.length === 1) await firstWrite;
      writtenFavorites = favorite ? keys : [];
      await route.fulfill({ json: { favorites: writtenFavorites } });
    });
    const star = cards.first().locator('[data-act="favorite"]');
    try {
      await star.press("Enter");
      await expect(star).toHaveAttribute("aria-pressed", "true");
      await star.press("Enter");
      await expect(star).toHaveAttribute("aria-pressed", "false");
    } finally {
      releaseFavorite();
    }
    await expect.poll(() => writes).toEqual([true, false]);
    await star.press("Enter");
    await expect.poll(() => writtenFavorites.length).toBe(1);
    await page.getByRole("tab", { name: "收藏夹" }).click();
    await star.press("Enter");
    const undo = page.getByRole("button", { name: "撤销", exact: true });
    await expect(cards).toHaveCount(0);
    await expect(undo).toBeFocused();
    await undo.press("Enter");
    await expect(star).toBeFocused();
    await expect(star).toHaveAttribute("aria-pressed", "true");
    await page.unroute("**/api/favorites");

    library = state => ({ jobs: [videoJob(state, now - 600)], assets: [] });
    for (const entry of ["图片复刻", "首页"]) {
      await page.goto("/studio");
      await expect(page.getByRole("button", { name: "打开资产" })).toBeVisible();
      const tool = entry === "图片复刻";
      if (tool) {
        await page.locator('nav [data-nav="tools"]').click();
        await page.locator("#card-image-remake").click();
        await expect(page.getByRole("button", { name: "从本地上传" }).first()).toBeVisible();
        await expect(page.getByRole("button", { name: "从资产库选择" })).toHaveCount(0);
      }
      let resume!: () => void;
      refreshGate = new Promise(resolve => { resume = resolve; });
      try {
        const uploaded = page.waitForResponse(response => response.request().method() === "POST" &&
          new URL(response.url()).pathname === "/api/assets");
        const input = tool ? page.locator('.creative-slot input[type="file"]').first() : page.locator("#files");
        const name = entry + "新图片.png";
        await input.setInputFiles({ name, mimeType: "image/png", buffer: pixel });
        const response = await uploaded;
        assert.equal(response.status(), 200);
        const receipt: Asset = await response.json();
        const stored: StudioState = await (await context.request.get("/api/state")).json();
        const added = stored.assets.find(asset => asset.id === receipt.id);
        assert.ok(added?.created);
        assert.equal(receipt.created, added.created);
        if (tool) await expect(page.locator(".creative-sources").getByText(name, { exact: true })).toBeVisible();
        else await expect(page.locator('.composer [data-act="reference"]')).toHaveAttribute("aria-label", /已添加 1 个素材/);
        await arrive("图片", !tool);
        await expect(page.locator(`[data-asset-key="asset:${receipt.id}"]`)).toBeVisible();
      } finally {
        refreshGate = undefined;
        resume();
      }
      console.log(entry + "上传后，工作区刷新前即可在图片标签看到该素材");
    }

    await page.unrouteAll({ behavior: "wait" });
    await verifyFavoriteNavigation(page, origin, pixel);
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await context.close();
  }
} finally {
  await browser?.close();
  harness.kill("SIGTERM");
  await exited;
}
