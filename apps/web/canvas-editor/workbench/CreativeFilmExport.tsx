import { useEffect, useRef, useState } from "react";
import { Film, X } from "lucide-react";
import type { CreativeSession } from "@fumiao/web-compat/creative-tools";
import { renderToolFilm } from "../../studio/creative/film-render";

export function CreativeFilmExport({
  session,
  grid,
  gridSide,
  video,
  audio,
  portrait,
  speech,
  save,
}: {
  session: CreativeSession;
  grid?: string | null;
  gridSide: 2 | 4;
  video?: string | null;
  audio?: string | null;
  portrait?: string | null;
  speech?: {
    price: number | null;
    status?: string;
    error?: string;
    key: string;
    submit(uid: string): Promise<void>;
  };
  save(file: File, signal: AbortSignal): Promise<void>;
}) {
  const [resolution, setResolution] = useState<480 | 720 | 1080>(720);
  const [voicing, setVoicing] = useState(false);
  const voiceTicket = useRef<{ key: string; uid: string } | null>(null);
  const voiceBusy = useRef(false);
  async function generateVoice() {
    if (!speech || speech.price === null || voiceBusy.current) return;
    voiceBusy.current = true;
    setVoicing(true);
    setError("");
    if (voiceTicket.current?.key !== speech.key)
      voiceTicket.current = { key: speech.key, uid: crypto.randomUUID() };
    try {
      await speech.submit(voiceTicket.current.uid);
      voiceTicket.current = null;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      voiceBusy.current = false;
      setVoicing(false);
    }
  }
  const current = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<number | null>(null),
    [error, setError] = useState("");
  useEffect(
    () => () => {
      current.current?.abort();
    },
    [grid, video, audio, portrait],
  );
  async function render() {
    if (!grid || !session.film || current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setProgress(0);
    setError("");
    try {
      const file = await renderToolFilm(
        session.id,
        session.film,
        grid,
        {
          video: video || undefined,
          audio: audio || undefined,
          portrait: portrait || undefined,
        },
        controller.signal,
        setProgress,
        resolution,
        gridSide,
      );
      controller.signal.throwIfAborted();
      await save(file, controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      if (current.current === controller) {
        current.current = null;
        setProgress(null);
      }
    }
  }
  return (
    <div className="cv-tool-film">
      <select
        aria-label="导出清晰度"
        title="导出清晰度"
        value={resolution}
        disabled={progress !== null}
        onChange={(e) =>
          setResolution(Number(e.target.value) as 480 | 720 | 1080)
        }
      >
        <option value={480}>480p 样片</option>
        <option value={720}>720p</option>
        <option value={1080}>1080p</option>
      </select>
      {speech && !audio && (
        <button
          type="button"
          disabled={
            voicing ||
            speech.price === null ||
            (!!speech.status &&
              !["failed", "cancelled"].includes(speech.status))
          }
          onClick={() => void generateVoice()}
        >
          {voicing ||
          (!!speech.status && !["failed", "cancelled"].includes(speech.status))
            ? "配音生成中…"
            : speech.price === null
              ? "待配置官方配音"
              : `生成配音 · ${speech.price} 积分`}
        </button>
      )}
      {speech?.error && !error && <span role="status">{speech.error}</span>}
      <button
        type="button"
        disabled={
          !grid || (session.id === "avatar" && !audio) || progress !== null
        }
        onClick={() => void render()}
        title={grid ? "录制并保存视频节点" : "请先生成动画关键帧"}
      >
        <Film size={16} />
        {progress === null
          ? "合成视频"
          : progress === 100
            ? "保存视频…"
            : `合成 ${progress}%`}
      </button>
      {progress !== null && (
        <button
          type="button"
          aria-label="取消合成"
          onClick={() => current.current?.abort()}
        >
          <X size={15} />
        </button>
      )}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
