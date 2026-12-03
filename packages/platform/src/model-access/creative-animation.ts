import sharp from "sharp";

export const animationFrames = 16;

export function supportsOpenAIAnimation(model: string) {
  return /^gpt-image-2\.[56]-(?:sunburst|flare)(?:-\d{4}-\d{2}-\d{2})?$/.test(
    model,
  );
}

export function animationSettings(
  film: { ratio: string; seconds: number; start: number; end: number },
  reshoot: boolean,
) {
  const [w, h] = film.ratio.split(":").map(Number);
  const k = 640 / Math.max(w, h);
  const side = (v: number) => Math.max(16, Math.round((v * k) / 16) * 16);
  const seconds = reshoot ? film.end - film.start : film.seconds;
  return {
    frames: animationFrames,
    durationMs: Math.max(
      20,
      Math.min(2000, Math.round((seconds * 100) / animationFrames) * 10),
    ),
    size: `${side(w)}x${side(h)}`,
  };
}

/** Decode all frames once, including GIF disposal, before publishing a regular private PNG. */
export async function animationSheet(bytes: Buffer): Promise<Buffer | null> {
  if (
    bytes.toString("ascii", 0, 6) !== "GIF89a" &&
    bytes.toString("ascii", 0, 6) !== "GIF87a"
  )
    return null;
  const limit = 16 * 1024 * 1024;
  try {
    const decoder = sharp(bytes, {
      animated: true,
      limitInputPixels: limit,
      failOn: "error",
    });
    const { width, pageHeight, pages } = await decoder.metadata();
    if (
      !width ||
      !pageHeight ||
      !pages ||
      pages < 2 ||
      pages > animationFrames ||
      width * pageHeight * animationFrames > limit
    )
      return null;
    const rgba = await decoder
      .toColourspace("srgb")
      .ensureAlpha()
      .raw()
      .toBuffer();
    const stride = width * 4,
      rowBytes = stride * 4;
    if (rgba.length !== stride * pageHeight * pages) return null;
    const pixels = Buffer.allocUnsafe(stride * pageHeight * animationFrames);
    for (let n = 0; n < animationFrames; n++) {
      const source =
        Math.round((n * (pages - 1)) / (animationFrames - 1)) * pageHeight;
      const dest = Math.floor(n / 4) * pageHeight * rowBytes + (n % 4) * stride;
      for (let y = 0; y < pageHeight; y++) {
        const start = (source + y) * stride;
        rgba.copy(pixels, dest + y * rowBytes, start, start + stride);
      }
    }
    return await sharp(pixels, {
      raw: { width: width * 4, height: pageHeight * 4, channels: 4 },
    })
      .png()
      .toBuffer();
  } catch {
    return null;
  }
}
