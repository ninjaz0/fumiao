import { useRef, useState } from "react";
import { Captions, Download, Plus, Trash2, Upload } from "lucide-react";
import type { SubtitleCue } from "@fumiao/web-compat/canvas-workbench";
import { parseSubtitles, subtitleFile } from "./subtitles";

export function SubtitlePanel({
  cues,
  selected,
  time,
  disabled,
  select,
  change,
}: {
  cues: SubtitleCue[];
  selected: string | null;
  time: number;
  disabled: boolean;
  select: (id: string, at: number) => void;
  change: (cues: SubtitleCue[]) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const cue = cues.find((c) => c.id === selected);
  function add() {
    const start = Math.min(7199.9, Math.round(time * 1000) / 1000);
    const fresh = {
      id: crypto.randomUUID(),
      start,
      end: Math.min(7200, start + 2),
      text: "字幕",
    };
    change([...cues, fresh]);
    select(fresh.id, start);
    setError("");
  }
  function patch(p: Partial<SubtitleCue>) {
    if (cue) change(cues.map((c) => (c.id === cue.id ? { ...c, ...p } : c)));
  }
  async function importFile(input: File) {
    try {
      if (input.size > 1024 * 1024) throw new Error("字幕文件不能超过 1 MB");
      const list = parseSubtitles(await input.text());
      if (cues.length + list.length > 256)
        throw new Error("最多可添加 256 段字幕");
      change([...cues, ...list]);
      select(list[0].id, list[0].start);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function download() {
    const url = URL.createObjectURL(
      new Blob([subtitleFile(cues)], {
        type: "application/x-subrip;charset=utf-8",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "字幕.srt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section className="wb-captions" aria-label="字幕编辑">
      <h3>
        <Captions size={16} />
        字幕
      </h3>
      <div className="wb-actions">
        <button disabled={disabled || cues.length >= 256} onClick={add}>
          <Plus size={14} />
          添加字幕
        </button>
        <button
          aria-label="导入字幕文件"
          title="导入 SRT 或 WebVTT"
          disabled={disabled}
          onClick={() => file.current?.click()}
        >
          <Upload size={15} />
        </button>
        <button
          aria-label="导出 SRT 字幕"
          title="导出 SRT 字幕"
          disabled={disabled || !cues.length}
          onClick={download}
        >
          <Download size={15} />
        </button>
        <input
          hidden
          ref={file}
          type="file"
          accept=".srt,.vtt"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void importFile(f);
            e.target.value = "";
          }}
        />
      </div>
      {cue && (
        <fieldset disabled={disabled} className="wb-caption-cue">
          <label>
            字幕文本
            <textarea
              maxLength={500}
              rows={2}
              value={cue.text}
              onChange={(e) => patch({ text: e.target.value })}
            />
          </label>
          {(["start", "end"] as const).map((key) => (
            <label key={key}>
              {key === "start" ? "字幕开始（秒）" : "字幕结束（秒）"}
              <input
                key={cue.id + cue[key]}
                type="number"
                min="0"
                max="7200"
                step=".001"
                defaultValue={cue[key]}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                onBlur={(e) => {
                  const n = e.target.valueAsNumber;
                  if (
                    !Number.isFinite(n) ||
                    n < 0 ||
                    n > 7200 ||
                    (key === "start" ? n >= cue.end : n <= cue.start)
                  ) {
                    e.target.value = String(cue[key]);
                    return;
                  }
                  patch({ [key]: n });
                }}
              />
            </label>
          ))}
          <button
            aria-label="删除所选字幕"
            onClick={() => change(cues.filter((c) => c.id !== cue.id))}
          >
            <Trash2 size={14} />
            删除字幕
          </button>
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
