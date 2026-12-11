import assert from "node:assert/strict";
import { expect, type Page, type Request } from "@playwright/test";
import sharp from "sharp";
import type { Asset, StudioState } from "../../apps/web/studio/state.js";

function gate() {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  return { held, release };
}

export async function verifyFavoriteNavigation(page: Page, origin: string, pixel: Buffer) {
  page.setDefaultTimeout(10_000);
  page.setDefaultNavigationTimeout(10_000);
  const readState = async (): Promise<StudioState> => {
    const result = await page.request.get("/api/state");
    assert.equal(result.status(), 200);
    return result.json();
  };
  const original = await readState();
  const headers = { Origin: origin, "X-Workspace-Id": String(original.workspace_id) };
  async function upload(name: string, data: Buffer) {
    const result = await page.request.post("/api/assets", {
      headers: { ...headers, "Content-Type": "image/png", "X-File-Name": name },
      data,
    });
    assert.equal(result.status(), 200);
    const asset: Asset = await result.json();
    return `asset:${asset.id}`;
  }
  const assetKey = await upload("undo.png", pixel);
  const secondKey = await upload("later.png", await sharp(pixel).resize(2, 2).png().toBuffer());
  assert.notEqual(assetKey, secondKey);
  const star = (key: string) => page.locator(`[data-act="favorite"][data-key="${key}"]`);
  const favoriteButton = star(assetKey);
  const canvas = page.getByRole("button", { name: "画布", exact: true });
  const types = page.getByRole("tablist", { name: "资产类型" });
  const images = types.getByRole("tab", { name: "图片", exact: true });
  const favorites = page.getByRole("tab", { name: "收藏夹", exact: true });
  const toast = page.locator("#toast");
  async function openFavorites(keys: string[]) {
    const seed = await page.request.put("/api/favorites", { headers, data: { keys, favorite: true } });
    assert.equal(seed.status(), 200);
    await page.goto("/studio?page=library");
    await favorites.click();
    await images.click();
    for (const key of keys) await expect(star(key)).toHaveAttribute("aria-pressed", "true");
  }
  for (const undoFails of [false, true]) {
    await openFavorites([assetKey]);
    const writes: boolean[] = [];
    const responseGate = gate();
    await page.route("**/api/favorites", async route => {
      const { keys, favorite } = route.request().postDataJSON();
      assert.deepEqual(keys, [assetKey]);
      assert.equal(route.request().headers()["x-workspace-id"], String(original.workspace_id));
      writes.push(favorite);
      if (favorite && undoFails) {
        await route.fulfill({ status: 503, json: { detail: "收藏恢复失败" } });
        return;
      }
      const result = await route.fetch();
      assert.equal(result.status(), 200);
      if (!favorite) await responseGate.held;
      await route.fulfill({ response: result });
    });
    try {
      await favoriteButton.click();
      await expect.poll(async () => (await readState()).favorites.includes(assetKey)).toBe(false);
      await page.getByRole("button", { name: "撤销", exact: true }).click();
      await expect(favoriteButton).toHaveAttribute("aria-pressed", "true");
      await canvas.click();
    } finally {
      responseGate.release();
    }
    if (undoFails) {
      await expect(toast).toHaveText("收藏恢复失败");
      assert.equal(new URL(page.url()).pathname, "/studio");
    } else {
      await page.waitForURL(url => url.pathname === "/canvas");
    }
    assert.deepEqual(writes, [false, true]);
    const persisted = await readState();
    assert.equal(persisted.me.id, original.me.id);
    assert.equal(persisted.workspace_id, original.workspace_id);
    assert.equal(persisted.favorites.includes(assetKey), !undoFails);
    if (!undoFails) {
      await page.getByRole("link", { name: "返回工作台", exact: true }).click();
      await page.locator('nav [data-nav="library"]').click();
      await expect(types).toBeVisible();
      await page.reload();
      await favorites.click();
      await images.click();
      await expect(favoriteButton).toHaveAttribute("aria-pressed", "true");
    }
    await page.unroute("**/api/favorites");
  }
  console.log("Undo before opening canvas writes false then true in the original workspace, survives return and reload, and reports failed undo before departure");

  for (const timing of ["leave before the failure", "leave after the failure"] as const) {
    await openFavorites([assetKey, secondKey]);
    const first = gate();
    const last = gate();
    const writes: Array<[string, boolean]> = [];
    const failure = "第一张素材恢复收藏失败";
    let canvasRequests = 0;
    const recordNavigation = (request: Request) => {
      if (request.isNavigationRequest() && new URL(request.url()).pathname === "/canvas") canvasRequests++;
    };
    page.on("request", recordNavigation);
    await page.route("**/api/favorites", async route => {
      const { keys, favorite } = route.request().postDataJSON();
      assert.equal(keys.length, 1);
      assert.equal(route.request().headers()["x-workspace-id"], String(original.workspace_id));
      const key = keys[0];
      writes.push([key, favorite]);
      if (key === assetKey && favorite) {
        await route.fulfill({ status: 503, json: { detail: failure } });
        return;
      }
      const result = await route.fetch();
      assert.equal(result.status(), 200);
      await (key === assetKey ? first : last).held;
      await route.fulfill({ response: result });
    });
    try {
      await star(assetKey).click();
      await expect.poll(async () => (await readState()).favorites.includes(assetKey)).toBe(false);
      await page.getByRole("button", { name: "撤销", exact: true }).click();
      await expect(star(assetKey)).toHaveAttribute("aria-pressed", "true");
      await star(secondKey).click();
      await expect(star(secondKey)).toHaveCount(0);
      if (timing === "leave before the failure") await canvas.click();
      first.release();
      await expect(toast).toHaveText(failure);
      await expect.poll(async () => (await readState()).favorites.includes(secondKey)).toBe(false);
      if (timing === "leave after the failure") await canvas.click();

      const saved = page.waitForResponse(response => response.url().endsWith("/api/favorites") &&
        response.request().postDataJSON().keys[0] === secondKey);
      last.release();
      assert.equal((await saved).status(), 200);
      await expect(toast).toHaveText(failure);
      const feedback = await toast.innerText();
      await page.getByRole("tab", { name: "生成历史", exact: true }).click();
      await expect(star(assetKey)).toHaveAttribute("aria-pressed", "false");
      await expect(star(secondKey)).toHaveAttribute("aria-pressed", "false");
      assert.equal(new URL(page.url()).pathname, "/studio");
      assert.equal(canvasRequests, 0);
      assert.deepEqual(writes, [[assetKey, false], [assetKey, true], [secondKey, false]]);
      const persisted = await readState();
      assert.equal(persisted.me.id, original.me.id);
      assert.equal(persisted.workspace_id, original.workspace_id);
      const favoritesAtFailure = [assetKey, secondKey].map(key => persisted.favorites.includes(key));
      assert.deepEqual(favoritesAtFailure, [false, false]);
      console.log(timing, JSON.stringify({
        path: new URL(page.url()).pathname, canvasRequests, feedback, favoritesAtFailure,
        writes: writes.map(([key, favorite]) => [key === assetKey ? "A" : "B", favorite]),
      }));
    } finally {
      first.release();
      last.release();
      page.off("request", recordNavigation);
      await page.unroute("**/api/favorites");
    }
    const retry = timing === "leave before the failure";
    if (retry) await star(assetKey).click();
    await canvas.click();
    await page.waitForURL(url => url.pathname === "/canvas");
    const afterLeaving = await readState();
    assert.equal(afterLeaving.favorites.includes(assetKey), retry);
    assert.equal(afterLeaving.favorites.includes(secondKey), false);
    console.log(`Mixed favorite writes (${timing}): A undo failed, B persisted, Studio showed the failure; explicit ${retry ? "retry and departure" : "second departure"} succeeded`);
  }
}
