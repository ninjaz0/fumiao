import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { OriginalApiTokens } from "@fumiao/original-api/tokens.js";
import {
  decodePresetCharts,
  defaultGrade,
  gradePixels,
  referenceLook,
  sampleColors,
} from "@fumiao/plugin-sdk/canvas-color-grade.js";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { canvasesFixture } from "../helpers/canvases.js";

test("image edits return the oriented crop and enforce private workspace access", async (t) => {
  const fixture = await canvasesFixture();
  const app = await createOriginalApp(fixture.p);
  t.after(async () => {
    await app.close();
    await fixture.cleanup();
  });
  await app.listen(0, "127.0.0.1");

  const grayscale = [10, 20, 30, 40, 50, 60];
  const source = await sharp(
    Buffer.from(grayscale.flatMap((value) => [value, value, value])),
    {
      raw: { width: 2, height: 3, channels: 3 },
    },
  )
    .png()
    .withMetadata({ orientation: 6 })
    .toBuffer();
  const uploaded = await fixture.p.upload(
    fixture.admin,
    fixture.workspace.id,
    source,
    "image/png",
  );
  const {
    rows: [asset],
  } = await fixture.db.query("SELECT public_id FROM assets WHERE id=$1", [
    uploaded.id,
  ]);
  const url = `${await app.getUrl()}/api/assets/${asset.public_id}/image-edit`;
  const workspace = String(fixture.workspace.public_id);
  const otherWorkspace = await fixture.identity.createWorkspace(fixture.admin, {
    name: "Image edit second workspace",
    members: [],
  });
  assert.ok(otherWorkspace);
  const cookie = await fixture.identity.login(
    { name: "admin", password: "canvas-storage-fixture" },
    "image-edit-fixture",
  );
  const session = {
    Cookie: `fm_session=${cookie}`,
    "X-Workspace-Id": workspace,
  };
  const tokens = new OriginalApiTokens(fixture.p);
  const reader = await tokens.create(
    fixture.admin,
    { name: "Image read", scopes: ["asset:read"] },
    workspace,
  );
  const writer = await tokens.create(
    fixture.admin,
    { name: "Image write", scopes: ["asset:write"] },
    workspace,
  );
  const tokenHeaders = { Authorization: `Bearer ${reader.token}` };
  const edit = {
    rotation: 90,
    flipHorizontal: true,
    crop: { x: 1, y: 1, width: 1, height: 2 },
  };
  const send = (headers?: Record<string, string>, body: unknown = edit) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });

  const response = await send(session);
  assert.equal(
    response.status,
    200,
    response.ok ? undefined : await response.text(),
  );
  assert.equal(response.headers.get("content-type"), "image/png");
  const result = Buffer.from(await response.arrayBuffer());
  const { data, info } = await sharp(result)
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(info.width, 1);
  assert.equal(info.height, 2);
  assert.deepEqual([...data], [40, 40, 40, 20, 20, 20]);

  const tokenResponse = await send(tokenHeaders);
  assert.equal(
    tokenResponse.status,
    200,
    tokenResponse.ok ? undefined : await tokenResponse.text(),
  );
  assert.deepEqual(Buffer.from(await tokenResponse.arrayBuffer()), result);

  const graded = await send(session, {
    grade: {
      manual: { brightness: 20 },
      lut: { cube: "LUT_1D_SIZE 2\n1 1 1\n0 0 0", strength: 100 },
    },
  });
  assert.equal(graded.status, 200, graded.ok ? undefined : await graded.text());
  const gradedResult = await sharp(Buffer.from(await graded.arrayBuffer()))
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(gradedResult.info.width, 3);
  assert.equal(gradedResult.info.height, 2);
  assert.deepEqual(
    [...gradedResult.data.subarray(0, 8)],
    [164, 164, 164, 255, 180, 180, 180, 255],
  );

  const sourcePixels = new Uint8ClampedArray(
    await sharp(source).autoOrient().ensureAlpha().raw().toBuffer(),
  );
  const chart = await sharp(
    fileURLToPath(
      new URL(
        "../../apps/web/public/canvas-grade/presets-v1.png",
        import.meta.url,
      ),
    ),
  )
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const [filter] = decodePresetCharts(
    new Uint8ClampedArray(chart.data),
    chart.info.width,
    chart.info.height,
  );
  const presetResponse = await send(session, {
    grade: { preset: { index: 1, strength: 100 } },
  });
  assert.equal(
    presetResponse.status,
    200,
    presetResponse.ok ? undefined : await presetResponse.text(),
  );
  assert.deepEqual(
    [
      ...(await sharp(Buffer.from(await presetResponse.arrayBuffer()))
        .raw()
        .toBuffer()),
    ],
    [
      ...gradePixels(sourcePixels, {
        ...defaultGrade,
        preset: 1,
        filter,
        presetStrength: 100,
      }),
    ],
  );

  const sized = await send(tokenHeaders, {
    resize: { width: 1200, height: 1600 },
  });
  assert.equal(sized.status, 200, sized.ok ? undefined : await sized.text());
  const sizedImage = await sharp(
    Buffer.from(await sized.arrayBuffer()),
  ).metadata();
  assert.equal(sizedImage.width, 1200);
  assert.equal(sizedImage.height, 1600);

  const laidOut = await send(tokenHeaders, {
    resize: { width: 6, height: 4, fit: "fill" },
    canvas: { width: 40, height: 30, x: 2, y: 2 },
    strokes: [
      {
        color: "#f00000",
        weight: 0.1,
        path: [
          { x: 0.25, y: 0.5 },
          { x: 0.75, y: 0.5 },
        ],
      },
    ],
  });
  assert.equal(
    laidOut.status,
    200,
    laidOut.ok ? undefined : await laidOut.text(),
  );
  const layout = await sharp(Buffer.from(await laidOut.arrayBuffer()))
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(layout.info.width, 40);
  assert.equal(layout.info.height, 30);
  assert.equal(layout.info.channels, 4);
  const pixel = (x: number, y: number) => [
    ...layout.data.subarray((y * 40 + x) * 4, (y * 40 + x + 1) * 4),
  ];
  assert.deepEqual(pixel(1, 1), [0, 0, 0, 0]);
  assert.equal(pixel(2, 2)[3], 255);
  assert.deepEqual(pixel(20, 15), [240, 0, 0, 255]);
  assert.equal(pixel(8, 2)[3], 0);

  const contained = await send(session, {
    resize: { width: 30, height: 30, fit: "contain" },
  });
  assert.equal(
    contained.status,
    200,
    contained.ok ? undefined : await contained.text(),
  );
  const containedPixels = await sharp(
    Buffer.from(await contained.arrayBuffer()),
  )
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(containedPixels.info.width, 30);
  assert.equal(containedPixels.info.height, 30);
  assert.equal(containedPixels.data[3], 0);
  assert.equal(containedPixels.data[15 * 30 * 4 + 3], 255);

  assert.equal(
    (await send(session, { resize: { width: 800, height: 1200 } })).status,
    400,
  );
  assert.equal(
    (await send(session, { canvas: { width: 5, height: 3, x: 3 } })).status,
    400,
  );
  assert.equal(
    (await send(session, { canvas: { width: 8192, height: 8192 } })).status,
    400,
  );
  assert.equal(
    (
      await send(session, {
        strokes: [
          { color: "url(/outside)", weight: 0.02, path: [{ x: 0.5, y: 0.5 }] },
        ],
      })
    ).status,
    400,
  );

  const reference = await sharp({
    create: {
      width: 2,
      height: 2,
      channels: 3,
      background: { r: 185, g: 45, b: 70 },
    },
  })
    .png()
    .toBuffer();
  const referencePixels = new Uint8ClampedArray(
    await sharp(reference).ensureAlpha().raw().toBuffer(),
  );
  const addReference = async (workspaceId: string) => {
    const saved = await fixture.p.upload(
      fixture.admin,
      workspaceId,
      reference,
      "image/png",
    );
    const {
      rows: [row],
    } = await fixture.db.query("SELECT public_id FROM assets WHERE id=$1", [
      saved.id,
    ]);
    return row.public_id as string;
  };
  const referenceKey = await addReference(fixture.workspace.id);
  const match = referenceLook(
    sampleColors(sourcePixels),
    sampleColors(referencePixels),
  );
  const matched = await send(tokenHeaders, {
    grade: { reference: { asset: referenceKey, strength: 65 } },
  });
  assert.equal(
    matched.status,
    200,
    matched.ok ? undefined : await matched.text(),
  );
  assert.deepEqual(
    [
      ...(await sharp(Buffer.from(await matched.arrayBuffer()))
        .raw()
        .toBuffer()),
    ],
    [
      ...gradePixels(sourcePixels, {
        ...defaultGrade,
        match,
        matchStrength: 65,
      }),
    ],
  );
  const {
    rows: [foreignWorkspace],
  } = await fixture.db.query("SELECT id FROM workspaces WHERE public_id=$1", [
    otherWorkspace.id,
  ]);
  const foreignWork = {
    grade: { reference: { asset: await addReference(foreignWorkspace.id) } },
  };
  assert.equal((await send(session, foreignWork)).status, 404);
  assert.equal((await send(tokenHeaders, foreignWork)).status, 403);
  assert.equal(
    (
      await send(session, {
        grade: { reference: { asset: "https://example.com/reference.png" } },
      })
    ).status,
    400,
  );
  assert.equal(
    (await send(session, { grade: { preset: { index: 17 } } })).status,
    400,
  );

  assert.equal((await send()).status, 401);
  assert.equal(
    (await send({ Authorization: `Bearer ${writer.token}` })).status,
    403,
  );
  assert.equal(
    (await send({ ...session, "X-Workspace-Id": String(otherWorkspace.id) }))
      .status,
    404,
  );
  assert.equal(
    (
      await send({
        ...tokenHeaders,
        "X-Workspace-Id": String(otherWorkspace.id),
      })
    ).status,
    403,
  );
  assert.equal((await send(session, { ...edit, rotation: 45 })).status, 400);
  assert.equal(
    (await send(session, { grade: { manual: { brightness: 101 } } })).status,
    400,
  );
  assert.equal(
    (await send(session, { grade: { lut: { cube: "LUT_3D_SIZE 2\n0 0 0" } } }))
      .status,
    400,
  );
  assert.equal(
    (await send(session, { ...edit, crop: { ...edit.crop, width: 2 } })).status,
    400,
  );
  assert.deepEqual(await fixture.p.storage.read(uploaded.id), source);
});
