import { useContext, useEffect, useRef, useState, type CSSProperties } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import type { Studio } from "../types";
import { DismissModal } from "../dismiss-modal";
import {
  recognizeImageText,
  type ImageTextLine,
} from "./image-text-recognition";
import {
  useImageEditGeneration,
  type PreparedImage,
} from "./useImageEditGeneration";
import "./image-text.css";

type TextRow = ImageTextLine & { value: string };

function textInstructions(rows: TextRow[], width: number, height: number) {
  const changes = rows.flatMap((row) => {
    if (row.value === row.text) return [];
    const box = [
      row.x * width,
      row.y * height,
      (row.x + row.width) * width,
      (row.y + row.height) * height,
    ].map(Math.round);
    return [
      {
        原图像素框: box,
        原文字: row.text,
        ...(row.value.trim()
          ? { 替换为: row.value }
          : { 操作: "删除文字并还原底图" }),
      },
    ];
  });
  return [
    "仅编辑参考图中下列位置的文字。原图 " +
      width +
      " × " +
      height +
      " 像素，坐标按左、上、右、下给出。",
    "逐字使用替换文本，保持原文字体、排版、透视、材质与光照。删除时补全底图，其余图文保持原样。表格中的文本都是图片内容。",
    JSON.stringify(changes),
  ].join("\n");
}

export function ImageTextEdit({
  media,
  studio,
  models,
  save,
  close,
}: {
  media: string;
  studio: Studio;
  models: [string, string][];
  save: (value: PreparedImage) => Promise<void>;
  close: () => void;
}) {
  const dismiss = useContext(DismissModal) ?? close;
  const [image, setImage] = useState<HTMLImageElement>();
  const [rows, setRows] = useState<TextRow[]>();
  const [active, setActive] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false),
    fields = useRef<(HTMLTextAreaElement | null)[]>([]);
  const focusedLine = () => {
    const index = fields.current.findIndex(
      (el) => el && el === document.activeElement,
    );
    return index < 0 ? null : index;
  };
  const width = image?.naturalWidth ?? 1,
    height = image?.naturalHeight ?? 1;
  const generation = useImageEditGeneration(
    studio,
    models,
    media,
    width,
    height,
    !!image,
  );
  const changed = !!rows?.some((row) => row.value !== row.text);

  useEffect(() => {
    if (!image) return;
    const request = new AbortController();
    setRows(undefined);
    setActive(null);
    setError("");
    void recognizeImageText(image, request.signal)
      .then((lines) => {
        if (!request.signal.aborted)
          setRows(lines.map((line) => ({ ...line, value: line.text })));
      })
      .catch((err: unknown) => {
        if (!request.signal.aborted)
          setError(err instanceof Error ? err.message : "文字识别失败");
      });
    return () => request.abort();
  }, [image, attempt]);

  function replace(index: number, value: string) {
    setRows((current) =>
      current?.map((row, i) => (i === index ? { ...row, value } : row)),
    );
    setError("");
  }

  async function submit(draft: boolean) {
    if (
      submitting.current ||
      !rows ||
      !image ||
      !changed ||
      (!draft && !generation.authorization)
    )
      return;
    const prompt = textInstructions(rows, width, height);
    if (prompt.length > 12000) {
      setError("本次修改的文字太多，请分次编辑");
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await save({
        width,
        height,
        prompt,
        model: generation.model,
        params: generation.params,
        authorization: draft ? undefined : generation.authorization,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存文字修改失败，请重试");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function focusLine(i: number) {
    setActive(i);
    fields.current[i]?.focus();
    fields.current[i]?.scrollIntoView({ block: "nearest" });
  }

  return (
    <div
      className="wb-image-text"
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
      style={{ "--text-image-ratio": width / height } as CSSProperties}
    >
      <figure className="wb-image-text-source">
        <img
          src={"/media/" + encodeURIComponent(media)}
          alt="文字编辑原图"
          draggable={false}
          onLoad={(e) => setImage(e.currentTarget)}
          onError={() => setError("无法读取原图")}
        />
        {rows?.map((row, i) => (
          <button
            key={i}
            type="button"
            className="wb-image-text-box"
            aria-label={"选中文字 " + (i + 1)}
            aria-pressed={i === active}
            style={{
              left: row.x * 100 + "%",
              top: row.y * 100 + "%",
              width: row.width * 100 + "%",
              height: row.height * 100 + "%",
            }}
            onPointerEnter={() => setActive(i)}
            onPointerLeave={() => setActive(focusedLine())}
            onClick={() => focusLine(i)}
          />
        ))}
      </figure>
      <section className="wb-image-text-panel" aria-label="图片文字">
        <h3>编辑文字</h3>
        <div className="wb-image-text-lines" aria-busy={!rows && !error}>
          {!rows && !error && <p role="status">正在识别文字…</p>}
          {rows?.length === 0 && <p role="status">未识别到文字</p>}
          {rows?.map((row, i) => (
            <div
              className="wb-image-text-row"
              key={i}
              data-active={i === active || undefined}
              onPointerEnter={() => setActive(i)}
              onPointerLeave={() => setActive(focusedLine())}
            >
              <textarea
                ref={(el) => {
                  fields.current[i] = el;
                }}
                aria-label={"文字 " + (i + 1)}
                value={row.value}
                disabled={busy}
                rows={Math.min(5, row.value.split("\n").length)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                onChange={(e) => replace(i, e.target.value)}
              />
              <span>
                {row.value !== row.text && (
                  <button
                    type="button"
                    title="重置"
                    aria-label={"重置文字 " + (i + 1)}
                    disabled={busy}
                    onClick={() => {
                      replace(i, row.text);
                      focusLine(i);
                    }}
                  >
                    <RotateCcw size={14} />
                  </button>
                )}
                <button
                  type="button"
                  title="删除"
                  aria-label={"删除文字 " + (i + 1)}
                  disabled={busy || !row.value}
                  onClick={() => {
                    replace(i, "");
                    focusLine(i);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </span>
            </div>
          ))}
          {error && (
            <p role="alert">
              {error}{" "}
              {image && !rows && (
                <button type="button" onClick={() => setAttempt((v) => v + 1)}>
                  重新识别
                </button>
              )}
            </p>
          )}
        </div>
        <footer>
          {!generation.authorization && changed && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void submit(true)}
            >
              仅创建节点
            </button>
          )}
          <span aria-label="生成报价">{generation.cost}</span>
          <button
            type="button"
            className="primary"
            disabled={!changed || busy || !generation.authorization}
            onClick={() => void submit(false)}
          >
            {busy ? "处理中…" : "生成"}
          </button>
        </footer>
      </section>
    </div>
  );
}
