import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { OriginalApiTokens } from "@fumiao/original-api/tokens.js";
import type { Workbench } from "@fumiao/web-compat/canvas-workbench.js";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { canvasesFixture } from "../helpers/canvases.js";

test("fusion export renders the board, annotations and private individual layers", async (t) => {
  const fixture = await canvasesFixture();
  t.after(() => fixture.cleanup());
  const app = await createOriginalApp(fixture.p);
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const url = `${await app.getUrl()}/api/assets/fusion/render`;
  const tokens = new OriginalApiTokens(fixture.p);
  const workspace = String(fixture.workspace.public_id);
  const read = await tokens.create(
    fixture.admin,
    { name: "Fusion read", scopes: ["asset:read"] },
    workspace,
  );
  const write = await tokens.create(
    fixture.admin,
    { name: "Fusion write", scopes: ["asset:write"] },
    workspace,
  );
  const other = await fixture.identity.createWorkspace(fixture.admin, {
    name: "Other fusion workspace",
    members: [],
  });
  assert.ok(other);
  async function image(workspaceId: string) {
    const bytes = await sharp({
      create: { width: 40, height: 40, channels: 3, background: "red" },
    })
      .png()
      .toBuffer();
    const asset = await fixture.p.upload(
      fixture.admin,
      workspaceId,
      bytes,
      "image/png",
    );
    const {
      rows: [publicAsset],
    } = await fixture.db.query("SELECT public_id FROM assets WHERE id=$1", [
      asset.id,
    ]);
    return String(publicAsset.public_id);
  }
  const asset = await image(fixture.workspace.id);
  const {
    rows: [otherRow],
  } = await fixture.db.query("SELECT id FROM workspaces WHERE public_id=$1", [
    other.id,
  ]);
  const inaccessible = await image(String(otherRow.id));
  const workbench: Workbench = {
    kind: "layers",
    ratio: "16:9",
    fusion: {
      width: 160,
      height: 100,
      marks: [
        {
          id: "pen",
          kind: "pen",
          color: "#00ff00",
          width: 0.05,
          points: [
            [0.04, 0.8],
            [0.16, 0.8],
          ],
        },
        {
          id: "arrow",
          kind: "arrow",
          color: "#0000ff",
          width: 0.04,
          points: [
            [0.04, 0.5],
            [0.16, 0.5],
          ],
        },
        {
          id: "text",
          kind: "text",
          color: "#ffffff",
          width: 0.035,
          points: [[0.84, 0.12]],
          text: "X",
        },
      ],
    },
    items: [
      {
        id: "red-image",
        name: "Red image",
        kind: "image",
        media: asset,
        start: 0,
        duration: 1,
        volume: 0,
        opacity: 1,
        scale: 1,
        x: 0,
        y: 0,
        hidden: false,
      },
    ],
  };
  const auth = { Authorization: `Bearer ${read.token}` };
  function send(body: unknown, headers?: Record<string, string>) {
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  }
  const response = await send({ workbench }, auth);
  assert.equal(
    response.status,
    200,
    response.ok ? undefined : await response.text(),
  );
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const board = await sharp(Buffer.from(await response.arrayBuffer()))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(board.info.width, 160);
  assert.equal(board.info.height, 100);
  const pixel = (x: number, y: number) => [
    ...board.data.subarray((y * 160 + x) * 4, (y * 160 + x) * 4 + 4),
  ];
  assert.deepEqual(pixel(80, 50), [255, 0, 0, 255]);
  assert.deepEqual(pixel(15, 80), [0, 255, 0, 255]);
  assert.deepEqual(pixel(15, 50), [0, 0, 255, 255]);
  assert.deepEqual(pixel(3, 3), [0, 0, 0, 0]);
  assert.ok(
    Array.from({ length: 18 }, (_, y) => y + 10).some((y) =>
      Array.from({ length: 20 }, (_, x) => x + 134).some((x) => {
        const [r, g, b, a] = pixel(x, y);
        return r > 240 && g > 240 && b > 240 && a > 150;
      }),
    ),
  );

  const layerResponse = await send({ workbench, layer: "red-image" }, auth);
  assert.equal(
    layerResponse.status,
    200,
    layerResponse.ok ? undefined : await layerResponse.text(),
  );
  const layer = await sharp(Buffer.from(await layerResponse.arrayBuffer()))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(layer.info.width, 100);
  assert.equal(layer.info.height, 100);
  assert.deepEqual([...layer.data.subarray(0, 4)], [255, 0, 0, 255]);

  assert.equal((await send({ workbench })).status, 401);
  assert.equal(
    (await send({ workbench }, { Authorization: `Bearer ${write.token}` }))
      .status,
    403,
  );
  assert.equal((await send({ workbench, layer: "missing" }, auth)).status, 404);
  assert.equal(
    (
      await send(
        { workbench: { ...workbench, fusion: { width: 8192, height: 8192 } } },
        auth,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await send(
        {
          workbench: {
            ...workbench,
            items: [{ ...workbench.items![0], media: inaccessible }],
          },
        },
        auth,
      )
    ).status,
    403,
  );
});
