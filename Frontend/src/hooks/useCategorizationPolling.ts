import { useEffect } from "react";

const DELAY_MS = 2000;
const MAX_ATTEMPTS = 30;

/** Refreshes until disabled, waiting for each refresh to finish before timing the next. */
export function useCategorizationPolling(
  refresh: () => Promise<void>,
  enabled: boolean,
) {
  useEffect(() => {
    if (!enabled) return;

    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;

    const scheduleNext = () => {
      timer = setTimeout(async () => {
        attempts++;
        await refresh();
        if (!stopped && attempts < MAX_ATTEMPTS) scheduleNext();
      }, DELAY_MS);
    };
    scheduleNext();

    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [refresh, enabled]);
}
