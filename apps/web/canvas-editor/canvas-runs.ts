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
  // Only the latest issued request in the current generation counts as "in flight".
  // Obsolete superseded requests neither block polling nor satisfy ensureFresh!
  let latestWait: Promise<void> | null = null;
  let wakeLatestWait: (() => void) | null = null;
  const stateChangeWaiters = new Set<() => void>();

  const notifyStateChange = () => {
    if (stateChangeWaiters.size === 0) return;
    const waiters = Array.from(stateChangeWaiters);
    stateChangeWaiters.clear();
    for (const wake of waiters) {
      wake();
    }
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
    const wake = wakeLatestWait;
    latestWait = null;
    wakeLatestWait = null;
    wake?.();
    notifyStateChange();
  };

  const getCurrentRuns = () => currentRuns;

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
    // Immediately wake any waiter that was waiting on a now-superseded request
    const prevWake = wakeLatestWait;
    let resolveMyWait!: () => void;
    const myWait = new Promise<void>((resolve) => {
      resolveMyWait = resolve;
    });
    latestWait = myWait;
    wakeLatestWait = resolveMyWait;
    prevWake?.();
    notifyStateChange();

    let fetchError: unknown;
    let fetchOk = false;
    let rawIncoming: J[] = [];

    const task = (async (): Promise<void> => {
      try {
        hooks?.onStart?.();
        const { runs: incoming, extra } = await fetcher();
        rawIncoming = incoming;
        fetchOk = true;
        const active =
          myGen === generation &&
          mySeq === seq &&
          checkAlive(hooks?.isAlive);
        if (active) {
          const nextRuns = options.reconcile(currentRuns, incoming);
          // Synchronously update readable snapshot & success watermark BEFORE resolving the Promise or scheduling React state updates
          currentRuns = nextRuns;
          lastSuccessSeq = mySeq;
          hooks?.onCommit?.(nextRuns, extra);
        }
      } catch (err) {
        fetchError = err;
        const active =
          myGen === generation &&
          mySeq === seq &&
          checkAlive(hooks?.isAlive);
        if (active) {
          hooks?.onError?.(err);
        }
      } finally {
        if (myGen === generation && mySeq === seq) {
          latestWait = null;
          wakeLatestWait = null;
          hooks?.onFinally?.();
        }
        resolveMyWait();
        notifyStateChange();
      }
    })();

    await task;

    if (!fetchOk) {
      if (hooks?.silent) return [];
      throw fetchError;
    }
    if (myGen === generation && lastSuccessSeq >= mySeq) {
      return currentRuns;
    }
    return rawIncoming;
  };

  const ensureFresh = async (
    freshFetch: () => Promise<J[]>,
  ): Promise<CanvasRunsSnapshot<J>> => {
    const startGen = generation;
    const entrySeq = seq;
    const latestWasInFlightAtEntry = latestWait !== null;

    while (generation === startGen && checkAlive() && latestWait !== null) {
      await latestWait;
    }
    if (generation !== startGen || !checkAlive()) {
      return { runs: currentRuns, runsKnown: false };
    }
    if (
      latestWasInFlightAtEntry &&
      entrySeq > 0 &&
      lastSuccessSeq === seq &&
      seq >= entrySeq
    ) {
      return { runs: currentRuns, runsKnown: true };
    }

    const beforeFreshSeq = seq;
    let standaloneDone = false;
    let standaloneOk = false;
    let standaloneRuns: J[] = [];

    let rawPromise: Promise<J[]> | null = null;
    try {
      rawPromise = freshFetch();
    } catch {
      standaloneDone = true;
      standaloneOk = false;
    }

    // Attach rejection handling immediately so superseded/reset in-flight requests never cause unhandled rejections,
    // while waiting on wakeable latestWait instead of awaiting rawPromise directly.
    if (rawPromise !== null) {
      void rawPromise.then(
        (res) => {
          standaloneDone = true;
          standaloneOk = true;
          standaloneRuns = res;
          notifyStateChange();
        },
        () => {
          standaloneDone = true;
          standaloneOk = false;
          notifyStateChange();
        },
      );
    }

    while (generation === startGen && checkAlive()) {
      if (seq > beforeFreshSeq) {
        if (latestWait === null) break;
        await latestWait;
        continue;
      }
      if (standaloneDone) break;
      await waitNextChange();
    }

    if (generation !== startGen || !checkAlive()) {
      return { runs: currentRuns, runsKnown: false };
    }
    if (seq > beforeFreshSeq) {
      return { runs: currentRuns, runsKnown: lastSuccessSeq === seq };
    }
    if (standaloneOk) {
      const nextSeq = ++seq;
      const nextRuns = options.reconcile(currentRuns, standaloneRuns);
      currentRuns = nextRuns;
      lastSuccessSeq = nextSeq;
      return { runs: currentRuns, runsKnown: true };
    }
    return { runs: currentRuns, runsKnown: false };
  };

  return {
    reset,
    getCurrentRuns,
    hasInFlight: () => latestWait !== null,
    runFetch,
    ensureFresh,
  };
}
