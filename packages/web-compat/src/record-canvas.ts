export function recordingFormat(audio = false) {
  if (typeof MediaRecorder === "undefined") return "";
  return (
    [
      ...(audio
        ? ["video/mp4;codecs=avc1.42E01E,mp4a.40.2"]
        : ["video/mp4;codecs=avc1.42E01E"]),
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
  player?: HTMLMediaElement,
) {
  const mimeType = recordingFormat(!!audio);
  if (!mimeType || !canvas.captureStream)
    throw new Error("当前浏览器无法录制视频");
  signal.throwIfAborted();
  if (document.hidden) throw new Error(visibilityError);
  const stream = canvas.captureStream(fps);
  const chunks: Blob[] = [];
  const playbackRate = player?.playbackRate ?? 1;
  try {
    if (audio) stream.addTrack(audio);
    return await new Promise<Blob>((resolve, reject) => {
      const recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: Math.min(
          4_000_000,
          Math.floor(460_000_000 / seconds),
        ),
      });
      let active = true;
      let frame = 0;
      let stopTimer = 0;
      const stop = () => {
        if (recorder.state !== "inactive") recorder.stop();
      };
      const cleanup = () => {
        active = false;
        signal.removeEventListener("abort", abort);
        document.removeEventListener("visibilitychange", visibilityChanged);
        cancelAnimationFrame(frame);
        clearTimeout(stopTimer);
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
      let start: number | undefined;
      const paint = (t: number) => {
        if (recorder.state === "inactive") return;
        try {
          if (document.hidden) throw new Error(visibilityError);
          if (t >= seconds) stop();
          else frame = requestAnimationFrame(tick);
          draw(Math.min(t, seconds));
        } catch (e) {
          fail(e);
        }
      };
      // captureStream samples independently. Keep the picture fresh on each display refresh.
      const tick = () =>
        paint(start === undefined ? 0 : (performance.now() - start) / 1000);
      const startClock = (timestamp: number) => {
        start = timestamp;
        if (player) player.playbackRate = playbackRate;
        // A late refresh must not extend the recorded movie.
        const remainingMs = timestamp + seconds * 1000 - performance.now();
        stopTimer = window.setTimeout(
          () => paint(seconds),
          Math.ceil(remainingMs),
        );
      };
      // Silent capture starts with the first encoded frame. Event delivery may be late.
      if (!audio) recorder.onstart = (event) => startClock(event.timeStamp);
      const record = async () => {
        if (player) {
          // Prepare playback and the first picture without consuming any source media.
          player.playbackRate = 0;
          await player.play();
          if (!active) return;
          if (document.hidden) throw new Error(visibilityError);
          draw(0);
        }
        if (!active) return;
        recorder.start();
        // A live audio track timestamps even silence from recorder.start().
        if (audio) startClock(performance.now());
        frame = requestAnimationFrame(tick);
        if (!player) draw(0);
      };
      void record().catch(fail);
    });
  } finally {
    stream.getVideoTracks().forEach((track) => track.stop());
    if (player) {
      player.pause();
      player.playbackRate = playbackRate;
    }
  }
}
