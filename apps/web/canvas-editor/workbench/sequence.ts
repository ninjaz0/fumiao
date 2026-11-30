import { truncateCanvasLabel, type TrackItem } from "@fumiao/web-compat/canvas-workbench";
export function sequenceLayout(items: TrackItem[]) {
  const ends = new Map<string, number>();
  const clips = items
    .filter((i) => !i.hidden)
    .map((item) => {
      const track = item.track ?? 0;
      const lane = (item.kind === "audio" ? "audio" : "video") + track;
      const at = item.at ?? ends.get(lane) ?? 0;
      const end = at + item.duration;
      ends.set(lane, Math.max(end, ends.get(lane) ?? 0));
      return {item, at, end, track};
    });
  return {clips, duration: Math.max(0, ...ends.values())};
}
export function activeClips(items: TrackItem[], time: number) {
  return sequenceLayout(items).clips.filter(
    (c) => time >= c.at && time < c.end,
  ).sort((a,b) => a.track - b.track);
}
export function paintFrame(
  ctx: CanvasRenderingContext2D,
  media: CanvasImageSource,
  item: TrackItem,
) {
  const source = media as HTMLImageElement & HTMLVideoElement;
  const w = source.videoWidth || source.naturalWidth,
    h = source.videoHeight || source.naturalHeight;
  if (!w || !h) return;
  const frame = ctx.canvas,
    crop = item.crop ?? 0;
  const sw = w * (1 - 2 * crop),
    sh = h * (1 - 2 * crop);
  const factor = Math.min(frame.width / sw, frame.height / sh) * item.scale;
  ctx.save();
  ctx.globalAlpha = item.opacity;
  ctx.translate((0.5 + item.x) * frame.width, (0.5 + item.y) * frame.height);
  ctx.rotate(((item.rotation ?? 0) * Math.PI) / 180);
  ctx.scale(item.flipX ? -1 : 1, item.flipY ? -1 : 1);
  ctx.drawImage(
    media,
    w * crop,
    h * crop,
    sw,
    sh,
    (-sw * factor) / 2,
    (-sh * factor) / 2,
    sw * factor,
    sh * factor,
  );
  ctx.restore();
}
export function assetClip(asset: {
  id: string;
  kind: TrackItem["kind"];
  title: string;
  seconds?: number;
}): TrackItem {
  return {
    id: crypto.randomUUID(),
    media: asset.id,
    kind: asset.kind,
    name: truncateCanvasLabel(asset.title),
    x: 0,
    y: 0,
    opacity: 1,
    scale: 1,
    volume: 1,
    hidden: false,
    start: 0,
    duration: Math.max(
      0.1,
      Math.min(3600, asset.seconds || (asset.kind === "image" ? 3 : 5)),
    ),
  };
}

export function splitClip(
  items: TrackItem[],
  id: string,
  playhead: number,
): TrackItem[] {
  const clip = sequenceLayout(items).clips.find((c) => c.item.id === id);
  if (!clip || items.length >= 64) return items;
  const first = Math.round((playhead - clip.at) * 1000) / 1000;
  const second = clip.item.duration - first;
  if (first < 0.1 || second < 0.1) return items;
  const nextStart = clip.item.start + first * (clip.item.speed ?? 1);
  if (nextStart > 3600) return items;
  return items.flatMap((item) =>
    item.id === id
      ? [
          { ...item, duration: first },
          {
            ...item,
            id: crypto.randomUUID(),
            start: nextStart,
            ...(item.at === undefined ? {} : {at: playhead}),
            duration: second,
          },
        ]
      : [item],
  );
}
