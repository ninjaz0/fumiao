export async function captureFrame(video: HTMLVideoElement): Promise<File> {
  if (
    video.readyState < 2 ||
    video.seeking ||
    !video.videoWidth ||
    !video.videoHeight
  )
    throw new Error("请等画面加载完毕再取帧");
  video.pause();
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前浏览器无法提取视频画面");
  context.drawImage(video, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.95),
  );
  if (!blob) throw new Error("无法提取当前画面，请重试");
  return new File([blob], "视频取帧.jpg", { type: "image/jpeg" });
}

export async function captureEndpoint(media: string, tail: boolean) {
  const video = document.createElement("video");
  const deadline = AbortSignal.timeout(15000);
  const loaded = (event: string) =>
    new Promise<void>((resolve, reject) => {
      const clean = () => {
        video.removeEventListener(event, success);
        video.removeEventListener("error", failure);
        deadline.removeEventListener("abort", failure);
      };
      const success = () => {
          clean();
          resolve();
        },
        failure = () => {
          clean();
          reject(new Error("无法读取视频画面"));
        };
      if (deadline.aborted) {
        failure();
        return;
      }
      video.addEventListener(event, success, { once: true });
      video.addEventListener("error", failure, { once: true });
      deadline.addEventListener("abort", failure, { once: true });
    });
  try {
    video.muted = true;
    video.preload = "auto";
    const decoded = loaded("loadeddata");
    video.src = "/media/" + encodeURIComponent(media);
    await decoded;
    if (tail && Number.isFinite(video.duration) && video.duration > 0.02) {
      const seek = loaded("seeked");
      video.currentTime = Math.max(0, video.duration - 0.015);
      await seek;
    }
    return {
      file: await captureFrame(video),
      width: video.videoWidth,
      height: video.videoHeight,
    };
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();
  }
}
