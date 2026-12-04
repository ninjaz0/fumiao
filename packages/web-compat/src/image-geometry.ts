export function closestGeometry(
  values: readonly unknown[] | undefined,
  units: "ratio" | "pixels",
  width: number,
  height: number,
) {
  const dimensions =
    units === "ratio"
      ? /^\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)\s*$/
      : /^\s*(\d+)\s*[x×]\s*(\d+)\s*$/i;
  let best: { value: string; width: number; height: number } | undefined;
  let bestAspect = Infinity;
  let bestScale = Infinity;
  for (const value of values ?? []) {
    if (typeof value !== "string") continue;
    const pair = dimensions.exec(value);
    if (!pair) continue;
    const w = Number(pair[1]);
    const h = Number(pair[2]);
    if (!(w > 0 && Number.isFinite(w) && h > 0 && Number.isFinite(h))) continue;
    const aspect = Math.abs(Math.log(w / h / (width / height)));
    const scale =
      units === "pixels" ? Math.abs(Math.log((w * h) / (width * height))) : 0;
    if (aspect < bestAspect || (aspect === bestAspect && scale < bestScale)) {
      best = { value, width: w, height: h };
      bestAspect = aspect;
      bestScale = scale;
    }
  }
  return best;
}
