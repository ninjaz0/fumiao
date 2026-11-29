export function recordingFormat() {
  if (typeof MediaRecorder === "undefined") return "";
  return (
    [
      "video/mp4;codecs=avc1.42E01E",
      "video/mp4",
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm",
    ].find((t) => MediaRecorder.isTypeSupported(t)) ?? ""
  );
}
export async function recordCanvas(
  canvas: HTMLCanvasElement,
  seconds: number,
  draw: (time: number) => void,
  signal: AbortSignal,
  audio?: MediaStreamTrack,
  fps = 30,
) {
  const mimeType = recordingFormat();
  if (!mimeType || !canvas.captureStream)
    throw new Error("当前浏览器无法录制视频");
  signal.throwIfAborted();
  const stream = canvas.captureStream(fps);
  if (audio) stream.addTrack(audio);
  const chunks: Blob[] = [];
  let frame = 0;
  try {
    return await new Promise<Blob>((resolve, reject) => {
      const recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: 4_000_000,
      });
      const stop = () => {
        if (recorder.state !== "inactive") recorder.stop();
      };
      const abort = () => {
        stop();
        reject(new DOMException("已取消录制", "AbortError"));
      };
      const cleanup = () => {
        signal.removeEventListener("abort", abort);
        cancelAnimationFrame(frame);
      };
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder.onerror = () => {
        cleanup();
        reject(new Error("录制失败"));
      };
      recorder.onstop = () => {
        cleanup();
        resolve(new Blob(chunks, { type: mimeType.split(";")[0] }));
      };
      signal.addEventListener("abort", abort, { once: true });
      const start = performance.now();
      const tick = () => {
        const t = Math.min(seconds, (performance.now() - start) / 1000);
        try {
          draw(t);
        } catch (e) {
          stop();
          reject(e);
          return;
        }
        if (t >= seconds) stop();
        else frame = requestAnimationFrame(tick);
      };
      recorder.start();
      tick();
    });
  } finally {
    cancelAnimationFrame(frame);
    stream.getVideoTracks().forEach((track) => track.stop());
  }
}
