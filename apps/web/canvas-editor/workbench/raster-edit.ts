export type Point = { x: number; y: number };
export type CropRect = Point & { width: number; height: number };
export type RasterEdit =
  | { kind: "rotate"; clockwise: boolean }
  | { kind: "crop"; rect: CropRect }
  | { kind: "stroke"; color: string; weight: number; path: Point[] };

function surface(w: number, h: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  return canvas;
}

export function cropRect(a: Point, b: Point): CropRect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

export function paintStroke(
  target: HTMLCanvasElement,
  stroke: Extract<RasterEdit, { kind: "stroke" }>,
) {
  const ctx = target.getContext("2d")!;
  const first = stroke.path[0];
  if (!first) return;
  ctx.lineWidth = Math.max(
    1,
    Math.min(target.width, target.height) * stroke.weight,
  );
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.strokeStyle = ctx.fillStyle = stroke.color;
  ctx.beginPath();
  if (stroke.path.length === 1) {
    ctx.arc(
      first.x * target.width,
      first.y * target.height,
      ctx.lineWidth / 2,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    return;
  }
  ctx.moveTo(first.x * target.width, first.y * target.height);
  for (const point of stroke.path.slice(1))
    ctx.lineTo(point.x * target.width, point.y * target.height);
  ctx.stroke();
}

export function renderEdits(
  image: HTMLImageElement,
  edits: RasterEdit[],
  limit = Infinity,
) {
  const scale = Math.min(
    1,
    limit / Math.max(image.naturalWidth, image.naturalHeight),
  );
  let current = surface(
    image.naturalWidth * scale,
    image.naturalHeight * scale,
  );
  current
    .getContext("2d")!
    .drawImage(image, 0, 0, current.width, current.height);
  for (const edit of edits) {
    if (edit.kind === "stroke") {
      paintStroke(current, edit);
      continue;
    }
    const { width, height } = current;
    if (edit.kind === "rotate") {
      const next = surface(height, width);
      const ctx = next.getContext("2d")!;
      ctx.translate(edit.clockwise ? height : 0, edit.clockwise ? 0 : width);
      ctx.rotate(edit.clockwise ? Math.PI / 2 : -Math.PI / 2);
      ctx.drawImage(current, 0, 0);
      current = next;
    } else {
      const r = edit.rect;
      const next = surface(r.width * width, r.height * height);
      next
        .getContext("2d")!
        .drawImage(
          current,
          r.x * width,
          r.y * height,
          r.width * width,
          r.height * height,
          0,
          0,
          next.width,
          next.height,
        );
      current = next;
    }
  }
  return current;
}

export async function loadRaster(media: string) {
  const image = new Image();
  image.src = "/media/" + encodeURIComponent(media);
  await image.decode();
  return image;
}

export function png(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("图片导出失败"))),
      "image/png",
    ),
  );
}

export async function copyRaster(media: string) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined")
    throw new Error("当前浏览器无法复制图片");
  const blob = loadRaster(media).then((image) => png(renderEdits(image, [])));
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}
