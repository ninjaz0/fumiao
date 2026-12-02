import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { flushSync } from "react-dom";
import { motionMs } from "./motion";

function exitSupported() {
  return (
    typeof CSS !== "undefined" &&
    CSS.supports("overlay: auto") &&
    CSS.supports("transition-behavior: allow-discrete")
  );
}

/**
 * Lets a `<dialog data-motion-exit>` that its owner unmounts on close play the
 * shared exit transition (app/motion.css) first. The returned function closes
 * the dialog visually, then calls `onClose` once the exit is over. If the owner
 * keeps the dialog mounted (it refused to close, e.g. while busy), the dialog
 * opens again instead of staying invisible.
 */
export function useDialogExit(
  ref: RefObject<HTMLDialogElement | null>,
  onClose: () => void,
  token: "--motion-exit" | "--motion-sheet-exit" = "--motion-exit",
) {
  const timer = useRef(0);
  const latest = useRef(onClose);
  useLayoutEffect(() => {
    latest.current = onClose;
  });
  useEffect(() => () => clearTimeout(timer.current), []);
  return useCallback(() => {
    if (timer.current) return;
    const dialog = ref.current;
    const exit = dialog?.open && exitSupported() ? motionMs(token) : 0;
    if (!dialog || !exit) {
      latest.current();
      return;
    }
    dialog.close();
    timer.current = window.setTimeout(() => {
      timer.current = 0;
      // Apply the owner's close synchronously so a refusal is visible right away.
      flushSync(() => latest.current());
      const still = ref.current;
      if (still?.isConnected && !still.open) still.showModal();
    }, exit);
  }, [ref, token]);
}
