export function recordingFormat(audio = false) {
  if (typeof MediaRecorder === "undefined") return "";
  return (
    [
      ...(audio ? ["video/mp4;codecs=avc1.42E01E,mp4a.40.2"] : ["video/mp4;codecs=avc1.42E01E"]),
      "video/mp4",
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm",
    ].find((t) => MediaRecorder.isTypeSupported(t)) ?? ""
  );
}

const visibilityError = "录制需要保持当前标签页可见，请返回后重试";

export async function recordCanvas(
  canvas: HTMLCanvasElement,
  seconds: number,
  draw: (time: number) => void,
  signal: AbortSignal,
  audio?: MediaStreamTrack,
  fps = 30,
  startPlayback?: () => Promise<void>,
) {
  const mimeType = recordingFormat(!!audio);
  if (!mimeType || !canvas.captureStream)
    throw new Error("当前浏览器无法录制视频");
  signal.throwIfAborted();
  if (document.hidden) throw new Error(visibilityError);
  const stream = canvas.captureStream(fps);
  const chunks: Blob[] = [];
  let frame = 0;
  try {
    if (audio) stream.addTrack(audio);
    return await new Promise<Blob>((resolve, reject) => {
      const recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: Math.min(4_000_000, Math.floor(460_000_000 / seconds)),
      });
      const stop = () => {
        if (recorder.state !== "inactive") recorder.stop();
      };
      const cleanup = () => {
        signal.removeEventListener("abort", abort);
        document.removeEventListener("visibilitychange", visibilityChanged);
        cancelAnimationFrame(frame);
        recorder.onstart = null;
        recorder.ondataavailable = null;
        recorder.onerror = null;
        recorder.onstop = null;
      };
      const fail = (error: unknown) => {
        cleanup();
        reject(error);
        stop();
      };
      const abort = () => fail(new DOMException("已取消录制", "AbortError"));
      const visibilityChanged = () => {
        if (document.hidden) fail(new Error(visibilityError));
      };
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder.onerror = () => fail(new Error("录制失败"));
      recorder.onstop = () => {
        cleanup();
        resolve(new Blob(chunks, { type: mimeType.split(";")[0] }));
      };
      signal.addEventListener("abort", abort, { once: true });
      document.addEventListener("visibilitychange", visibilityChanged);
      // The encoder may need the first drawn frame before it starts recording.
      let start: number | undefined;
      recorder.onstart = () => {
        if (startPlayback) {
          void startPlayback().then(() => { start = performance.now(); }, fail);
        } else {
          start = performance.now();
        }
      };
      const tick = () => {
        const t = start === undefined ? 0 : Math.min(seconds, (performance.now() - start) / 1000);
        try {
          if (document.hidden) throw new Error(visibilityError);
          draw(t);
        } catch (e) {
          fail(e);
          return;
        }
        if (t >= seconds) frame = requestAnimationFrame(stop);
        else frame = requestAnimationFrame(tick);
      };
      try {
        recorder.start();
        tick();
      } catch (error) {
        fail(error);
      }
    });
  } finally {
    cancelAnimationFrame(frame);
    stream.getVideoTracks().forEach((track) => track.stop());
  }
}
