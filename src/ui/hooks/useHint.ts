import { useCallback, useRef, useState } from "preact/hooks";

const HINT_FLOOR_MS = 4000;
const HINT_CEILING_MS = 12000;
const HINT_MS_PER_CHAR = 60;

const hintTimeout = (msg: string): number =>
  Math.min(HINT_CEILING_MS, Math.max(HINT_FLOOR_MS, msg.length * HINT_MS_PER_CHAR));

export function useHint() {
  const [hintMessage, setHintMessage] = useState<string>("");
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const hintTimerRef = useRef<number | null>(null);

  const showHint = useCallback((msg: string) => {
    setHintMessage(msg);
    if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
    hintTimerRef.current = window.setTimeout(() => {
      hintTimerRef.current = null;
      setHintMessage("");
    }, hintTimeout(msg));
  }, []);

  const dismissHint = useCallback(() => {
    if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
    hintTimerRef.current = null;
    setHintMessage("");
  }, []);

  const setBusy = useCallback((msg: string | null) => setBusyMessage(msg), []);

  return { hintMessage, setHintMessage, showHint, dismissHint, busyMessage, setBusy };
}
