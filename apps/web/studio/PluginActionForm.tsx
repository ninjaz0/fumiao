import type { ReactNode } from "react";
import type { MenuEntry } from "@fumiao/plugin-sdk/contributions";

export function PluginActionForm({
  entry,
  busy,
  heading,
  error,
  submit,
  close,
}: {
  entry: MenuEntry;
  busy: boolean;
  heading?: ReactNode;
  error?: string;
  submit: (values: Record<string, string>) => Promise<void>;
  close: () => void;
}) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        const data = new FormData(event.currentTarget);
        void submit(
          Object.fromEntries(
            (entry.fields ?? []).map((f) => [
              f.name,
              String(data.get(f.name) ?? ""),
            ]),
          ),
        );
      }}
    >
      {heading}
      {entry.fields?.map((field) => (
        <label key={field.name}>
          {field.label}
          <input name={field.name} required={field.required} maxLength={300} />
        </label>
      ))}
      {error && <p role="alert">{error}</p>}
      <div className="buttons">
        <button className="primary" disabled={busy}>
          执行
        </button>
        <button type="button" className="ghost" onClick={close}>
          取消
        </button>
      </div>
    </form>
  );
}
