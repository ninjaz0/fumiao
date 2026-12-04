import { useEffect, useRef, useState } from "react";
import { motionMs } from "./motion";

/**
 * Keeps the last shown value mounted while its exit transition plays, so a
 * toast or banner that its owner clears fades out instead of vanishing.
 * Render `shown`, and mark the element with `data-leaving` while `leaving`.
 * `version` counts how often the value came back after being cleared; key the
 * element with it when a repeated message should visibly arrive again.
 */
export function usePresence<T>(
  value: T | null | undefined | false | "",
  token: "--motion-exit" | "--motion-sheet-exit" = "--motion-exit",
) {
  const [shown, setShown] = useState<T | null>(value || null);
  const [leaving, setLeaving] = useState(false);
  const [version, setVersion] = useState(0);
  const visible = useRef(Boolean(value));
  useEffect(() => {
    if (value) {
      if (!visible.current) setVersion((count) => count + 1);
      visible.current = true;
      setShown(value);
      setLeaving(false);
      return;
    }
    if (!visible.current) return;
    visible.current = false;
    const exit = motionMs(token);
    if (!exit) {
      setShown(null);
      setLeaving(false);
      return;
    }
    setLeaving(true);
    const timer = window.setTimeout(() => {
      setShown(null);
      setLeaving(false);
    }, exit);
    return () => window.clearTimeout(timer);
  }, [value, token]);
  return { shown, leaving, version };
}
