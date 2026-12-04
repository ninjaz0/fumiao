import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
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
 * Cancel pending work and close natively on the first dismissal. Keep the owner
 * mounted while it fades, and finish before the next pointer or keyboard action
 * so the same dialog can be reopened immediately.
 */
export function useDialogExit(
  ref: RefObject<HTMLDialogElement | null>,
  onClose: () => void,
  { locked = false, onDismiss, token = "--motion-exit" }: {
    locked?: boolean;
    onDismiss?: () => void;
    token?: "--motion-exit" | "--motion-sheet-exit";
  } = {},
) {
  const [kept, setKept] = useState(0);
  const pending = useRef<(() => void) | null>(null);
  const latest = useRef(onClose);
  useLayoutEffect(() => {
    latest.current = onClose;
  });
  useLayoutEffect(() => () => pending.current?.(), []);

  const dismiss = useCallback(() => {
    const dialog = ref.current;
    if (locked || pending.current || !dialog?.open || !dialog.isConnected) return;
    const duration = exitSupported() ? motionMs(token) : 0;
    onDismiss?.();
    dialog.close();

    function finish() {
      pending.current?.();
      flushSync(() => {
        latest.current();
        // An owner that kept the dialog mounted can open it again.
        setKept(count => count + 1);
      });
    }
    if (!duration) {
      finish();
      return;
    }
    const timer = window.setTimeout(finish, duration);
    window.addEventListener("pointerdown", finish, true);
    window.addEventListener("keydown", finish, true);
    pending.current = () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", finish, true);
      window.removeEventListener("keydown", finish, true);
      pending.current = null;
    };
  }, [ref, locked, onDismiss, token]);
  return { dismiss, kept };
}

/**
 * For overlay modals built from plain elements: move focus inside on open so
 * Escape and Tab work at once, and hand it back to the opener on close.
 */
export function useModalFocus(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const container = ref.current;
    if (container && !container.contains(document.activeElement))
      container.focus({ preventScroll: true });
    return () => {
      if (opener?.isConnected && !opener.closest("[inert]"))
        opener.focus({ preventScroll: true });
    };
  }, [ref]);
}
