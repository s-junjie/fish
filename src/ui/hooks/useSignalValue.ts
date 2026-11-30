import type { ReadonlySignal } from "@preact/signals";
import { useSyncExternalStore } from "preact/compat";

export function useSignalValue<T>(sig: ReadonlySignal<T>): T {
  return useSyncExternalStore(
    (onChange) => sig.subscribe(onChange),
    () => sig.peek()
  );
}
