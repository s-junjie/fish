import { useMemo, useRef } from "./index";

export function useRefEffect<T extends Element>(
  attach: (el: T) => void | (() => void),
  deps: readonly unknown[] = []
): (el: T | null) => void {
  const latest = useRef(attach);
  latest.current = attach;
  return useMemo(() => {
    let cleanup: (() => void) | undefined;
    return (el: T | null) => {
      if (cleanup) {
        const run = cleanup;
        cleanup = undefined;
        run();
      }
      if (el) cleanup = latest.current(el) ?? undefined;
    };
  }, deps);
}
