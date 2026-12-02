import { useEffect, useState } from "react";
import { ApiError } from "../workspace-api";
import { api } from "./api";
import type { MediaQuote } from "../studio/state";

type Quote = {
  authorization?: MediaQuote;
  error?: string;
  retryable?: boolean;
};
export type CanvasQuoteItem = {
  kind: string;
  model: string;
  params: Record<string, unknown>;
  refs: string[];
  canvas_tail?: { project: string; parent: string };
  count: number;
};

export function useMediaQuotes(
  items: CanvasQuoteItem[] | null,
  workspace: number,
  revision: number,
  parentRun?: { id: number; status: string; result: string | null },
) {
  const [attempt, setAttempt] = useState(0);
  const request = items?.length ? JSON.stringify({ items }) : null;
  const key =
    request &&
    JSON.stringify([
      workspace,
      revision,
      request,
      parentRun?.id,
      parentRun?.status,
      parentRun?.result,
      attempt,
    ]);
  const [result, setResult] = useState<{
    key: string;
    quotes?: Quote[];
    error?: string;
    retryable?: boolean;
  }>();
  useEffect(() => {
    if (!key || !request) return;
    let live = true;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const response = await api<{
            price_revision: number;
            items: {
              allowed: boolean;
              priced: boolean;
              reason?: string;
              exact_credits: string;
              route_revision?: string;
              price_revision_id?: string;
            }[];
          }>("/api/quotes/batch", JSON.parse(request));
          const quotes = response.items.map((item) =>
            item?.allowed &&
            item.priced &&
            item.route_revision &&
            item.price_revision_id
              ? {
                  authorization: {
                    price_revision: response.price_revision,
                    route_revision: item.route_revision,
                    price_revision_id: item.price_revision_id,
                    max_charge: item.exact_credits,
                  },
                }
              : { error: item?.reason || "无法取得当前线路报价" },
          );
          if (live) setResult({ key, quotes });
        } catch (error) {
          if (live)
            setResult({
              key,
              error: (error as Error).message,
              retryable:
                !(error instanceof ApiError) ||
                error.status >= 500 ||
                [408, 425, 429].includes(error.status),
            });
        }
      })();
    }, 160);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [request, key]);
  return {
    ...(result?.key === key ? result : undefined),
    refresh: () => setAttempt((n) => n + 1),
  };
}

export function useMediaQuote(
  item: CanvasQuoteItem | null,
  workspace: number,
  revision: number,
  parentRun?: { id: number; status: string; result: string | null },
) {
  const batch = useMediaQuotes(
    item ? [item] : null,
    workspace,
    revision,
    parentRun,
  );
  return {
    ...batch.quotes?.[0],
    error: batch.error ?? batch.quotes?.[0]?.error,
    retryable: batch.retryable,
    refresh: batch.refresh,
  };
}
