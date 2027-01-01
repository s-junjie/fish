import { useCallback, useRef, useState } from "preact/hooks";

const HINT_FLOOR_MS = 4000;
const HINT_CEILING_MS = 12000;
const HINT_MS_PER_CHAR = 60;

export interface HintAction {
  label: string;
  onClick: () => void;
}

const hintTimeout = (msg: string): number =>
  Math.min(HINT_CEILING_MS, Math.max(HINT_FLOOR_MS, msg.length * HINT_MS_PER_CHAR));

export function useHint() {
  const [hintMessage, setHintMessageRaw] = useState<string>("");
  const [hintAction, setHintAction] = useState<HintAction | null>(null);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const hintTimerRef = useRef<number | null>(null);

  const setHintMessage = useCallback((msg: string) => {
    setHintMessageRaw(msg);
    setHintAction(null);
  }, []);

  const showHint = useCallback((msg: string, action?: HintAction) => {
    setHintMessageRaw(msg);
    setHintAction(action ?? null);
    if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
    hintTimerRef.current = window.setTimeout(() => {
      hintTimerRef.current = null;
      setHintMessageRaw("");
      setHintAction(null);
    }, action ? HINT_CEILING_MS : hintTimeout(msg));
  }, []);

  const dismissHint = useCallback(() => {
    if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
    hintTimerRef.current = null;
    setHintMessageRaw("");
    setHintAction(null);
  }, []);

  const setBusy = useCallback((msg: string | null) => setBusyMessage(msg), []);

  return { hintMessage, hintAction, setHintMessage, showHint, dismissHint, busyMessage, setBusy };
}
