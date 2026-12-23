import { useCallback } from "preact/hooks";
import type { ReadonlySignal } from "@preact/signals";
import { useSyncExternalStore } from "preact/compat";

export function useSignalValue<T>(sig: ReadonlySignal<T>): T {
  const subscribe = useCallback((onChange: () => void) => sig.subscribe(onChange), [sig]);
  const getSnapshot = useCallback(() => sig.peek(), [sig]);
  return useSyncExternalStore(subscribe, getSnapshot);
}
