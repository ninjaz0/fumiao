import { useEffect, useRef, useState } from "react";
import {
  Camera,
  Box,
  Clapperboard,
  ContactRound,
  Layers,
  Palette,
  Shapes,
  Video,
  X,
} from "lucide-react";
import { workbenchNames } from "@fumiao/web-compat/canvas-workbench";
import { useDialogExit } from "../../app/dialog-motion";
import type { CanvasNode } from "../types";
import type { WorkAsset } from "./CompositionEditor";
export const toolIcons = {
  director: Box,
  layers: Layers,
  timeline: Clapperboard,
  subject: ContactRound,
  camera: Camera,
  palette: Palette,
  style: Shapes,
  motion: Video,
};
const presets = {
  camera: [
    "大远景",
    "全景",
    "中景",
    "近景",
    "特写",
    "平视",
    "俯拍",
    "仰拍",
    "过肩",
    "35mm",
    "50mm",
    "85mm",
  ],
  palette: [
    "暖色调",
    "冷色调",
    "低饱和",
    "黑白",
    "青橙对比",
    "金色时刻",
    "柔和粉彩",
  ],
  style: [
    "写实摄影",
    "电影胶片",
    "水彩",
    "油画",
    "赛璐璐动画",
    "定格动画",
    "黑色电影",
  ],
  motion: ["固定镜头", "推进", "拉远", "横移", "环绕", "跟拍", "升降", "手持"],
};
export default function ToolSettings({
  node,
  change,
  close,
  assets,
  onUpload,
}: {
  node: CanvasNode;
  change(p: Partial<CanvasNode>): void;
  close(): void;
  assets: WorkAsset[];
  onUpload(f: File, signal: AbortSignal): Promise<WorkAsset>;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    file = useRef<HTMLInputElement>(null),
    upload = useRef<AbortController | null>(null),
    [uploading, setUploading] = useState(false),
    [error, setError] = useState("");
  const kind = node.workbench!.kind,
    subject = kind === "subject",
    options = presets[kind as keyof typeof presets] ?? [],
    Icon = toolIcons[kind];
  function cancelUpload() {
    upload.current?.abort();
    upload.current = null;
    setUploading(false);
  }
  const { dismiss, kept } = useDialogExit(dialog, close, { onDismiss: cancelUpload });
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, [kept]);
  useEffect(() => () => upload.current?.abort(), []);

  async function uploadSubject(image: File) {
    upload.current?.abort();
    const controller = new AbortController();
    upload.current = controller;
    setUploading(true);
    setError("");
    try {
      const asset = await onUpload(image, controller.signal);
      if (!controller.signal.aborted && dialog.current?.open)
        change({ media_id: asset.id, use_media: true, active_job: null });
    } catch (error) {
      if (!controller.signal.aborted && dialog.current?.open) setError((error as Error).message);
    } finally {
      if (upload.current === controller) {
        upload.current = null;
        setUploading(false);
      }
    }
  }

  return (
    <dialog
      className="wb-dialog wb-settings"
      ref={dialog}
      data-motion-exit=""
      closedby="any"
      aria-label={workbenchNames[kind]}
      onCancel={(e) => {
        // A file picker closed without a choice sends its own cancel here.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        dismiss();
      }}
    >
      <header>
        <strong>
          <Icon />
          {workbenchNames[kind]}
        </strong>
        <button aria-label="返回画布" onClick={dismiss}>
          <X />
        </button>
      </header>
      <section>
        <label>
          名称
          <input
            value={node.title}
            maxLength={80}
            onChange={(e) => change({ title: e.target.value })}
          />
        </label>
        {subject ? (
          <>
            <label>
              主体描述
              <textarea
                maxLength={12000}
                value={node.prompt}
                onChange={(e) => change({ prompt: e.target.value })}
              />
            </label>
            {node.media_id && (
              <img
                className="wb-subject-preview"
                src={"/media/" + node.media_id}
                alt={node.title}
              />
            )}
            <label>
              参考图
              <select
                aria-label="选择主体参考图"
                value={node.media_id ?? ""}
                onChange={(e) => {
                  cancelUpload();
                  setError("");
                  change({
                    media_id: e.target.value || null,
                    use_media: true,
                    active_job: null,
                  });
                }}
              >
                <option value="">选择参考图</option>
                {assets
                  .filter((a) => a.kind === "image")
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.title}
                    </option>
                  ))}
              </select>
            </label>
            <div className="wb-actions">
              <button type="button" onClick={uploading ? cancelUpload : () => file.current?.click()}>
                {uploading ? "取消上传" : "上传主体图"}
              </button>
              {uploading && <span role="status">正在上传主体图…</span>}
            </div>
            <input
              hidden
              ref={file}
              type="file"
              accept="image/*"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void uploadSubject(f);
              }}
            />
          </>
        ) : (
          <>
            <div className="wb-presets">
              {options.map((v) => (
                <button
                  key={v}
                  aria-pressed={node.text.split("，").includes(v)}
                  onClick={() => {
                    const values = node.text.split("，").filter(Boolean);
                    change({
                      text: (values.includes(v)
                        ? values.filter((o) => o !== v)
                        : [...values, v]
                      ).join("，"),
                    });
                  }}
                >
                  {v}
                </button>
              ))}
            </div>
            {kind === "palette" && (
              <label>
                自定义颜色
                <input
                  type="color"
                  onChange={(e) =>
                    change({
                      text: [node.text, e.target.value]
                        .filter(Boolean)
                        .join("，"),
                    })
                  }
                />
              </label>
            )}
            <label>
              生成提示词
              <textarea
                maxLength={12000}
                value={node.text}
                onChange={(e) => change({ text: e.target.value })}
              />
            </label>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </section>
    </dialog>
  );
}
