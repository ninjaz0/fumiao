type CanvasRunsSnapshot<J> = {
  runs: J[];
  runsKnown: boolean;
};

export function createCanvasRunsTracker<J>(options: {
  reconcile: (prev: J[], incoming: J[]) => J[];
  isAlive?: () => boolean;
}) {
  let generation = 0;
  let seq = 0;
  let lastSuccessSeq = 0;
  let currentRuns: J[] = [];
  let latestInFlight = false;
  const stateChangeWaiters = new Set<() => void>();

  const notifyStateChange = () => {
    for (const wake of stateChangeWaiters) wake();
    stateChangeWaiters.clear();
  };

  const waitNextChange = (): Promise<void> =>
    new Promise<void>((resolve) => {
      stateChangeWaiters.add(resolve);
    });

  const checkAlive = (override?: () => boolean): boolean => {
    if (override && !override()) return false;
    if (options.isAlive && !options.isAlive()) return false;
    return true;
  };

  const reset = (initialRuns: J[] = []) => {
    generation++;
    seq = 0;
    lastSuccessSeq = 0;
    currentRuns = initialRuns;
    latestInFlight = false;
    notifyStateChange();
  };

  const snapshot = (runsKnown: boolean) => ({ runs: currentRuns, runsKnown });

  const runFetch = async <Extra>(
    fetcher: () => Promise<{ runs: J[]; extra: Extra }>,
    hooks?: {
      silent?: boolean;
      isAlive?: () => boolean;
      onStart?: () => void;
      onCommit?: (nextRuns: J[], extra: Extra) => void;
      onError?: (err: unknown) => void;
      onFinally?: () => void;
    },
  ): Promise<J[]> => {
    const myGen = generation;
    const mySeq = ++seq;
    const isLatest = () => myGen === generation && mySeq === seq;
    const canCommit = () => isLatest() && checkAlive(hooks?.isAlive);
    latestInFlight = true;
    notifyStateChange();

    let incoming: J[] | undefined;
    let fetchError: unknown;
    const fetchRuns = async () => {
      try {
        hooks?.onStart?.();
        const { runs, extra } = await fetcher();
        incoming = runs;
        if (canCommit()) {
          currentRuns = options.reconcile(currentRuns, runs);
          lastSuccessSeq = mySeq;
          hooks?.onCommit?.(currentRuns, extra);
        }
      } catch (err) {
        fetchError = err;
        if (canCommit()) hooks?.onError?.(err);
      } finally {
        if (isLatest()) {
          latestInFlight = false;
          hooks?.onFinally?.();
        }
        if (!latestInFlight) notifyStateChange();
      }
    };

    await fetchRuns();
    if (!incoming) {
      if (hooks?.silent) return [];
      throw fetchError;
    }
    if (myGen === generation && lastSuccessSeq >= mySeq) {
      return currentRuns;
    }
    return incoming;
  };

  const ensureFresh = async (
    freshFetch: () => Promise<J[]>,
  ): Promise<CanvasRunsSnapshot<J>> => {
    const startGen = generation;
    const stillAlive = () => generation === startGen && checkAlive();
    const reuseInFlight = latestInFlight;

    while (stillAlive() && latestInFlight) await waitNextChange();
    if (!stillAlive()) return snapshot(false);
    if (reuseInFlight && lastSuccessSeq === seq) return snapshot(true);

    const beforeFreshSeq = seq;
    // A standalone load has no request sequence. A tracked fetch issued while it
    // is pending takes precedence, even if the standalone promise never settles.
    let standaloneRuns: J[] | null | undefined;
    const settle = (runs: J[] | null) => {
      standaloneRuns = runs;
      if (!latestInFlight) notifyStateChange();
    };
    try {
      void freshFetch().then(settle, () => settle(null));
    } catch {
      standaloneRuns = null;
    }

    while (
      stillAlive() &&
      (latestInFlight || (seq === beforeFreshSeq && standaloneRuns === undefined))
    ) {
      await waitNextChange();
    }
    if (!stillAlive()) return snapshot(false);
    if (seq !== beforeFreshSeq) return snapshot(lastSuccessSeq === seq);
    if (standaloneRuns) {
      const nextSeq = ++seq;
      currentRuns = options.reconcile(currentRuns, standaloneRuns);
      lastSuccessSeq = nextSeq;
      notifyStateChange();
      return snapshot(true);
    }
    return snapshot(false);
  };

  return {
    reset,
    getCurrentRuns: () => currentRuns,
    hasInFlight: () => latestInFlight,
    runFetch,
    ensureFresh,
  };
}
