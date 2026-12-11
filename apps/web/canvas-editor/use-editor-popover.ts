import { useEffect, useEffectEvent, useLayoutEffect, useRef, type KeyboardEvent } from "react";

export function useEditorPopover(openKey: string | boolean, dismiss: () => void) {
  const trigger = useRef<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (openKey) panel.current?.querySelector<HTMLElement>("input:not(:disabled),button:not(:disabled)")?.focus({ preventScroll: true });
  }, [openKey]);
  const dismissOutside = useEffectEvent(dismiss);
  useEffect(() => {
    if (!openKey) return;
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!trigger.current?.contains(target) && !panel.current?.contains(target)) dismissOutside();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
    };
  }, [openKey]);
  function close() {
    trigger.current?.focus({ preventScroll: true });
    dismiss();
  }
  function escape(event: KeyboardEvent) {
    if (!openKey || event.key !== "Escape" || event.nativeEvent.isComposing || event.defaultPrevented) return false;
    event.preventDefault();
    event.stopPropagation();
    close();
    return true;
  }
  return { trigger, panel, close, escape };
}
