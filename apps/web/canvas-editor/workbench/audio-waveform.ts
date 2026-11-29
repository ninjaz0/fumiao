import { workspaceURL } from "../api";

function envelope(frames: number, channels: number, columns: number, sample: (frame: number, channel: number) => number) {
  const peaks = new Float32Array(columns * 2);
  if (frames === 0) return peaks;
  for (let x = 0; x < columns; x++) {
    const first = Math.floor(x * frames / columns);
    const end = Math.max(first + 1, Math.floor((x + 1) * frames / columns));
    let low = 0, high = 0;
    for (let f = first; f < end; f++) {
      for (let c = 0; c < channels; c++) {
        const value = sample(f, c);
        if (value < low) low = value;
        if (value > high) high = value;
      }
    }
    peaks[2 * x] = low;
    peaks[2 * x + 1] = high;
  }
  return peaks;
}

export function decodedEnvelope(channels: Float32Array[], columns: number) {
  return envelope(channels[0]?.length ?? 0, channels.length, columns, (f, c) => channels[c][f]);
}

export function pcm16Envelope(bytes: ArrayBuffer, columns: number) {
  // Canvas uploads and clip exports are 16-bit PCM WAV. Extract their peaks without a second full-size decoded buffer.
  const view = new DataView(bytes);
  const tag = (i: number) => String.fromCharCode(view.getUint8(i), view.getUint8(i + 1), view.getUint8(i + 2), view.getUint8(i + 3));
  if (bytes.byteLength < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return;
  let channels = 0, stride = 0, offset = 0, size = 0;
  for (let i = 12; i + 8 <= bytes.byteLength;) {
    const name = tag(i), length = view.getUint32(i + 4, true), body = i + 8;
    if (length > bytes.byteLength - body) return;
    if (name === "fmt ") {
      if (length < 16 || view.getUint16(body, true) !== 1 || view.getUint16(body + 14, true) !== 16) return;
      channels = view.getUint16(body + 2, true);
      stride = view.getUint16(body + 12, true);
      if (!channels || stride !== channels * 2) return;
    } else if (name === "data" && !offset) {
      offset = body; size = length;
    }
    if (offset && stride) break;
    i = body + length + length % 2;
  }
  if (!offset || !stride || size < stride || size % stride) return;
  return envelope(size / stride, channels, columns, (f, c) => view.getInt16(offset + f * stride + c * 2, true) / 32768);
}

/** Each display column has a signed [minimum, maximum] pair across all channels of the private asset. */
export async function readAudioPeaks(media: string, signal: AbortSignal, columns = 230): Promise<Float32Array> {
  if (!Number.isInteger(columns) || columns < 1 || columns > 4096) throw new Error("音频波形尺寸无效");
  signal.throwIfAborted();
  const response = await fetch(workspaceURL("/media/" + encodeURIComponent(media)), { signal, credentials: "same-origin" });
  if (!response.ok) throw new Error("无法读取原音频");
  if (Number(response.headers.get("content-length")) > 64 * 1024 * 1024) throw new Error("音频超过画布的 64 MB 限制");
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > 64 * 1024 * 1024) throw new Error("音频超过画布的 64 MB 限制");
  signal.throwIfAborted();
  const pcm = pcm16Envelope(bytes, columns);
  if (pcm) return pcm;
  // Provider results may also be compressed audio. Offline decoding needs no autoplay permission or speakers.
  const context = new OfflineAudioContext(1, 1, 32000);
  const audio = await context.decodeAudioData(bytes);
  signal.throwIfAborted();
  return decodedEnvelope(Array.from({ length: audio.numberOfChannels }, (_, c) => audio.getChannelData(c)), columns);
}

export function paintAudioPeaks(canvas: HTMLCanvasElement, peaks: Float32Array, color: string, progress = 0) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !peaks.length) return;
  const { width, height } = canvas, center = height / 2, step = width / (peaks.length / 2);
  const scale = (center * .92) / peaks.reduce((peak, value) => Math.max(peak, Math.abs(value)), .02);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = color;
  for (let i = 0; i < peaks.length; i += 2) {
    const top = center - peaks[i + 1] * scale;
    const amplitude = Math.max(1, (peaks[i + 1] - peaks[i]) * scale);
    ctx.fillRect(i / 2 * step, top, Math.max(1, step * .73), amplitude);
  }
  if (progress > 0) {
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = "#387df0";
    ctx.fillRect(0, 0, width * Math.min(progress, 1), height);
    ctx.globalCompositeOperation = "source-over";
  }
}
