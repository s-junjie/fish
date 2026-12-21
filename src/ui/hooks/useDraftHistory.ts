import { useCallback, useRef, useState } from "preact/hooks";
import { useRefEffect } from "./lifecycle";
import { deepEqual } from "../../core/deep-equal";
import { registerDraftUndo } from "./draft-undo";

const DRAFT_HISTORY_LIMIT = 100;

interface UseDraftHistoryOptions<T> {
  active?: boolean;
  onChange?: (value: T) => void;
  onHistoryChange?: (value: T) => void;
}

export function useDraftHistory<T>(
  initial: T | (() => T),
  options?: UseDraftHistoryOptions<T>
) {
  const active = options?.active ?? true;
  const onChangeRef = useRef(options?.onChange);
  onChangeRef.current = options?.onChange;
  const onHistoryChangeRef = useRef(options?.onHistoryChange);
  onHistoryChangeRef.current = options?.onHistoryChange;
  const [value, setValue] = useState<T>(initial);
  const currentRef = useRef<T>(value);
  currentRef.current = value;

  const pastRef = useRef<T[]>([]);
  const futureRef = useRef<T[]>([]);
  const gestureInitialRef = useRef<T | null>(null);

  const pushPast = (snapshot: T) => {
    pastRef.current.push(snapshot);
    if (pastRef.current.length > DRAFT_HISTORY_LIMIT) pastRef.current.shift();
    futureRef.current = [];
  };

  const set = useCallback(
    (updater: T | ((prev: T) => T), discrete = true) => {
      const prev = currentRef.current;
      const next = typeof updater === "function" ? (updater as (p: T) => T)(prev) : updater;
      if (discrete && !deepEqual(next, prev)) {
        gestureInitialRef.current = null;
        pushPast(prev);
      }
      currentRef.current = next;
      setValue(next);
      if (next !== prev) onChangeRef.current?.(next);
    },
    []
  );

  const startGesture = useCallback(() => {
    if (gestureInitialRef.current === null) {
      gestureInitialRef.current = currentRef.current;
    }
  }, []);

  const endGesture = useCallback(() => {
    const initialSnap = gestureInitialRef.current;
    if (initialSnap === null) return;
    gestureInitialRef.current = null;
    if (!deepEqual(initialSnap, currentRef.current)) {
      pushPast(initialSnap);
    }
  }, []);

  const undo = useCallback((): boolean => {
    gestureInitialRef.current = null;
    const prev = pastRef.current.pop();
    if (prev === undefined) return false;
    futureRef.current.push(currentRef.current);
    currentRef.current = prev;
    setValue(prev);
    onChangeRef.current?.(prev);
    onHistoryChangeRef.current?.(prev);
    return true;
  }, []);

  const redo = useCallback((): boolean => {
    gestureInitialRef.current = null;
    const next = futureRef.current.pop();
    if (next === undefined) return false;
    pastRef.current.push(currentRef.current);
    currentRef.current = next;
    setValue(next);
    onChangeRef.current?.(next);
    onHistoryChangeRef.current?.(next);
    return true;
  }, []);

  const reset = useCallback((next: T) => {
    pastRef.current = [];
    futureRef.current = [];
    gestureInitialRef.current = null;
    currentRef.current = next;
    setValue(next);
    onChangeRef.current?.(next);
  }, []);

  const live = useRef({ active, undo, redo });
  live.current = { active, undo, redo };
  const undoHost = useRefEffect<Element>(() => {
    if (!live.current.active) return;
    return registerDraftUndo({
      undo: () => live.current.undo(),
      redo: () => live.current.redo()
    });
  }, [active]);

  return { value, set, startGesture, endGesture, undo, redo, reset, undoHost };
}
