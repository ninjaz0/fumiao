import { createContext, use, useEffect, useState, type ReactNode } from "react";
import type { Job } from "./state";

const ElapsedSeconds = createContext(0);

export function JobClock({ receivedAt, running, children }: {
  receivedAt: number;
  running: boolean;
  children: ReactNode;
}) {
  const [now, setNow] = useState(receivedAt);
  useEffect(() => {
    if (!running) return;
    const tick = () => {
      if (!document.hidden) setNow(Date.now());
    };
    tick();
    const interval = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [running]);
  const seconds = Math.max(0, (now - receivedAt) / 1000);
  return <ElapsedSeconds.Provider value={seconds}>{children}</ElapsedSeconds.Provider>;
}

// Completed cards in a long history never need another clock tick.
export function useJobElapsed(job: Job) {
  return job.status === "queued" || job.status === "running" ? use(ElapsedSeconds) : 0;
}
