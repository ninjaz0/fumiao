import { useId, useLayoutEffect, useRef, useState } from "react";
import { Clapperboard, RotateCcw, X } from "lucide-react";
import { useDialogExit } from "../app/dialog-motion";
import {
  CINEMATOGRAPHY_DIMENSIONS,
  buildCinematographyOptions,
  countActiveCinematography,
  updateCinematographyField,
} from "./composer-options";
import { CinematographyPreview } from "./CinematographyPreview";
import { OptionSelect } from "./OptionSelect";
import type { CinematographySpec } from "./types";

type CinematographyField = keyof CinematographySpec;
type FieldEdits = Partial<Record<CinematographyField, { before: string; after: string }>>;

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
  const [edits, setEdits] = useState<FieldEdits>({});
  const [conflicts, setConflicts] = useState<CinematographySpec>({});
  const saved = value ?? null;
  const savedValue = (key: CinematographyField) => saved?.[key]?.trim() ?? "";
  let draft = saved;
  for (const { key } of CINEMATOGRAPHY_DIMENSIONS) {
    const edit = edits[key];
    if (edit && edit.after !== savedValue(key)) {
      draft = updateCinematographyField(draft, key, edit.after);
    }
  }
  const activeCount = countActiveCinematography(draft);
  const ref = useRef<HTMLDialogElement>(null);
  const { dismiss, kept } = useDialogExit(ref, onClose);
  const applyButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, [kept]);

  function applyDraft() {
    const latestConflicts: CinematographySpec = {};
    for (const { key } of CINEMATOGRAPHY_DIMENSIONS) {
      const edit = edits[key];
      const latest = savedValue(key);
      if (edit && edit.after !== latest && edit.before !== latest) {
        latestConflicts[key] = latest;
      }
    }
    if (Object.keys(latestConflicts).length) {
      setConflicts(latestConflicts);
      return;
    }
    if (draft !== saved) onChange(draft);
    dismiss();
  }

  function editBaseline(key: CinematographyField, previous: FieldEdits): string {
    const latest = savedValue(key);
    return conflicts[key] === latest ? latest : (previous[key]?.before ?? latest);
  }

  function adjust(key: CinematographyField, after: string) {
    setEdits((previous) => ({
      ...previous,
      [key]: { before: editBaseline(key, previous), after },
    }));
    const remaining = { ...conflicts };
    delete remaining[key];
    setConflicts(remaining);
  }

  function reset() {
    applyButton.current?.focus({ preventScroll: true });
    setConflicts({});
    setEdits((previous) => Object.fromEntries(CINEMATOGRAPHY_DIMENSIONS.map(({ key }) => [
      key, { before: editBaseline(key, previous), after: "" },
    ])));
  }

  const conflictLabels = CINEMATOGRAPHY_DIMENSIONS.flatMap(({ key, label }) =>
    conflicts[key] === undefined ? [] : [`${label}（${conflicts[key] || "不限定"}）`],
  );

  return (
    <dialog
      ref={ref}
      data-motion-exit=""
      closedby="any"
      className="cv-dialog fm-cine-panel"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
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
          onClick={dismiss}
        >
          <X size={18} />
        </button>
      </div>

      <CinematographyPreview value={draft} />

      <div className="fm-cine-grid">
        {CINEMATOGRAPHY_DIMENSIONS.map((dim, index) => {
          const current = draft?.[dim.key]?.trim() ?? "";
          const options = [...new Set([...dim.options, savedValue(dim.key), current].filter(Boolean))];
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
              onChange={(next) => adjust(dim.key, next)}
            />
          );
        })}
      </div>

      {conflictLabels.length > 0 && (
        <p className="error" role="alert">
          画布已更新{conflictLabels.join("、")}。你的调整已保留。请重新选择冲突项，再点击应用。
        </p>
      )}
      <div className="fm-cine-footer">
        <button
          type="button"
          className="secondary fm-cine-reset"
          disabled={!activeCount && !conflictLabels.length}
          onClick={reset}
        >
          <RotateCcw size={14} aria-hidden="true" />
          重置
        </button>
        <div className="fm-cine-actions">
          <button type="button" className="secondary" onClick={dismiss}>
            取消
          </button>
          <button
            ref={applyButton}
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
