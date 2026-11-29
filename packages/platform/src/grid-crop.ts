import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { capacity } from "./capacity.js";
import { ensureDerivativeQueued } from "./derivatives.js";
import type { Platform } from "./platform.js";
import { requireValue } from "./security.js";

export type GridCropInput = {
  sourceAssetId: string;
  sourcePublicId: string;
  sourceObjectKey: string;
  sourceMime: string;
  workspaceId: string;
  ownerId: string;
  rows: number;
  cols: number;
  row: number;
  col: number;
};

export type GridCropResult = {
  id: string;
  public_id: string;
  mime: string;
  width: number;
  height: number;
  size: number;
  row: number;
  col: number;
  rows: number;
  cols: number;
};

async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

type GridSource = Omit<GridCropInput, "row" | "col">;

async function cropCells(
  p: Platform,
  input: GridSource,
  cells: { row: number; col: number }[],
): Promise<GridCropResult[]> {
  const { rows, cols } = input;
  requireValue(
    Number.isInteger(rows) &&
      Number.isInteger(cols) &&
      rows >= 1 &&
      cols >= 1 &&
      rows <= 5 &&
      cols <= 5 &&
      rows * cols >= 2,
    400,
    "宫格行列应为 1 至 5，且至少包含两格",
  );
  requireValue(
    cells.every(
      ({ row, col }) =>
        Number.isInteger(row) &&
        Number.isInteger(col) &&
        row >= 0 &&
        row < rows &&
        col >= 0 &&
        col < cols,
    ),
    400,
    "宫格行列索引超出范围",
  );
  requireValue(
    input.sourceMime.startsWith("image/"),
    400,
    "仅支持对图片素材执行宫格裁切",
  );

  const source = await streamToBuffer(
    await p.storage.stream(input.sourceObjectKey),
  );
  // Decode and orient the source once. Every cell uses the same displayed pixel coordinates.
  const { data, info } = await sharp(source)
    .rotate()
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  requireValue(
    info.width >= cols * 4 && info.height >= rows * 4,
    400,
    "图片分辨率过小，无法进行宫格裁切",
  );
  const cellWidth = Math.floor(info.width / cols);
  const cellHeight = Math.floor(info.height / rows);
  const mime = input.sourceMime === "image/jpeg" ? "image/jpeg" : "image/png";
  const stored: {
    asset: GridCropResult;
    objectKey: string;
    modified: number | undefined;
  }[] = [];
  const keys: string[] = [];
  try {
    let total = 0;
    for (const { row, col } of cells) {
      const left = col * cellWidth;
      const top = row * cellHeight;
      const width = col === cols - 1 ? info.width - left : cellWidth;
      const height = row === rows - 1 ? info.height - top : cellHeight;
      const cell = sharp(data, {
        raw: {
          width: info.width,
          height: info.height,
          channels: info.channels,
        },
      }).extract({ left, top, width, height });
      const bytes = await (
        mime === "image/jpeg" ? cell.jpeg({ quality: 92 }) : cell.png()
      ).toBuffer();
      total += bytes.length;
      await capacity(p.db, p.storage, total);
      const id = randomUUID();
      const publicId = randomUUID().replaceAll("-", "");
      const objectKey = "crop-" + publicId;
      keys.push(objectKey);
      await p.storage.put(objectKey, bytes, mime);
      const stat = await p.storage.stat(objectKey);
      stored.push({
        objectKey,
        modified: stat.modified,
        asset: {
          id,
          public_id: publicId,
          mime,
          width,
          height,
          size: bytes.length,
          rows,
          cols,
          row,
          col,
        },
      });
    }
    await p.db.transaction(async (sql) => {
      for (const { asset, objectKey, modified } of stored) {
        await sql.query(
          `INSERT INTO assets(id, public_id, workspace_id, owner_id, object_key, mime, size, state, metadata, original_kind, object_modified)
           VALUES($1,$2,$3,$4,$5,$6,$7,'ready',$8,'ref',$9)`,
          [
            asset.id,
            asset.public_id,
            input.workspaceId,
            input.ownerId,
            objectKey,
            mime,
            asset.size,
            JSON.stringify({
              width: asset.width,
              height: asset.height,
              grid_crop: {
                source: input.sourcePublicId,
                rows,
                cols,
                row: asset.row,
                col: asset.col,
              },
            }),
            modified,
          ],
        );
        await ensureDerivativeQueued(sql, asset.id, mime);
      }
    });
  } catch (error) {
    await Promise.allSettled(keys.map((key) => p.storage.remove(key)));
    throw error;
  }
  return stored.map(({ asset }) => asset);
}

export async function cropGridCell(
  p: Platform,
  input: GridCropInput,
): Promise<GridCropResult> {
  requireValue(
    [2, 3].includes(input.rows) && [2, 3].includes(input.cols),
    400,
    "仅支持 2x2 或 3x3 宫格裁切",
  );
  const [asset] = await cropCells(p, input, [
    { row: input.row, col: input.col },
  ]);
  return asset;
}

export function splitGrid(
  p: Platform,
  input: GridSource,
): Promise<GridCropResult[]> {
  requireValue(
    Number.isInteger(input.rows) &&
      Number.isInteger(input.cols) &&
      input.rows >= 1 &&
      input.rows <= 5 &&
      input.cols >= 1 &&
      input.cols <= 5,
    400,
    "宫格行列应为 1 至 5",
  );
  return cropCells(
    p,
    input,
    Array.from({ length: input.rows * input.cols }, (_, i) => ({
      row: Math.floor(i / input.cols),
      col: i % input.cols,
    })),
  );
}
