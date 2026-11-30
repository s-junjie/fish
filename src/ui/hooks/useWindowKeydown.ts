import { useLiveRef, useRefEffect } from "./lifecycle";

export function useWindowKeydown(
  handler: (e: KeyboardEvent) => void,
  deps?: unknown[]
): (el: Element | null) => void {
  const live = useLiveRef(handler);
  return useRefEffect<Element>(() => {
    const onKeyDown = (e: KeyboardEvent) => live.current(e);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, deps);
}
