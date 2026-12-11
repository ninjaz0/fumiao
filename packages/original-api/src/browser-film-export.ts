export { renderToolFilm } from "@fumiao/web-compat/film-render.js";

export async function encodeStoryboard(
  canvas: HTMLCanvasElement,
  seconds: number,
  draw: (time: number) => void,
  signal: AbortSignal,
  fps: number,
) {
  const frames = Math.max(1, Math.round(seconds * fps));
  // IVF stores VP8 packets with timestamps in units of 1/fps for FFmpeg.
  const header = new Uint8Array(32);
  const fields = new DataView(header.buffer);
  const text = new TextEncoder();
  header.set(text.encode("DKIF"));
  fields.setUint16(6, header.byteLength, true);
  header.set(text.encode("VP80"), 8);
  fields.setUint16(12, canvas.width, true);
  fields.setUint16(14, canvas.height, true);
  fields.setUint32(16, fps, true);
  fields.setUint32(20, 1, true);
  fields.setUint32(24, frames, true);

  const packets: BlobPart[] = [header];
  let failure: DOMException | undefined;
  const encoder = new VideoEncoder({
    output(chunk) {
      const packet = new Uint8Array(12 + chunk.byteLength);
      const fields = new DataView(packet.buffer);
      fields.setUint32(0, chunk.byteLength, true);
      fields.setBigUint64(
        4,
        BigInt(Math.round((chunk.timestamp * fps) / 1_000_000)),
        true,
      );
      chunk.copyTo(packet.subarray(12));
      packets.push(packet);
    },
    error(error) {
      failure = error;
    },
  });
  try {
    encoder.configure({
      codec: "vp8",
      width: canvas.width,
      height: canvas.height,
      framerate: fps,
      bitrate: Math.min(4_000_000, Math.floor(460_000_000 / seconds)),
      latencyMode: "quality",
    });
    for (let index = 0; index < frames; index++) {
      signal.throwIfAborted();
      draw(index === frames - 1 ? seconds : index / fps);
      const timestamp = Math.round((index * 1_000_000) / fps);
      const frame = new VideoFrame(canvas, { timestamp });
      try {
        encoder.encode(frame, { keyFrame: index === 0 });
      } finally {
        frame.close();
      }
      if (encoder.encodeQueueSize >= 8) await encoder.flush();
    }
    await encoder.flush();
    if (packets.length !== frames + 1) throw new Error("分镜视频帧不完整");
    return new File(packets, "storyboard.ivf", { type: "video/x-ivf" });
  } catch (error) {
    throw failure ?? error;
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
}
