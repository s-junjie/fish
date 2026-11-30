import { useCallback, useRef, useState } from "preact/hooks";

export function useTimedFlag(delayMs: number): [boolean, () => void] {
  const [on, setOn] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const trigger = useCallback(() => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    setOn(true);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setOn(false);
    }, delayMs);
  }, [delayMs]);

  return [on, trigger];
}
