import { useContext, useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { X } from "lucide-react";
import { useDialogExit } from "../app/dialog-motion";
import { DismissModal } from "./dismiss-modal";

export function DismissButton({
  onClick,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  const dismiss = useContext(DismissModal);
  return (
    <button
      type="button"
      {...props}
      onClick={(event) => (dismiss ? dismiss() : onClick?.(event))}
    />
  );
}
export function CanvasModal({
  title,
  children,
  onClose,
  onDismiss,
  wide = false,
  onCanvas = false,
  suspended = false,
  locked = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  onDismiss?: () => void;
  wide?: boolean;
  onCanvas?: boolean;
  suspended?: boolean;
  /** Work in flight: X, Escape and the backdrop leave it open. */
  locked?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { dismiss, kept } = useDialogExit(ref, onClose, { locked, onDismiss });
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (suspended) dialog.close();
    else if (!dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
  }, [suspended, kept]);
  return (
    <dialog
      ref={ref}
      data-motion-exit=""
      className={"cv-dialog " + (wide ? "wide " : "") + (onCanvas ? "wb-oncanvas" : "")}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        dismiss();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !locked) {
          const r = ref.current!.getBoundingClientRect();
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            dismiss();
        }
      }}
      aria-label={title}
    >
      <div className="dialog-head">
        <h2>{title}</h2>
        <button type="button" className="icon-button " title="关闭" aria-label="关闭" disabled={locked} onClick={dismiss}>
          <X size={18} />
        </button>
      </div>
      <DismissModal.Provider value={dismiss}>{children}</DismissModal.Provider>
    </dialog>
  );
}
