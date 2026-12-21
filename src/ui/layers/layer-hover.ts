import { signal } from "@preact/signals";

export const hoveredLayerId = signal<string | null>(null);

export function setHoveredLayerId(id: string | null): void {
  if (hoveredLayerId.peek() === id) return;
  hoveredLayerId.value = id;
}

export function clearHoveredLayerId(id?: string): void {
  if (id !== undefined && hoveredLayerId.peek() !== id) return;
  if (hoveredLayerId.peek() !== null) hoveredLayerId.value = null;
}
