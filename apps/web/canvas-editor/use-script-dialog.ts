import { useLayoutEffect, useRef, type SyntheticEvent } from "react";
import { useDialogExit } from "../app/dialog-motion";

export function useScriptDialog(onClose: () => void, locked: boolean) {
  const ref = useRef<HTMLDialogElement>(null);
  const { dismiss, kept } = useDialogExit(ref, onClose, { locked });
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    (dialog.querySelector<HTMLElement>("[data-initial-focus]") ?? dialog).focus({ preventScroll: true });
    return () => dialog.close();
  }, [kept]);
  const onCancel = (event: SyntheticEvent<HTMLDialogElement>) => {
    event.preventDefault();
    dismiss();
  };
  return {
    dismiss,
    props: { ref, tabIndex: -1, closedby: "any" as const, "data-motion-exit": "", onCancel },
  };
}
