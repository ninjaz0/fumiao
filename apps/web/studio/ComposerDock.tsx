import {
  useEffect,
  useLayoutEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { releaseVelocity, sheetDragSlop, sheetRelease } from "./composer-dock";

function applyCaret(target: HTMLElement, range: Range) {
  const selection = getSelection();
  if (
    document.activeElement === target &&
    target.contains(range.startContainer) &&
    target.contains(range.endContainer) &&
    selection
  ) {
    selection.removeAllRanges();
    selection.addRange(range);
  }
}

/**
 * Phone wrapper (≤760px) around the one shared Composer: a compact bar above
 * the tab bar that opens into a bottom sheet. Only this wrapper's attributes
 * change between the two forms, so the Composer is never moved or remounted.
 * On wider screens it renders inert wrappers and clears its measurements.
 */
export function ComposerDock({
  narrow,
  expanded,
  setExpanded,
  children,
}: {
  narrow: boolean;
  expanded: boolean;
  setExpanded: (next: boolean) => void;
  children: ReactNode;
}) {
  const dock = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  // A drag on the handle: where it started, how far the sheet has moved and
  // the recent pointer positions that give the release speed.
  const drag = useRef<{
    pointer: number;
    startY: number;
    from: number;
    offset: number;
    height: number;
    moved: boolean;
    samples: { t: number; y: number }[];
  } | null>(null);
  // Stops the ease after a release, when a new drag catches the sheet first.
  const settling = useRef<(() => void) | null>(null);
  // Until then, the click a finished drag may still fire is dropped.
  const swallowClickUntil = useRef(0);
  const caret = useRef<Range | null>(null);
  const lastOpenCaret = useRef<Range | null>(null);
  const savedScrollTop = useRef<number | null>(null);
  const lastOpenScrollTop = useRef(0);
  const open = narrow && expanded;
  const latest = useRef({ narrow, expanded, setExpanded });
  useLayoutEffect(() => {
    latest.current = { narrow, expanded, setExpanded };
  });

  const snapshotOpenScrollTop = () => {
    const dock = sheet.current?.closest<HTMLElement>(".composer-dock");
    if (dock?.dataset.expanded !== "true") return;
    const promptEl = sheet.current?.querySelector<HTMLElement>("#prompt");
    if (promptEl) lastOpenScrollTop.current = promptEl.scrollTop;
  };

  // Any interaction inside the collapsed bar opens the sheet, except sending.
  // Clicks count too: iOS Safari does not focus buttons it taps.
  useEffect(() => {
    const node = sheet.current!;
    let pending: {
      target: HTMLElement;
      range: Range | null;
      scrollTop: number | null;
      frame: number;
    } | null = null;
    const clearPending = () => {
      if (!pending) return;
      cancelAnimationFrame(pending.frame);
      pending = null;
    };
    const trackSelection = () => {
      const current = latest.current;
      if (!current.narrow || !current.expanded) return;
      snapshotOpenScrollTop();
      const active = document.activeElement;
      const selection = getSelection();
      if (
        active instanceof HTMLElement &&
        active.isContentEditable &&
        node.contains(active) &&
        selection?.rangeCount &&
        active.contains(selection.anchorNode) &&
        active.contains(selection.focusNode)
      ) {
        lastOpenCaret.current = selection.getRangeAt(0).cloneRange();
      }
    };
    const onScroll = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || target.id !== "prompt") return;
      const current = latest.current;
      if (!current.narrow) return;
      if (current.expanded) {
        snapshotOpenScrollTop();
      } else if (!pending && target.scrollTop !== 0) {
        target.scrollTop = 0;
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      clearPending();
      swallowClickUntil.current = 0;
      if (latest.current.narrow && latest.current.expanded) {
        snapshotOpenScrollTop();
      }
      if (
        latest.current.expanded &&
        event.target instanceof Element &&
        event.target.closest("[contenteditable]")
      ) {
        caret.current = null;
        savedScrollTop.current = null;
      }
    };
    const onKeyDown = () => {
      clearPending();
      swallowClickUntil.current = 0;
      if (latest.current.narrow && latest.current.expanded) {
        snapshotOpenScrollTop();
      }
    };
    const onFocusOut = () => {
      clearPending();
      if (latest.current.narrow && latest.current.expanded) {
        snapshotOpenScrollTop();
      }
    };
    // A drag that ends on the handle can still produce a click, which must not
    // fold the sheet it just sprang back, or reopen the bar it just folded into.
    // A real tap starts with a pointerdown and keyboard activation with a
    // keydown, and both cancel this.
    const swallowDragClick = (event: MouseEvent) => {
      if (performance.now() > swallowClickUntil.current) return;
      swallowClickUntil.current = 0;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const expand = (event: Event) => {
      const current = latest.current;
      if (!current.narrow || current.expanded) return;
      if (event.target instanceof Element && event.target.closest(".generate-button"))
        return;
      current.setExpanded(true);
    };
    // Returning to the prompt puts the caret and scroll offset back where folding
    // left them, not where the one-line preview was tapped; any edit cancels replay.
    const restoreCaret = (event: FocusEvent) => {
      const range = caret.current;
      const scroll = savedScrollTop.current;
      const target = event.target;
      if (
        (!range && scroll === null) ||
        !(target instanceof HTMLElement) ||
        !target.isContentEditable
      )
        return;
      caret.current = null;
      savedScrollTop.current = null;
      clearPending();
      if (range) applyCaret(target, range);
      if (scroll !== null) target.scrollTop = scroll;
      const frame = requestAnimationFrame(() => {
        if (pending?.frame === frame) {
          if (range) applyCaret(target, range);
          if (scroll !== null) {
            target.scrollTop = scroll;
            lastOpenScrollTop.current = target.scrollTop;
          }
          pending = null;
        }
      });
      pending = { target, range, scrollTop: scroll, frame };
    };
    const reapplyPending = () => {
      if (!pending) return;
      if (pending.range) applyCaret(pending.target, pending.range);
      if (pending.scrollTop !== null) pending.target.scrollTop = pending.scrollTop;
    };
    document.addEventListener("selectionchange", trackSelection);
    node.addEventListener("scroll", onScroll, true);
    node.addEventListener("pointerdown", onPointerDown, true);
    node.addEventListener("focusin", restoreCaret);
    node.addEventListener("focusin", expand);
    node.addEventListener("mouseup", reapplyPending);
    node.addEventListener("click", swallowDragClick, true);
    node.addEventListener("click", expand, true);
    node.addEventListener("click", reapplyPending);
    node.addEventListener("beforeinput", clearPending, true);
    node.addEventListener("input", clearPending, true);
    node.addEventListener("input", trackSelection);
    node.addEventListener("keydown", onKeyDown, true);
    node.addEventListener("keyup", trackSelection);
    node.addEventListener("focusout", onFocusOut);
    return () => {
      clearPending();
      document.removeEventListener("selectionchange", trackSelection);
      node.removeEventListener("scroll", onScroll, true);
      node.removeEventListener("pointerdown", onPointerDown, true);
      node.removeEventListener("focusin", restoreCaret);
      node.removeEventListener("focusin", expand);
      node.removeEventListener("mouseup", reapplyPending);
      node.removeEventListener("click", swallowDragClick, true);
      node.removeEventListener("click", expand, true);
      node.removeEventListener("click", reapplyPending);
      node.removeEventListener("beforeinput", clearPending, true);
      node.removeEventListener("input", clearPending, true);
      node.removeEventListener("input", trackSelection);
      node.removeEventListener("keydown", onKeyDown, true);
      node.removeEventListener("keyup", trackSelection);
      node.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  // Page content clears the bar plus the tab bar; the open sheet covers the
  // page, so it reserves the tab bar only.
  useLayoutEffect(() => {
    const node = sheet.current!;
    const shell = node.closest<HTMLElement>(".shell");
    if (!shell) return;
    if (!narrow) {
      shell.style.removeProperty("--mobile-dock-height");
      return;
    }
    const measure = () => {
      const height = expanded ? 0 : Math.ceil(node.getBoundingClientRect().height);
      shell.style.setProperty(
        "--mobile-dock-height",
        `calc(${height}px + var(--mobile-tabbar-height))`,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => {
      observer.disconnect();
      shell.style.removeProperty("--mobile-dock-height");
    };
  }, [narrow, expanded]);

  // Folding the sheet dismisses the soft keyboard instead of leaving it over
  // the one-line bar, resets #prompt.scrollTop to 0 so the first line renders
  // cleanly, and remembers caret + scrollTop for the next time it opens.
  const wasOpen = useRef(open);
  useLayoutEffect(() => {
    const promptEl = sheet.current?.querySelector<HTMLElement>("#prompt");
    if (narrow && wasOpen.current && !open) {
      const nextScrollTop = promptEl?.textContent ? lastOpenScrollTop.current : 0;
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active.isContentEditable &&
        sheet.current!.contains(active)
      ) {
        const selection = getSelection();
        caret.current =
          selection?.rangeCount &&
          active.contains(selection.anchorNode) &&
          active.contains(selection.focusNode)
            ? selection.getRangeAt(0).cloneRange()
            : lastOpenCaret.current;
        active.blur();
      } else {
        caret.current = lastOpenCaret.current;
      }
      savedScrollTop.current = nextScrollTop;
      lastOpenCaret.current = null;
      lastOpenScrollTop.current = 0;
      if (promptEl) promptEl.scrollTop = 0;
    } else if (narrow && !open) {
      if (promptEl) promptEl.scrollTop = 0;
    } else if (narrow && !wasOpen.current && open) {
      if (savedScrollTop.current !== null && promptEl) {
        promptEl.scrollTop = savedScrollTop.current;
        lastOpenScrollTop.current = savedScrollTop.current;
      }
    } else if (!narrow) {
      caret.current = null;
      lastOpenCaret.current = null;
      savedScrollTop.current = null;
      lastOpenScrollTop.current = 0;
    }
    wasOpen.current = open;
  }, [narrow, open]);

  // Dragging the handle down moves the sheet with the finger (studio-mobile.css
  // reads data-drag and these properties); folding by drag goes through the
  // same path as a tap, so the draft, caret and keyboard behave the same.
  const collapse = () => {
    snapshotOpenScrollTop();
    latest.current.setExpanded(false);
  };
  const place = (offset: number, height: number) => {
    const node = dock.current!;
    node.style.setProperty("--composer-dock-drag", `${offset}px`);
    node.style.setProperty(
      "--composer-dock-fade",
      String(height > 0 ? Math.max(0, 1 - offset / height) : 1),
    );
  };
  const stopSettling = () => {
    settling.current?.();
    settling.current = null;
  };
  const resetDrag = () => {
    stopSettling();
    drag.current = null;
    const node = dock.current;
    if (!node) return;
    delete node.dataset.drag;
    node.style.removeProperty("--composer-dock-drag");
    node.style.removeProperty("--composer-dock-drag-height");
    node.style.removeProperty("--composer-dock-fade");
  };
  /** Eases the sheet back up, or on down off the screen and then folds it. */
  const settle = (to: "open" | "close", height: number) => {
    const node = dock.current!;
    const sheetNode = sheet.current!;
    node.dataset.drag = to === "open" ? "settle" : "dismiss";
    place(to === "open" ? 0 : height, height);
    const finish = () => {
      stopSettling();
      const current = latest.current;
      if (to === "close" && current.narrow && current.expanded) collapse();
      else resetDrag();
    };
    // Reduced motion removes the transition, and with it the transitionend.
    const duration =
      parseFloat(getComputedStyle(sheetNode).transitionDuration) * 1000;
    if (!(duration > 0)) {
      finish();
      return;
    }
    const end = (event: TransitionEvent) => {
      if (event.target === sheetNode && event.propertyName === "transform")
        finish();
    };
    const timer = window.setTimeout(finish, duration + 100);
    sheetNode.addEventListener("transitionend", end);
    settling.current = () => {
      clearTimeout(timer);
      sheetNode.removeEventListener("transitionend", end);
    };
  };
  const grab = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    const sheetNode = sheet.current!;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.isContentEditable && sheetNode.contains(active))
      event.preventDefault();
    // A sheet still easing up or down is caught where it is.
    const from = settling.current
      ? Math.max(
          0,
          new DOMMatrixReadOnly(getComputedStyle(sheetNode).transform).m42,
        )
      : 0;
    const height = sheetNode.getBoundingClientRect().height;
    const caught = from >= sheetDragSlop;
    if (caught) {
      stopSettling();
      dock.current!.dataset.drag = "drag";
      place(from, height);
    } else {
      resetDrag();
      dock.current!.dataset.drag = "hold";
    }
    dock.current!.style.setProperty("--composer-dock-drag-height", `${height}px`);
    drag.current = {
      pointer: event.pointerId,
      startY: event.clientY,
      from: caught ? from : 0,
      offset: caught ? from : 0,
      height,
      moved: caught,
      samples: [{ t: event.timeStamp, y: event.clientY }],
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const follow = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointer) return;
    const travel = event.clientY - current.startY;
    if (!current.moved) {
      // Until the finger has really moved this is still a tap.
      if (Math.abs(travel) < sheetDragSlop) return;
      current.moved = true;
      dock.current!.dataset.drag = "drag";
    }
    current.offset = Math.max(0, current.from + travel);
    current.samples.push({ t: event.timeStamp, y: event.clientY });
    while (
      current.samples.length > 2 &&
      event.timeStamp - current.samples[0].t > 150
    )
      current.samples.shift();
    place(current.offset, current.height);
  };
  const release = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointer) return;
    drag.current = null;
    // A tap: the click that follows folds the sheet as before.
    if (!current.moved) {
      resetDrag();
      return;
    }
    swallowClickUntil.current = performance.now() + 400;
    current.samples.push({ t: event.timeStamp, y: event.clientY });
    const to = sheetRelease({
      offset: current.offset,
      velocity: releaseVelocity(current.samples, event.timeStamp),
      height: current.height,
    });
    if (to === "open" && current.offset <= 0) resetDrag();
    else settle(to, current.height);
  };
  // The browser took the pointer (a system gesture, a lost capture): back up.
  const abandon = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointer) return;
    drag.current = null;
    if (current.moved && current.offset > 0) settle("open", current.height);
    else resetDrag();
  };
  useLayoutEffect(() => {
    if (!open) resetDrag();
  }, [open]);
  useEffect(() => stopSettling, []);

  return (
    <div
      className="composer-dock"
      data-narrow={narrow || undefined}
      data-expanded={String(open)}
      ref={dock}
    >
      {open && (
        <button
          type="button"
          className="composer-dock-backdrop"
          aria-label="收起创作框"
          tabIndex={-1}
          onPointerDown={snapshotOpenScrollTop}
          onClick={collapse}
        />
      )}
      <div className="composer-dock-sheet" ref={sheet}>
        {open && (
          <button
            type="button"
            className="composer-dock-handle"
            aria-label="收起创作框"
            onPointerDown={grab}
            onPointerMove={follow}
            onPointerUp={release}
            onPointerCancel={abandon}
            onLostPointerCapture={abandon}
            onClick={collapse}
          />
        )}
        {children}
      </div>
    </div>
  );
}
