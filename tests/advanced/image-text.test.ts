import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import {
  recognizeStudioImageText,
  studioOcrMaxBytes,
} from "@fumiao/original-api/image-text.js";
import { OriginalApiTokens } from "@fumiao/original-api/tokens.js";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { canvasesFixture } from "../helpers/canvases.js";

function textImage() {
  const source =
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="500" height="180">
    <rect width="500" height="180" fill="white"/>
    <text x="36" y="112" font-family="sans-serif" font-size="72">STUDIO 204</text>
  </svg>`);
  return sharp(source).png().toBuffer();
}

test("local OCR returns editable text and normalized bounds", async () => {
  const image = await textImage();
  const aborted = new AbortController();
  const first = recognizeStudioImageText(image, aborted.signal);
  const second = recognizeStudioImageText(image, new AbortController().signal);
  await assert.rejects(
    recognizeStudioImageText(image, new AbortController().signal),
    { status: 503 },
  );
  aborted.abort(new Error("test canceled"));
  await assert.rejects(first, /test canceled/);
  const [line] = await second;
  assert.equal(line?.text, "STUDIO 204");
  assert.ok(line.x >= 0 && line.y >= 0 && line.width > 0 && line.height > 0);
  assert.ok(line.x + line.width <= 1 && line.y + line.height <= 1);
});

test("local OCR rejects empty, oversized, and invalid images", async () => {
  const { signal } = new AbortController();
  await assert.rejects(recognizeStudioImageText(Buffer.alloc(0), signal), {
    status: 422,
  });
  await assert.rejects(
    recognizeStudioImageText(Buffer.alloc(studioOcrMaxBytes + 1), signal),
    { status: 413 },
  );
  await assert.rejects(
    recognizeStudioImageText(Buffer.from("not an image"), signal),
    { status: 422 },
  );
});

test("Studio OCR reads only private images in the selected workspace and requires asset:read", async (t) => {
  const f = await canvasesFixture();
  t.after(() => f.cleanup());
  const app = await createOriginalApp(f.p);
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");

  const image = await textImage();
  const uploaded = await f.p.upload(
    f.admin,
    f.workspace.id,
    image,
    "image/png",
  );
  const {
    rows: [asset],
  } = await f.db.query("SELECT public_id FROM assets WHERE id=$1", [
    uploaded.id,
  ]);
  const endpoint = `${await app.getUrl()}/api/assets/${asset.public_id}/text-recognition`;
  const workspace = String(f.workspace.public_id);
  const team = String(f.team.public_id);
  const tokens = new OriginalApiTokens(f.p);
  const reader = await tokens.create(
    f.admin,
    { name: "OCR reader", scopes: ["asset:read"] },
    workspace,
  );
  const writer = await tokens.create(
    f.admin,
    { name: "OCR writer", scopes: ["asset:write"] },
    workspace,
  );
  const other = await tokens.create(
    f.admin,
    { name: "OCR other workspace", scopes: ["asset:read"] },
    team,
  );
  const send = (headers?: Record<string, string>) =>
    fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: "{}",
    });
  const result = await send({ Authorization: `Bearer ${reader.token}` });
  assert.equal(result.status, 200, await result.clone().text());
  const { lines } = await result.json();
  assert.equal(lines[0].text, "STUDIO 204");
  assert.equal((await send()).status, 401);
  assert.equal(
    (await send({ Authorization: `Bearer ${writer.token}` })).status,
    403,
  );
  assert.equal(
    (await send({ Authorization: `Bearer ${other.token}` })).status,
    403,
  );
  const session = await f.identity.login(
    { name: "admin", password: "canvas-storage-fixture" },
    "ocr-test",
  );
  assert.equal(
    (await send({ Cookie: `fm_session=${session}`, "X-Workspace-Id": team }))
      .status,
    404,
  );
});
