import { useMemo, useRef } from "preact/hooks";

export function refEffect<T extends Element>(attach: (el: T) => void | (() => void)): (el: T | null) => void {
  let cleanup: (() => void) | undefined;
  return (el) => {
    if (cleanup) {
      const run = cleanup;
      cleanup = undefined;
      run();
    }
    if (el) cleanup = attach(el) ?? undefined;
  };
}

export function useRefEffect<T extends Element>(
  attach: (el: T) => void | (() => void),
  deps: readonly unknown[] = []
): (el: T | null) => void {
  const latest = useRef(attach);
  latest.current = attach;
  return useMemo(() => refEffect<T>((el) => latest.current(el)), deps);
}

const mergedRefCache = new WeakMap<Function, { refs: Function[]; merged: (el: any) => void }[]>();

export function mergeRefs<T extends Element>(
  ...refs: ((el: T | null) => void)[]
): (el: T | null) => void {
  const first = refs[0];
  if (!first) return () => {};
  let entries = mergedRefCache.get(first);
  if (!entries) {
    entries = [];
    mergedRefCache.set(first, entries);
  }
  let entry = entries.find((e) => e.refs.length === refs.length && e.refs.every((r, i) => r === refs[i]));
  if (!entry) {
    const merged = (el: T | null) => {
      for (const ref of refs) ref(el);
    };
    entry = { refs, merged };
    entries.push(entry);
  }
  return entry.merged;
}

export function useLiveRef<T>(value: T): { current: T } {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

export function focusOnMount(el: Element | null): void {
  if (!(el instanceof HTMLElement)) return;
  el.focus();
  if (document.activeElement !== el) setTimeout(() => el.focus(), 0);
}

export function focusAndSelectOnMount(el: Element | null): void {
  if (!(el instanceof HTMLInputElement) && !(el instanceof HTMLTextAreaElement)) {
    focusOnMount(el);
    return;
  }
  el.focus();
  el.select();
}

type HostAttach = (host: HTMLElement) => void | (() => void);
const hostAttachments: HostAttach[] = [];
let hostElement: HTMLElement | null = null;
let hostCleanups: (() => void)[] = [];

export function editorHostRef(el: HTMLElement | null): void {
  for (const cleanup of hostCleanups) cleanup();
  hostCleanups = [];
  if (el) {
    hostElement = el;
    hostCleanups = hostAttachments.map((attach) => attach(el) ?? (() => {}));
    return;
  }
  hostElement = null;
  hostAttachments.length = 0;
}

export function useHostLifecycle(attach: HostAttach): void {
  const latest = useRef(attach);
  latest.current = attach;
  useMemo(() => {
    const wrapper: HostAttach = (host) => latest.current(host);
    hostAttachments.push(wrapper);
    if (hostElement) hostCleanups.push(wrapper(hostElement) ?? (() => {}));
    return wrapper;
  }, []);
}
