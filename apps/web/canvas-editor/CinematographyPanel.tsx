import { useId, useLayoutEffect, useRef, useState } from "react";
import { Clapperboard, RotateCcw, X } from "lucide-react";
import {
  CINEMATOGRAPHY_DIMENSIONS,
  buildCinematographyOptions,
  countActiveCinematography,
  updateCinematographyField,
} from "./composer-options";
import { CinematographyPreview } from "./CinematographyPreview";
import { OptionSelect } from "./OptionSelect";
import type { CinematographySpec } from "./types";

export function CinematographyPanel({
  value,
  onChange,
  onClose,
}: {
  value?: CinematographySpec | null;
  onChange: (next: CinematographySpec | null) => void;
  onClose: () => void;
}) {
  const [initial] = useState(value ?? null);
  const [draft, setDraft] = useState(initial);
  const [conflict, setConflict] = useState("");
  const activeCount = countActiveCinematography(draft);
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  function applyDraft() {
    let next = value ?? null;
    let changed = false;
    const conflicts: string[] = [];
    for (const { key, label } of CINEMATOGRAPHY_DIMENSIONS) {
      const original = initial?.[key]?.trim() ?? "";
      const edited = draft?.[key]?.trim() ?? "";
      const saved = value?.[key]?.trim() ?? "";
      if (edited === original || edited === saved) continue;
      if (saved !== original) {
        conflicts.push(`${label}（${saved || "不限定"}）`);
        continue;
      }
      next = updateCinematographyField(next, key, edited);
      changed = true;
    }
    if (conflicts.length) {
      setConflict(`画布已更新${conflicts.join("、")}。你的调整已保留。核对后选回已保存的冲突值，即可应用其他调整。`);
      return;
    }
    if (changed) onChange(next);
    onClose();
  }

  return (
    <dialog
      ref={ref}
      className="cv-dialog fm-cine-panel"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="fm-cine-head">
        <h2 id={titleId} className="fm-cine-title">
          <Clapperboard size={18} aria-hidden="true" />
          导演镜头参数
        </h2>
        <button
          type="button"
          className="icon-button fm-cine-close"
          aria-label="关闭导演参数"
          title="关闭"
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>

      <CinematographyPreview value={draft} />

      <div className="fm-cine-grid">
        {CINEMATOGRAPHY_DIMENSIONS.map((dim, index) => {
          const current = draft?.[dim.key]?.trim() ?? "";
          const saved = value?.[dim.key]?.trim();
          const options = saved && !dim.options.includes(saved)
            ? [...dim.options, saved]
            : dim.options;
          return (
            <OptionSelect
              key={dim.key}
              variant="field"
              ariaLabel={`导演参数-${dim.label}`}
              prefixLabel={dim.label}
              value={current}
              active={Boolean(current)}
              direction={index >= 3 ? "up" : "down"}
              options={buildCinematographyOptions(options, initial?.[dim.key])}
              onChange={(next) => {
                setConflict("");
                setDraft((previous) => updateCinematographyField(previous, dim.key, next));
              }}
            />
          );
        })}
      </div>

      {conflict && <p className="error" role="alert">{conflict}</p>}
      <div className="fm-cine-footer">
        <button
          type="button"
          className="secondary fm-cine-reset"
          disabled={!activeCount}
          onClick={() => {
            setConflict("");
            setDraft(null);
          }}
        >
          <RotateCcw size={14} aria-hidden="true" />
          重置
        </button>
        <div className="fm-cine-actions">
          <button type="button" className="secondary" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="primary"
            onClick={applyDraft}
          >
            应用
          </button>
        </div>
      </div>
    </dialog>
  );
}
