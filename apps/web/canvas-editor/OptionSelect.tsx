import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { usePresence } from "../app/presence";
import { stepChoiceMenuFocus } from "./choice-menu-position";
import { Check, ChevronDown, type LucideIcon } from "lucide-react";
import type { SelectChoice } from "./composer-options";
import { resolveOptionMenuFloatingRect, type OptionMenuFloatingRect } from "./types";

export function OptionSelect<T extends string = string>({
  ariaLabel,
  value,
  options,
  onChange,
  icon: Icon,
  prefixLabel,
  active = false,
  disabled = false,
  direction = "down",
  variant = "chip",
}: {
  ariaLabel: string;
  value: T;
  options: readonly SelectChoice<T>[];
  onChange: (value: T) => void;
  icon?: LucideIcon;
  prefixLabel?: string;
  active?: boolean;
  disabled?: boolean;
  direction?: "down" | "up";
  variant?: "chip" | "field";
}) {
  const [position, setPosition] = useState<OptionMenuFloatingRect | null>(null);
  const { shown } = usePresence(position);
  const menuPosition = position ?? shown;
  const open = position !== null;
  const resolvedDir = menuPosition?.direction ?? direction;
  const listboxId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const keyboardOpen = useRef(false);

  useEffect(() => {
    if (disabled) setPosition(null);
  }, [disabled]);

  const measurePosition = useCallback(() => {
    const { top, bottom, left, width } = buttonRef.current!.getBoundingClientRect();
    return resolveOptionMenuFloatingRect({
      triggerRect: { top, bottom, left, width: variant === "chip" ? Math.max(width, 136) : width },
      windowWidth: window.innerWidth,
      windowHeight: window.innerHeight,
      preferredDirection: direction,
    });
  }, [direction, variant]);

  useLayoutEffect(() => {
    if (!open) return;
    // The top layer keeps composer and dialog transforms out of viewport coordinates.
    menuRef.current?.showPopover?.();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const updateFloatingPosition = () => {
      const next = measurePosition();
      setPosition(current => {
        if (!current || (current.top === next.top && current.bottom === next.bottom &&
          current.left === next.left && current.width === next.width && current.maxHeight === next.maxHeight)) return current;
        return next;
      });
    };
    const handlePointerDown = (event: PointerEvent) => {
      if (wrapRef.current?.contains(event.target as Node)) return;
      setPosition(null);
    };
    const handleScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      updateFloatingPosition();
    };
    const trigger = buttonRef.current!;
    const ancestors: HTMLElement[] = [];
    for (let node: HTMLElement | null = trigger; node; node = node.parentElement) ancestors.push(node);
    let frame = 0;
    const followMovement = () => {
      cancelAnimationFrame(frame);
      updateFloatingPosition();
      if (ancestors.some(node => node.getAnimations().some(animation =>
        animation.playState === "running" && animation.effect?.getTiming().iterations !== Infinity,
      ))) frame = requestAnimationFrame(followMovement);
    };
    const onMotionStart = (event: Event) => {
      if (event.target instanceof Element && event.target.contains(trigger)) followMovement();
    };
    const observer = new ResizeObserver(updateFloatingPosition);
    const movement = new MutationObserver(followMovement);
    for (const node of ancestors) {
      observer.observe(node);
      movement.observe(node, { attributes: true, attributeFilter: ["style", "class"] });
    }
    document.addEventListener("transitionrun", onMotionStart, true);
    document.addEventListener("animationstart", onMotionStart, true);
    document.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("resize", updateFloatingPosition);
    window.addEventListener("scroll", handleScroll, true);
    const menu = menuRef.current;
    if (keyboardOpen.current) {
      (
        menu?.querySelector<HTMLButtonElement>(
          '[aria-selected="true"]:not(:disabled)',
        ) ??
        menu?.querySelector<HTMLButtonElement>('[role="option"]:not(:disabled)') ??
        menu
      )?.focus();
    } else {
      menu?.focus({ preventScroll: true });
    }
    return () => {
      cancelAnimationFrame(frame);
      movement.disconnect();
      observer.disconnect();
      document.removeEventListener("transitionrun", onMotionStart, true);
      document.removeEventListener("animationstart", onMotionStart, true);
      document.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("resize", updateFloatingPosition);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [open, measurePosition]);

  const handleBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const nextFocused = event.relatedTarget as Node | null;
    if (nextFocused && event.currentTarget.contains(nextFocused)) {
      return;
    }
    setPosition(null);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!open) {
      if (
        event.target === buttonRef.current &&
        (event.key === "ArrowDown" || event.key === "ArrowUp")
      ) {
        event.preventDefault();
        event.stopPropagation();
        keyboardOpen.current = true;
        setPosition(measurePosition());
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setPosition(null);
      buttonRef.current?.focus();
      return;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      const items = [
        ...(menuRef.current?.querySelectorAll<HTMLButtonElement>(
          '[role="option"]:not(:disabled)',
        ) || []),
      ];
      if (!items.length) return;
      const current = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = stepChoiceMenuFocus(items, current, event.key);
      items[next]?.focus();
    }
  };

  const toggleMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    keyboardOpen.current = event.detail === 0;
    if (open) setPosition(null);
    else setPosition(measurePosition());
  };

  const selected = options.find((opt) => opt.value === value);
  const displayLabel = selected?.label ?? (value || "不限定");
  const triggerAriaLabel = `${ariaLabel}：${displayLabel}`;

  const menuClass = [
    "cv-menu",
    "fm-option-menu",
    "fm-option-fixed",
    "fm-canvas-menu-motion",
    "fm-choice-menu",
    resolvedDir === "up" ? "fm-option-up" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={wrapRef}
      className={
        "fm-option-wrap" + (variant === "field" ? " fm-option-field-wrap" : "")
      }
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    >
      {variant === "field" ? (
        <button
          ref={buttonRef}
          type="button"
          className={"fm-cine-trigger" + (open ? " open" : "")}
          data-filled={active ? "true" : "false"}
          data-choice-direction={resolvedDir}
          aria-label={triggerAriaLabel}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          tabIndex={open ? -1 : undefined}
          disabled={disabled}
          onClick={toggleMenu}
        >
          {prefixLabel && <span className="fm-cine-label">{prefixLabel}</span>}
          <span className="fm-cine-val">{displayLabel}</span>
          <ChevronDown size={12} className="fm-ui-chevron fm-choice-chevron" />
        </button>
      ) : (
        <button
          ref={buttonRef}
          type="button"
          className={"fm-ui-chip fm-choice-trigger fm-choice-trigger-chip" + (active || open ? " active" : "")}
          data-choice-direction={resolvedDir}
          aria-label={triggerAriaLabel}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          tabIndex={open ? -1 : undefined}
          disabled={disabled}
          onClick={toggleMenu}
        >
          {Icon && <Icon size={14} />}
          <span>{displayLabel}</span>
          <ChevronDown size={13} className="fm-ui-chevron fm-choice-chevron" />
        </button>
      )}
      {menuPosition && (
        <div
          id={listboxId}
          ref={menuRef}
          popover="manual"
          style={{
            "--option-left": `${menuPosition.left}px`,
            "--option-edge": `${menuPosition.top ?? menuPosition.bottom}px`,
            "--option-width": `${menuPosition.width}px`,
            maxHeight: menuPosition.maxHeight,
          } as React.CSSProperties}
          inert={!open}
          aria-hidden={!open || undefined}
          data-leaving={!open || undefined}
          data-choice-direction={resolvedDir}
          className={menuClass}
          role="listbox"
          aria-label={ariaLabel}
          tabIndex={-1}
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value || "__empty__"}
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={opt.disabled}
                title={opt.title}
                tabIndex={-1}
                onClick={() => {
                  onChange(opt.value);
                  setPosition(null);
                  buttonRef.current?.focus();
                }}
              >
                <span>{opt.label}</span>
                {isSelected && <Check size={14} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function SegmentedOptions<T extends string = string>({
  ariaLabel,
  value,
  options,
  onChange,
  disabled = false,
}: {
  ariaLabel: string;
  value: T;
  options: readonly SelectChoice<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="fm-grid-seg" role="group" aria-label={ariaLabel}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          aria-pressed={opt.value === value}
          disabled={disabled || opt.disabled}
          title={opt.title}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
