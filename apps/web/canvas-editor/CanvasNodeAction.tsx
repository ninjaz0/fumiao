import { useRef, useState } from "react";
import type {
  MenuEntry,
  CanvasActionTarget,
} from "@fumiao/plugin-sdk/contributions";
import { PluginActionForm } from "../studio/PluginActionForm";
import { Modal } from "./CanvasDialog";
import { api } from "./api";

export function CanvasNodeAction({
  entry,
  project,
  node,
  flush,
  close,
  done,
}: {
  entry: MenuEntry;
  project: string;
  node: string;
  flush: () => Promise<number>;
  close: () => void;
  done: (notice: string) => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const pending = useRef<{
    input: string;
    requestId: string;
    target: CanvasActionTarget;
  } | null>(null);
  const running = useRef(false);
  async function submit(values: Record<string, string>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const input = JSON.stringify(values);
      if (pending.current?.input !== input) {
        const revision = await flush();
        pending.current = {
          input,
          requestId: crypto.randomUUID(),
          target: { project, node, expected_revision: revision },
        };
      }
      const { requestId, target } = pending.current;
      const result = await api<{ notice: string }>(
        `/api/plugins/${entry.plugin}/actions/${entry.id}`,
        { requestId, target, version: entry.version, values },
      );
      done(result.notice);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  const dismiss = () => {
    if (!running.current) close();
  };
  return (
    <Modal title={entry.title} onClose={dismiss}>
      <PluginActionForm
        entry={entry}
        busy={busy}
        error={error}
        submit={submit}
        close={dismiss}
      />
    </Modal>
  );
}
