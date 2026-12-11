import { useContext, useLayoutEffect, useRef, useState } from "react";
import { openDialogFor, SettingsDialogPending } from "./AssetDialog";

export function SavingLabel({ saving, label, pending = "正在保存…" }: {
  saving: boolean;
  label: string;
  pending?: string;
}) {
  return (
    <span className="fm-swap" data-busy={saving}>
      <span aria-hidden={saving}>{label}</span>
      <span aria-hidden={!saving}>{pending}</span>
    </span>
  );
}

export function useSettingsDialogSave() {
  const lockDialog = useContext(SettingsDialogPending);
  const pending = useRef(false);
  const focused = useRef<HTMLElement | null>(null);
  const [saving, setSaving] = useState(false);

  useLayoutEffect(() => {
    if (saving || !focused.current) return;
    const control = focused.current;
    focused.current = null;
    const dialog = openDialogFor(control);
    if (dialog && (document.activeElement === document.body || document.activeElement === dialog))
      control.focus({ preventScroll: true });
  }, [saving]);

  function begin() {
    if (pending.current) return false;
    pending.current = true;
    focused.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lockDialog(true);
    setSaving(true);
    return true;
  }

  function finish() {
    pending.current = false;
    lockDialog(false);
    setSaving(false);
  }

  return { saving, begin, finish };
}
