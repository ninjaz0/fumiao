import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, Grid2X2 } from "lucide-react";
import { maxCanvasGridAxis } from "@fumiao/plugin-sdk/canvas-grid";

const presets = [2, 3, 4, 5];
const axes = Array.from({ length: maxCanvasGridAxis }, (_, i) => i + 1);

export function GridSplitMenu({
  disabled,
  choose,
}: {
  disabled?: string;
  choose: (rows: number, cols: number) => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const leaveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [opened, setOpened] = useState(false);
  const [hover, setHover] = useState<{ rows: number; cols: number }>();
  const host = trigger.current?.closest(".canvas-workspace");
  function cancelLeave() {
    clearTimeout(leaveTimer.current);
  }
  function close() {
    cancelLeave();
    setOpened(false);
    setHover(undefined);
  }
  function leave() {
    cancelLeave();
    leaveTimer.current = setTimeout(close, 160);
  }
  function open() {
    cancelLeave();
    setOpened(true);
  }
  useEffect(() => cancelLeave, []);
  useLayoutEffect(() => {
    if (!opened || !trigger.current || !panel.current) return;
    const anchor = trigger.current,
      popup = panel.current;
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const parent = anchor.parentElement!.getBoundingClientRect();
      const right = parent.right + 4;
      const preferred =
        right + popup.offsetWidth + 4 <= innerWidth
          ? right
          : parent.left - popup.offsetWidth - 4;
      popup.style.left =
        Math.max(4, Math.min(innerWidth - popup.offsetWidth - 4, preferred)) +
        "px";
      popup.style.top =
        Math.max(4, Math.min(innerHeight - popup.offsetHeight - 4, rect.top)) +
        "px";
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(popup);
    observer.observe(anchor);
    const movement = new MutationObserver(position);
    const workspace = anchor.closest(".canvas-workspace");
    if (workspace) movement.observe(workspace, { attributes: true, attributeFilter: ["style"] });
    movement.observe(anchor.parentElement!, { attributes: true, attributeFilter: ["style"] });
    window.addEventListener("resize", position);
    document.addEventListener("scroll", position, true);
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close();
      anchor.focus();
    };
    document.addEventListener("keydown", escape, true);
    return () => {
      movement.disconnect();
      observer.disconnect();
      window.removeEventListener("resize", position);
      document.removeEventListener("scroll", position, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [opened]);
  function select(rows: number, cols: number) {
    close();
    choose(rows, cols);
  }
  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-label="宫格切分"
        aria-haspopup="menu"
        aria-controls={opened ? id : undefined}
        aria-expanded={opened}
        disabled={!!disabled}
        title={disabled}
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse" && !disabled) open();
        }}
        onPointerLeave={leave}
        onClick={open}
        onKeyDown={(e) => {
          if (!["ArrowRight", "ArrowDown", "Enter", " "].includes(e.key))
            return;
          e.preventDefault();
          e.stopPropagation();
          open();
          requestAnimationFrame(() =>
            panel.current?.querySelector("button")?.focus(),
          );
        }}
      >
        <Grid2X2 size={15} />
        <span>宫格切分</span>
        <ChevronRight className="wb-grid-chevron" size={13} />
      </button>
      {opened &&
        host &&
        createPortal(
          <div
            ref={panel}
            id={id}
            role="menu"
            aria-label="宫格切分"
            className="cv-menu wb-grid-split-menu"
            onPointerEnter={cancelLeave}
            onPointerLeave={leave}
            onKeyDown={(e) => {
              if (
                e.key === "ArrowLeft" &&
                (e.target as HTMLElement).closest(".wb-split-presets")
              ) {
                e.preventDefault();
                e.stopPropagation();
                close();
                trigger.current?.focus();
              }
            }}
          >
            <div className="wb-split-presets">
              {presets.map((n) => (
                <button
                  type="button"
                  key={n}
                  aria-label={n + " × " + n}
                  onClick={() => select(n, n)}
                >
                  {n}×{n}
                </button>
              ))}
            </div>
            <div className="wb-split-caption">
              自定义宫格
              {hover && (
                <span>
                  {hover.cols} × {hover.rows}
                </span>
              )}
            </div>
            <div
              className="wb-split-matrix"
              onPointerLeave={() => setHover(undefined)}
            >
              {axes.flatMap((rows) =>
                axes.map((cols) => (
                  <button
                    type="button"
                    key={rows + "-" + cols}
                    aria-label={"自定义宫格 " + cols + " × " + rows}
                    data-cell={(rows - 1) * maxCanvasGridAxis + cols - 1}
                    data-highlight={
                      (hover && rows <= hover.rows && cols <= hover.cols) ||
                      undefined
                    }
                    onPointerEnter={() => setHover({ rows, cols })}
                    onFocus={() => setHover({ rows, cols })}
                    onKeyDown={(e) => {
                      const dir = {
                        ArrowLeft: [0, -1],
                        ArrowRight: [0, 1],
                        ArrowUp: [-1, 0],
                        ArrowDown: [1, 0],
                      }[e.key];
                      if (!dir) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const r = Math.min(
                        maxCanvasGridAxis,
                        Math.max(1, rows + dir[0]),
                      );
                      const c = Math.min(
                        maxCanvasGridAxis,
                        Math.max(1, cols + dir[1]),
                      );
                      panel.current
                        ?.querySelector<HTMLButtonElement>(
                          '[data-cell="' +
                            ((r - 1) * maxCanvasGridAxis + c - 1) +
                            '"]',
                        )
                        ?.focus();
                    }}
                    onClick={() => select(rows, cols)}
                  />
                )),
              )}
            </div>
          </div>,
          host,
        )}
    </>
  );
}
