import { useRef, useState } from "preact/hooks";

export function useSettledValue<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  const timer = useRef<number | null>(null);
  const armedFor = useRef(value);
  if (armedFor.current !== value) {
    armedFor.current = value;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setSettled(value);
    }, delayMs);
  }
  return settled;
}
