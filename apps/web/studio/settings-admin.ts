import type { ReactNode } from "react";

export type AdminRequest = (
  path: string,
  body?: object,
  method?: string,
) => Promise<unknown>;

export type AdminSave = {
  request: AdminRequest;
  refresh: () => Promise<void>;
  notify: (message: string) => void;
};

export type SettingsDialogPresentation = "invite-sheet" | "account-sheet";

export type AdminOpen = (
  body: ReactNode,
  opener: HTMLElement,
  presentation?: SettingsDialogPresentation,
) => void;
export type ConfirmOptions = {
  /** The action on the confirm button, e.g. "删除成员". Defaults to "确定". */
  confirmLabel?: string;
  /** Destructive actions get a red button and start focus on 取消. */
  tone?: "danger";
};
export type AdminConfirm = (
  title: string,
  summary: string,
  run: () => Promise<void>,
  opener: HTMLElement,
  options?: ConfirmOptions,
) => void;
