import { signal } from "@preact/signals";
import { ColorNotation, COLOR_NOTATIONS } from "../color-model";
import { useSignalValue } from "./useSignalValue";

const STORAGE_KEY = "fish_color_notation";

const isNotation = (raw: string | null): raw is ColorNotation =>
  raw !== null && (COLOR_NOTATIONS as string[]).includes(raw);

function readNotation(): ColorNotation {
  try {
    const raw = window.localStorage?.getItem(STORAGE_KEY) ?? null;
    return isNotation(raw) ? raw : "hex";
  } catch {
    return "hex";
  }
}

export const colorNotation = signal<ColorNotation>(readNotation());

export function setColorNotation(next: ColorNotation): void {
  colorNotation.value = next;
  try {
    window.localStorage?.setItem(STORAGE_KEY, next);
  } catch {
  }
}

export function useColorNotation(): [ColorNotation, (next: ColorNotation) => void] {
  return [useSignalValue(colorNotation), setColorNotation];
}
