import { batch, signal } from "@preact/signals";
import type { GradientHandle } from "./canvas-gestures/gradient-gesture";

export interface GradientEditTarget {
  elId: string;
  paintIndex: number;
  stack: "fills" | "strokes";
}

export const gradientEditTarget = signal<GradientEditTarget | null>(null);
export const gradientStopIndex = signal(0);

export interface GradientDragState {
  elId: string;
  paintIndex: number;
  handle: GradientHandle;
  x: number;
  y: number;
}

export const gradientDrag = signal<GradientDragState | null>(null);

type StopDeleteHandler = () => void;

let stopDelete: StopDeleteHandler | null = null;

export function registerGradientStopDelete(next: StopDeleteHandler): () => void {
  stopDelete = next;
  return () => {
    if (stopDelete === next) stopDelete = null;
  };
}

export function consumeGradientStopDelete(): boolean {
  if (!gradientEditTarget.peek()) return false;
  stopDelete?.();
  return true;
}

const sameTarget = (a: GradientEditTarget | null, b: GradientEditTarget | null) =>
  a === b ||
  (!!a && !!b && a.elId === b.elId && a.paintIndex === b.paintIndex && a.stack === b.stack);

export function setGradientEditTarget(next: GradientEditTarget | null) {
  if (sameTarget(gradientEditTarget.peek(), next)) return;
  batch(() => {
    gradientStopIndex.value = 0;
    gradientEditTarget.value = next;
  });
}

export function getGradientEditTarget(): GradientEditTarget | null {
  return gradientEditTarget.peek();
}

const sameDrag = (a: GradientDragState | null, b: GradientDragState | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.elId === b.elId &&
    a.paintIndex === b.paintIndex &&
    a.handle === b.handle &&
    a.x === b.x &&
    a.y === b.y);

export function setGradientDrag(next: GradientDragState | null) {
  if (sameDrag(gradientDrag.peek(), next)) return;
  gradientDrag.value = next;
}

export function getGradientStopIndex(): number {
  return gradientStopIndex.peek();
}

export function setGradientStopIndex(next: number) {
  gradientStopIndex.value = next;
}
