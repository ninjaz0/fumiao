export async function loadRaster(media: string) {
  const image = new Image();
  image.src = "/media/" + encodeURIComponent(media);
  await image.decode();
  return image;
}

export function waitMedia(
  v: HTMLMediaElement,
  event: string,
  signal: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;
    const clear = () => {
      v.removeEventListener(event, done);
      v.removeEventListener("error", fail);
      signal.removeEventListener("abort", abort);
      clearTimeout(timer);
    };
    const done = () => {
        clear();
        resolve();
      },
      fail = () => {
        clear();
        const message =
          v instanceof HTMLVideoElement ? "视频帧读取失败" : "音频读取失败";
        reject(new Error(message));
      },
      abort = () => {
        clear();
        reject(new DOMException("已取消", "AbortError"));
      };
    timer = setTimeout(fail, 12000);
    if (signal.aborted) return abort();
    v.addEventListener(event, done, { once: true });
    v.addEventListener("error", fail, { once: true });
    signal.addEventListener("abort", abort, { once: true });
  });
}
