"use client";

import { useEffect, useRef, useState } from "react";
import type { NotificationPage } from "@fumiao/plugin-sdk/notifications.js";
import { api } from "./api";
import styles from "./Notifications.module.css";

export function Notifications({
  workspace,
  latest,
  unread,
  refresh,
}: {
  workspace: number;
  latest?: number;
  unread?: number;
  refresh: () => Promise<unknown>;
}) {
  const [cursors, setCursors] = useState<(number | null)[]>([null]);
  const before = cursors.at(-1);
  const [page, setPage] = useState<NotificationPage>();
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [retry, setRetry] = useState(0);
  const [reading, setReading] = useState<number>();
  const scope = String(workspace);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    let current = true;
    setError("");
    void api<NotificationPage>(
      scope,
      "/api/notifications" + (before ? "?before=" + before : ""),
    )
      .then((result) => {
        if (current) setPage(result);
      })
      .catch((e: Error) => {
        if (current) {
          setPage(undefined);
          setError(e.message);
        }
      });
    return () => {
      current = false;
    };
  }, [scope, before, latest, unread, retry]);

  function navigate(next: (number | null)[]) {
    setPage(undefined);
    setActionError("");
    setCursors(next);
  }
  async function markRead(id: number) {
    setReading(id);
    setActionError("");
    try {
      await api(scope, "/api/notifications/" + id + "/read", {});
      if (!active.current) return;
      setPage(
        (current) =>
          current && {
            ...current,
            items: current.items.map((item) =>
              item.id === id ? { ...item, read: true } : item,
            ),
          },
      );
      setRetry((n) => n + 1);
      await refresh();
    } catch (e) {
      if (active.current) setActionError((e as Error).message);
    } finally {
      if (active.current) setReading(undefined);
    }
  }
  return (
    <section className={styles.inbox} aria-label="站内通知">
      <h1>通知</h1>
      {error && (
        <p role="alert">
          {error}{" "}
          <button
            className="quiet-button"
            onClick={() => setRetry((n) => n + 1)}
          >
            重试
          </button>
        </p>
      )}
      {actionError && <p role="alert">{actionError}</p>}
      {!page && !error && <p role="status">正在读取通知…</p>}
      {page &&
        (page.items.length ? (
          <ul>
            {page.items.map((item) => (
              <li key={item.id}>
                <div className={styles.details}>
                  <span>{item.source}</span>
                  <time dateTime={item.created}>
                    {new Date(item.created).toLocaleString("zh-CN")}
                  </time>
                </div>
                <h2>{item.title}</h2>
                <p>{item.message}</p>
                {item.read ? (
                  <small>已读</small>
                ) : (
                  <button
                    className="quiet-button"
                    disabled={reading !== undefined}
                    onClick={() => void markRead(item.id)}
                  >
                    标为已读
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p>当前工作区暂无通知</p>
        ))}
      <div className={styles.paging}>
        {cursors.length > 1 && (
          <button
            className="quiet-button"
            onClick={() => navigate(cursors.slice(0, -1))}
          >
            上一页
          </button>
        )}
        {page?.next && (
          <button
            className="quiet-button"
            onClick={() => navigate([...cursors, page.next])}
          >
            下一页
          </button>
        )}
      </div>
    </section>
  );
}
