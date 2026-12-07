// A loop that never overlaps itself (setTimeout after the previous run, not setInterval) and stops cleanly:
// on SIGTERM it takes no new work, waits for the current run, then resolves. Deploys use Recreate for
// workers, so at most one instance runs; singleton work that must survive a race uses a database lock.

export interface Runner {
  readonly running: boolean;
  readonly runs: number;
  stop(): Promise<void>;
}

export function startRunner(
  job: (signal: AbortSignal) => Promise<void>,
  intervalMs: number,
  onError: (e: unknown) => void,
): Runner {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  let current: Promise<void> | undefined;
  let runs = 0;
  let stopped = false;

  const tick = (): void => {
    if (stopped) return;
    current = job(controller.signal)
      .catch(onError)
      .finally(() => {
        runs++;
        current = undefined;
        if (!stopped) timer = setTimeout(tick, intervalMs);
      });
  };
  timer = setTimeout(tick, 0);

  return {
    get running() {
      return !stopped;
    },
    get runs() {
      return runs;
    },
    async stop() {
      stopped = true;
      clearTimeout(timer);
      controller.abort();
      await current;
    },
  };
}
