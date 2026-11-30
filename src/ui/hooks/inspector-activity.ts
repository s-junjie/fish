import { signal } from "@preact/signals";
import { useSignalValue } from "./useSignalValue";

const RESTORE_DELAY_MS = 2000;

export const inspectorOverlayHidden = signal(false);
let timer: ReturnType<typeof setTimeout> | null = null;

function restore() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!inspectorOverlayHidden.peek()) return;
  inspectorOverlayHidden.value = false;
}

export function notifyInspectorActivity(): void {
  inspectorOverlayHidden.value = true;
  if (timer) clearTimeout(timer);
  timer = setTimeout(restore, RESTORE_DELAY_MS);
}

export function useInspectorOverlayHidden(): boolean {
  return useSignalValue(inspectorOverlayHidden);
}

export const INSPECTOR_ACTIVITY_ATTR = "data-inspector-activity";

export function isInspectorActivityTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el?.closest?.(`[${INSPECTOR_ACTIVITY_ATTR}]`));
}

const COLOR_SURFACES = "[data-rail], [data-sv-area], [data-gradient-bar]";
const STOP_MARK = "[data-stop-index]";

function isValueEdit(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || el.tagName === "BUTTON") return false;
  if (el.closest?.("[data-scrub-label]")) return true;
  if (el.closest?.(STOP_MARK)) return false;
  if (el.closest?.(COLOR_SURFACES)) return true;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  return el.tagName === "INPUT";
}

let installed = false;

export function installInspectorActivityWatcher(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;
  const onEdit = (e: Event) => {
    if (!isInspectorActivityTarget(e.target)) return;
    if (e.type === "input" || isValueEdit(e.target)) notifyInspectorActivity();
  };
  const onLeavePanel = (e: Event) => {
    if (isInspectorActivityTarget(e.target)) return;
    restore();
  };
  for (const name of ["focusin", "input", "pointerdown"] as const) {
    document.addEventListener(name, onEdit, true);
  }
  document.addEventListener("pointermove", onLeavePanel, true);
}
