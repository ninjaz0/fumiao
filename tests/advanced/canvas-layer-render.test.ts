import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { OriginalApiTokens } from "@fumiao/original-api/tokens.js";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { canvasesFixture } from "../helpers/canvases.js";

test("layer render returns composited pixels and reads only the selected workspace", async (t) => {
  const fixture = await canvasesFixture();
  const app = await createOriginalApp(fixture.p);
  t.after(async () => {
    await app.close();
    await fixture.cleanup();
  });
  await app.listen(0, "127.0.0.1");
  const url = `${await app.getUrl()}/api/assets/layers/render`;
  const workspace = String(fixture.workspace.public_id);
  const other = await fixture.identity.createWorkspace(fixture.admin, {
    name: "Layer render second workspace",
    members: [],
  });
  assert.ok(other);
  const tokenStore = new OriginalApiTokens(fixture.p);
  const read = await tokenStore.create(
    fixture.admin,
    { name: "Layer read", scopes: ["asset:read"] },
    workspace,
  );
  const write = await tokenStore.create(
    fixture.admin,
    { name: "Layer write", scopes: ["asset:write"] },
    workspace,
  );
  const cookie = await fixture.identity.login(
    { name: "admin", password: "canvas-storage-fixture" },
    "layer-render-fixture",
  );
  const token = { Authorization: `Bearer ${read.token}` };
  const session = {
    Cookie: `fm_session=${cookie}`,
    "X-Workspace-Id": workspace,
  };

  async function uploadRow(colors: number[]) {
    const data = await sharp(Buffer.from([...colors, ...colors]), {
      raw: { width: 4, height: 2, channels: 3 },
    })
      .png()
      .toBuffer();
    const uploaded = await fixture.p.upload(
      fixture.admin,
      fixture.workspace.id,
      data,
      "image/png",
    );
    const {
      rows: [asset],
    } = await fixture.db.query("SELECT public_id FROM assets WHERE id=$1", [
      uploaded.id,
    ]);
    return String(asset.public_id);
  }

  const red = await uploadRow([255, 0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0]);
  const bands = await uploadRow([255, 255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0]);
  const composition = {
    width: 8,
    height: 4,
    layers: [
      { asset: red },
      { asset: bands, x: 0.25, scale: 0.5, opacity: 0.5, flipX: true },
      { asset: "0".repeat(32), hidden: true },
    ],
  };
  const send = (
    headers?: Record<string, string>,
    body: unknown = composition,
  ) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });

  const rendered = await send(token);
  assert.equal(
    rendered.status,
    200,
    rendered.ok ? undefined : await rendered.text(),
  );
  assert.equal(rendered.headers.get("content-type"), "image/png");
  assert.match(rendered.headers.get("cache-control") ?? "", /no-store/);
  const renderedBytes = Buffer.from(await rendered.arrayBuffer());
  const { data, info } = await sharp(renderedBytes)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(info.width, 8);
  assert.equal(info.height, 4);
  const pixel = (x: number, y: number) => [
    ...data.subarray((y * 8 + x) * 4, (y * 8 + x) * 4 + 4),
  ];
  assert.deepEqual(pixel(3, 1), [255, 0, 0, 255]);
  assert.deepEqual(pixel(5, 1), [127, 0, 128, 255]);
  assert.deepEqual(pixel(6, 1), [127, 128, 0, 255]);

  const cropped = await send(token, {
    width: 2,
    height: 1,
    layers: [{ asset: bands, crop: 0.25 }],
  });
  assert.equal(
    cropped.status,
    200,
    cropped.ok ? undefined : await cropped.text(),
  );
  const center = await sharp(Buffer.from(await cropped.arrayBuffer()))
    .ensureAlpha()
    .raw()
    .toBuffer();
  assert.deepEqual([...center], [0, 255, 0, 255, 0, 0, 255, 255]);

  const viaSession = await send(session);
  assert.equal(
    viaSession.status,
    200,
    viaSession.ok ? undefined : await viaSession.text(),
  );
  assert.deepEqual(Buffer.from(await viaSession.arrayBuffer()), renderedBytes);
  assert.equal((await send()).status, 401);
  assert.equal(
    (await send({ Authorization: `Bearer ${write.token}` })).status,
    403,
  );
  assert.equal(
    (await send({ ...session, "X-Workspace-Id": String(other.id) })).status,
    404,
  );
  assert.equal(
    (await send(token, { ...composition, width: 16384, height: 16384 })).status,
    413,
  );
  assert.equal(
    (
      await send(token, {
        ...composition,
        layers: [{ asset: red, rotation: 181 }],
      })
    ).status,
    400,
  );
});
