import type { MenuEntry } from "@fumiao/plugin-sdk/contributions";
import {
  createContext,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { Download, Favorite, ReferenceMedia } from "./AssetMedia";
import { motionMs } from "../app/motion";
import { Icon } from "./Icon";
import { isOwner } from "./Library";
import { PREVIEW_LABELS, assetMetadataItems } from "./media-metadata";
import type { ConfirmOptions, SettingsDialogPresentation } from "./settings-admin";
import {
  assetDownloadFilename,
  type Asset,
  type StudioState,
} from "./state";

export type DialogContent =
  | {
      kind: "plugin-action";
      entry: MenuEntry;
      run: (values: Record<string, string>) => Promise<void>;
    }
  | {
      kind: "preview";
      id: string;
      mediaKind: Asset["kind"];
      manage?: boolean;
    }
  | {
      kind: "settings";
      body: ReactNode;
      version: number;
      presentation?: SettingsDialogPresentation;
    }
  | (ConfirmOptions & {
      kind: "confirm";
      title: string;
      summary: string;
      run: () => Promise<void>;
      onCancel?: () => void;
    });
export type AssetDialogState = {
  content: DialogContent;
  opener: HTMLElement | null;
  adminOnly?: boolean;
};

// A contributed settings confirmation uses the same dismissal lock as native
// Studio confirmations. The action itself may still replace the dialog on success.
export const SettingsDialogPending = createContext<(pending: boolean) => void>(() => {});

export function openDialogFor(element: HTMLElement) {
  const dialog = element.closest("dialog");
  return dialog?.open ? dialog : null;
}

function onBackdrop(event: PointerEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false;
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
  return event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom;
}

function stopDialogMedia(container: ParentNode | null) {
  if (!container) return;
  for (const media of container.querySelectorAll<HTMLMediaElement>(
    "video, audio",
  )) {
    media.pause();
    try {
      media.currentTime = 0;
    } catch {
      // Ignore when media is not seekable yet.
    }
  }
}

function PreviewMedia({
  id,
  mediaKind,
}: {
  id: string;
  mediaKind: Asset["kind"];
}) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = host.current;
    return () => stopDialogMedia(element);
  }, []);
  return (
    <div className="h3-media-preview" ref={host}>
      <ReferenceMedia id={id} kind={mediaKind} controls />
    </div>
  );
}

