import assert from "node:assert/strict";
import test from "node:test";
import { OriginalApiTokens } from "@fumiao/original-api/tokens.js";
import { emptyStage, type Stage } from "@fumiao/web-compat/canvas-workbench.js";
import sharp from "sharp";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { canvasesFixture } from "../helpers/canvases.js";

test("director photo renders a saved camera and private panorama through the asset API", async (t) => {
  const fixture = await canvasesFixture();
  const app = await createOriginalApp(fixture.p);
  t.after(async () => {
    await app.close();
    await fixture.cleanup();
  });
  await app.listen(0, "127.0.0.1");
  const route = (await app.getUrl()) + "/api/assets/director/photo";
  const tokens = new OriginalApiTokens(fixture.p);
  const token = await tokens.create(
    fixture.admin,
    { name: "Director photos", scopes: ["asset:read"] },
    String(fixture.workspace.public_id),
  );
  const foreignToken = await tokens.create(
    fixture.member,
    { name: "Foreign workspace", scopes: ["asset:read"] },
    String(fixture.memberSpace.public_id),
  );
  const privatePanorama = await sharp({
    create: { width: 128, height: 64, channels: 3, background: "#24cf43" },
  })
    .png()
    .toBuffer();
  const uploaded = await fixture.p.upload(
    fixture.admin,
    fixture.workspace.id,
    privatePanorama,
    "image/png",
  );
  const {
    rows: [asset],
  } = await fixture.db.query("SELECT public_id FROM assets WHERE id=$1", [
    uploaded.id,
  ]);
  const scene: Stage = {
    ...emptyStage(),
    eye: [0, 2.1, 16],
    target: [0, 2.1, 40],
    showFloor: false,
    grid: false,
    panorama: String(asset.public_id),
    objects: [
      {
        id: "sphere",
        kind: "sphere",
        name: "Red sphere",
        color: "#ff1c13",
        pose: "standing",
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [2, 2, 2],
      },
    ],
  };
  const send = (body: unknown, secret?: string) =>
    fetch(route, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
      },
      body: JSON.stringify(body),
    });
  assert.equal((await send({ scene })).status, 401);
  assert.equal((await send({ scene }, foreignToken.token)).status, 403);
  assert.equal(
    (
      await send(
        { scene: { ...scene, panorama: "https://invalid.example/path" } },
        token.token,
      )
    ).status,
    400,
  );
  assert.equal(
    (await send({ scene, camera: "missing" }, token.token)).status,
    404,
  );
  const response = await send(
    { scene, camera: "camera_1", ratio: "9:16" },
    token.token,
  );
  assert.equal(
    response.status,
    200,
    response.ok ? undefined : await response.text(),
  );
  assert.match(response.headers.get("content-type") ?? "", /^image\/png/);
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  const { data, info } = await sharp(Buffer.from(await response.arrayBuffer()))
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(info.width, 720);
  assert.equal(info.height, 1280);
  const [r, g, b] = data.subarray(0, 3);
  assert.ok(
    g > r + 70 && g > b + 70,
    `panorama pixel should be green, received ${r},${g},${b}`,
  );
  let redPixels = 0;
  for (let i = 0; i < data.length; i += 3) {
    if (data[i] > data[i + 1] + 35 && data[i] > data[i + 2] + 35) redPixels++;
  }
  assert.ok(
    redPixels > 200,
    "the PNG should contain the red scene object",
  );
});
