import { useEffect, useState } from "react";
import { api } from "./api";

type Item = { key: string } & (
  | { kind: "schedule"; id: string; interval: number }
  | { kind: "data"; workspace: string | null; revision: string; bytes: number }
);
type Entry = { item: Item; space: string };
export function PluginCapacity({
  plugin,
  workspace,
  onClean,
}: {
  plugin: string;
  workspace: number;
  onClean: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false),
    [offset, setOffset] = useState(0),
    [refresh, setRefresh] = useState(0);
  const [list, setList] = useState<{ items: Entry[]; more: boolean }>();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const path = "/api/admin/plugins/" + plugin + "/capacity";
  useEffect(() => {
    if (!open) return;
    let live = true;
    setList(undefined);
    setError("");
    void api<{ items: Entry[]; more: boolean }>(
      String(workspace),
      path + "?offset=" + offset,
    )
      .then((result) => {
        if (live) setList(result);
      })
      .catch((e: Error) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [open, path, workspace, offset, refresh]);
  async function clean({ item, space }: Entry) {
    const verb = item.kind === "schedule" ? "取消定时任务" : "删除数据键";
    if (!window.confirm(verb + "「" + item.key + "」（" + space + "）？"))
      return;
    setBusy(true);
    setError("");
    try {
      const selection =
        item.kind === "schedule"
          ? { kind: item.kind, id: item.id }
          : {
              kind: item.kind,
              key: item.key,
              workspace: item.workspace,
              revision: item.revision,
            };
      await api(String(workspace), path + "/clean", selection);
      setOffset(0);
      setRefresh((n) => n + 1);
      await onClean();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="plugin-drawer-card">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        管理插件数据与定时任务
      </button>
      {open && (
        <>
          {error && <p role="alert">{error}</p>}
          {list?.items.map((entry) => (
            <div
              className="plugin-inline"
              key={JSON.stringify([
                entry.item.kind,
                entry.item.kind === "data"
                  ? entry.item.workspace
                  : entry.item.id,
                entry.item.key,
              ])}
            >
              <span>
                {entry.space} · {entry.item.key} ·{" "}
                {entry.item.kind === "schedule"
                  ? entry.item.interval + " 秒"
                  : entry.item.bytes + " 字节"}
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void clean(entry)}
              >
                {entry.item.kind === "schedule" ? "取消定时任务" : "删除数据键"}
              </button>
            </div>
          ))}
          {list && !list.items.length && <p>当前页没有条目</p>}
          {offset > 0 && (
            <button
              type="button"
              onClick={() => setOffset(Math.max(0, offset - 30))}
            >
              上一页
            </button>
          )}
          {list?.more && (
            <button type="button" onClick={() => setOffset(offset + 30)}>
              下一页
            </button>
          )}
          {!list && !error && <p role="status">正在读取…</p>}
          {error && (
            <button type="button" onClick={() => setRefresh((n) => n + 1)}>
              刷新条目
            </button>
          )}
        </>
      )}
    </section>
  );
}
