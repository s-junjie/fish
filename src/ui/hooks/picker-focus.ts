import { useRefEffect } from "./lifecycle";

let openPickers = 0;

export function setPickerOpen(open: boolean): void {
  openPickers = Math.max(0, openPickers + (open ? 1 : -1));
}

export function usePickerFocus<T extends HTMLElement>(ref?: { current: T | null }): (el: T | null) => void {
  return useRefEffect<T>((el) => {
    if (ref) ref.current = el;
    setPickerOpen(true);
    return () => setPickerOpen(false);
  });
}

export function isPickerOpen(): boolean {
  return openPickers > 0;
}

export function pickerDepth(): number {
  return openPickers;
}
