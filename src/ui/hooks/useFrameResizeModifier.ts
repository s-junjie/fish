import { signal } from "@preact/signals";
import { useSignalValue } from "./useSignalValue";

const frameResizeHeld = signal(false);

export function installFrameResizeModifier(): () => void {
  const sync = (e: KeyboardEvent) => {
    frameResizeHeld.value = e.metaKey || e.ctrlKey;
  };
  const clear = () => {
    frameResizeHeld.value = false;
  };
  window.addEventListener("keydown", sync);
  window.addEventListener("keyup", sync);
  window.addEventListener("blur", clear);
  return () => {
    frameResizeHeld.value = false;
    window.removeEventListener("keydown", sync);
    window.removeEventListener("keyup", sync);
    window.removeEventListener("blur", clear);
  };
}

export function useFrameResizeModifier(): boolean {
  return useSignalValue(frameResizeHeld);
}