export function AssetDialog({
  dialog,
  admin,
  onClose,
  notify,
  state,
  onFavorite,
  onUse,
  onDelete,
}: {
  dialog: AssetDialogState | null;
  admin: boolean;
  onClose: () => void;
  notify: (message: string) => void;
  state: StudioState | null;
  onFavorite?: (key: string, saved: boolean, reportError: (message: string) => void) => void;
  onUse?: (id: string) => string | null | undefined;
  onDelete?: (id: string, button: HTMLButtonElement) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const outsidePointer = useRef<number | null>(null);
  const closeFrame = useRef(0);
  const shownDialog = useRef(dialog);
  const confirmationPending = useRef(false);
  const restoreOpenerFocus = useRef(true);
  const [previous, setPrevious] = useState<AssetDialogState | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [dialogError, setDialogError] = useState("");
  const retained = dialog || previous;
  const content = retained?.adminOnly && !admin ? undefined : retained?.content;
  const previewAsset =
    content?.kind === "preview"
      ? state?.assets.find((item) => item.id === content.id)
      : undefined;
  const previewLabel =
    content?.kind === "preview"
      ? PREVIEW_LABELS[previewAsset?.kind ?? content.mediaKind ?? "ref"]
      : undefined;

  useLayoutEffect(() => {
    if (!admin) setPrevious((value) => (value?.adminOnly ? null : value));
  }, [admin]);

  useLayoutEffect(() => {
    const element = ref.current;
    const closingPreview = !dialog && shownDialog.current?.content.kind === "preview";
    let releasePreview: number | undefined;
    shownDialog.current = dialog;
    confirmationPending.current = false;
    if (dialog) {
      setPrevious(dialog);
      setConfirming(false);
      setDialogError("");
      if (!element!.open) element!.showModal();
      // This also applies when a confirmation replaces an open preview.
      if (dialog.content.kind === "confirm") {
        element!
          .querySelector<HTMLElement>(
            dialog.content.tone === "danger" ? "#back" : "#confirm",
          )
          ?.focus({ preventScroll: true });
      } else if (!element!.contains(document.activeElement)) {
        element!
          .querySelector<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), [href], [tabindex="0"]',
          )
          ?.focus({ preventScroll: true });
      }
    } else {
      stopDialogMedia(element);
      if (element!.open) element!.close();
      // A finished confirmation leaves its buttons busy while it fades out; re-enable
      // them once it is gone, so the next one can start on 取消.
      setConfirming(false);
      if (closingPreview)
        releasePreview = window.setTimeout(() => setPrevious(null), motionMs("--motion-exit"));
    }
    return () => {
      clearTimeout(releasePreview);
      cancelAnimationFrame(closeFrame.current);
      if (dialog?.content.kind === "preview") stopDialogMedia(element);
    };
  }, [dialog]);

  function closeDialog() {
    if (confirmationPending.current) return;
    stopDialogMedia(ref.current);
    ref.current?.close();
  }

  function dismiss() {
    if (confirmationPending.current) return;
    if (content?.kind === "confirm" && content.onCancel) content.onCancel();
    else closeDialog();
  }

  async function confirm(values: Record<string, string> = {}) {
    if (
      !dialog ||
      (content?.kind !== "confirm" && content?.kind !== "plugin-action") ||
      confirmationPending.current
    )
      return;
    confirmationPending.current = true;
    setConfirming(true);
    setDialogError("");
    try {
      await content.run(values);
      if (shownDialog.current === dialog) {
        confirmationPending.current = false;
        closeDialog();
      }
    } catch (error) {
      const message = (error as Error).message;
      if (shownDialog.current === dialog) {
        confirmationPending.current = false;
        setConfirming(false);
        setDialogError(message);
      } else notify(message);
    }
  }

  return (
    <dialog
      id="modal"
      closedby="any"
      data-motion-exit=""
      aria-label={previewLabel}
      aria-labelledby={
        content && content.kind !== "preview" ? "modal-heading" : undefined
      }
      className={
        content?.kind === "settings" && content.presentation === "invite-sheet"
          ? "ledger-invite-sheet"
          : content?.kind === "settings" &&
              content.presentation === "account-sheet"
            ? "console-account-sheet"
            : content?.kind === "preview"
              ? "asset-preview-modal"
              : undefined
      }
      ref={ref}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        dismiss();
      }}
      onClose={(event) => {
        if (event.currentTarget.open) return;
        stopDialogMedia(ref.current);
        const shouldRestoreFocus = restoreOpenerFocus.current;
        restoreOpenerFocus.current = true;
        closeFrame.current = requestAnimationFrame(() => {
          if (ref.current?.open) return;
          if (shouldRestoreFocus) {
            const opener = dialog?.opener;
            const visible = (element: HTMLElement | null | undefined) =>
              element?.isConnected &&
              !element.closest("[inert]") &&
              element.getClientRects().length > 0
                ? element
                : null;
            const target =
              visible(opener) ??
              visible(
                document.querySelector<HTMLElement>(".mobile-workspace-switch"),
              ) ??
              visible(document.querySelector<HTMLElement>(".workspace-switch"));
            target?.focus({ preventScroll: true });
          }
          onClose();
        });
      }}
      onPointerDown={(event) => {
        if ("closedBy" in event.currentTarget) return;
        outsidePointer.current = event.button === 0 && onBackdrop(event) ? event.pointerId : null;
      }}
      onPointerCancel={() => { outsidePointer.current = null; }}
      onPointerUp={(event) => {
        if (outsidePointer.current !== event.pointerId) return;
        outsidePointer.current = null;
        if (onBackdrop(event)) dismiss();
      }}
    >
      <div id="dialog-body">
        {content?.kind === "settings" && (
          <SettingsDialogPending.Provider key={content.version} value={pending => {
            if (shownDialog.current === dialog) {
              confirmationPending.current = pending;
              setConfirming(pending);
            }
          }}>
            {content.body}
          </SettingsDialogPending.Provider>
        )}
        {content?.kind === "preview" &&
          (() => {
            const { id, mediaKind, manage } = content;
            const asset = state?.assets.find((item) => item.id === id);
            const effectiveKind = asset?.kind ?? mediaKind;
            const meta = assetMetadataItems(asset, effectiveKind);
            const key = "asset:" + id;
            const saved = !!state?.favorites.includes(key);
            const canManage = !!(manage && state && asset);
            const canDelete = !!(canManage && isOwner(state, asset));
            return (
              <div className={`preview-dialog${canManage ? " is-managed" : ""}`}>
                {(canManage || meta.length > 0) && (
                  <div className="preview-dialog-head">
                    <strong className="preview-dialog-title">
                      {PREVIEW_LABELS[effectiveKind ?? "ref"]}
                    </strong>
                    {meta.length > 0 && (
                      <div className="metadata preview-dialog-meta">
                        {meta.map((item) => (
                          <span key={item}>{item}</span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <PreviewMedia key={id} id={id} mediaKind={effectiveKind} />
                {dialogError && (
                  <p role="alert" className="dialog-error danger">
                    {dialogError}
                  </p>
                )}
                <div className="preview-dialog-actions">
                  {canManage && (
                    <>
                      {onUse && (
                        <button
                          type="button"
                          className="primary preview-use-button"
                          data-act="use"
                          data-key={id}
                          onClick={() => {
                            const result = onUse(id);
                            if (result === null) {
                              restoreOpenerFocus.current = false;
                              closeDialog();
                            } else if (result) {
                              setDialogError(result);
                            }
                          }}
                        >
                          <Icon name="plus" />
                          用作参考
                        </button>
                      )}
                      {onFavorite && (
                        <Favorite
                          id={key}
                          saved={saved}
                          change={(key, next) => {
                            setDialogError("");
                            onFavorite(key, next, (message) => {
                              if (shownDialog.current === dialog && ref.current?.open) setDialogError(message);
                              else notify(message);
                            });
                          }}
                          detail
                        />
                      )}
                      <Download
                        id={id}
                        filename={assetDownloadFilename(asset)}
                        detail
                      />
                      {canDelete && onDelete && (
                        <button
                          type="button"
                          className="quiet-button danger preview-delete-button"
                          data-act="delete-asset"
                          data-key={id}
                          onClick={(event) => onDelete(id, event.currentTarget)}
                        >
                          <Icon name="trash" />
                          删除
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    className="quiet-button preview-close-button"
                    data-act="close"
                    onClick={closeDialog}
                  >
                    关闭
                  </button>
                </div>
              </div>
            );
          })()}
        {content?.kind === "plugin-action" && (
          <form
            key={content.entry.plugin + "/" + content.entry.id}
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              void confirm(
                Object.fromEntries(
                  (content.entry.fields ?? []).map((f) => [
                    f.name,
                    String(data.get(f.name) ?? ""),
                  ]),
                ),
              );
            }}
          >
            <h2 id="modal-heading">{content.entry.title}</h2>
            {content.entry.fields?.map((field) => (
              <label key={field.name} className="formlabel">
                {field.label}
                <input
                  name={field.name}
                  disabled={confirming}
                  required={field.required}
                  maxLength={300}
                />
              </label>
            ))}
            {dialogError && <p role="alert" className="dialog-error danger">{dialogError}</p>}
            <div className="buttons">
              <button
                type="button"
                className="ghost"
                disabled={confirming}
                onClick={closeDialog}
              >
                取消
              </button>
              <button className="primary" disabled={confirming} aria-label="执行" aria-busy={confirming}>
                <span className="fm-swap" data-busy={confirming}>
                  <span>执行</span>
                  <span aria-hidden="true">处理中…</span>
                </span>
              </button>
            </div>
          </form>
        )}
        {content?.kind === "confirm" && (
          <>
            <h2 id="modal-heading">{content.title}</h2>
            <p>{content.summary}</p>
            {dialogError && (
              <p role="alert" className="dialog-error danger">
                {dialogError}
              </p>
            )}
            <div className="buttons">
              <button
                id="back"
                className="ghost"
                disabled={confirming}
                onClick={dismiss}
              >
                取消
              </button>
              <button
                id="confirm"
                className={content.tone === "danger" ? "primary danger" : "primary"}
                disabled={confirming}
                aria-label={content.confirmLabel ?? "确定"}
                aria-busy={confirming}
                onClick={() => void confirm()}
              >
                <span className="fm-swap" data-busy={confirming}>
                  <span>{content.confirmLabel ?? "确定"}</span>
                  <span aria-hidden="true">
                    {content.tone === "danger"
                      ? "正在" + (content.confirmLabel ?? "处理") + "…"
                      : "处理中…"}
                  </span>
                </span>
              </button>
            </div>
          </>
        )}
      </div>
      <button
        id="close-modal"
        type="button"
        aria-label="关闭对话框"
        disabled={confirming}
        onClick={dismiss}
      >
        <Icon name="close" />
      </button>
    </dialog>
  );
}
