import { Paint, Stroke } from "./types";


export interface StackRow<T> {
  item: T;
  index: number;
}

export function stackRows<T>(list: readonly T[] | undefined | null): StackRow<T>[] {
  if (!list || list.length === 0) return [];
  const rows: StackRow<T>[] = [];
  for (let i = list.length - 1; i >= 0; i--) rows.push({ item: list[i], index: i });
  return rows;
}

export function moveStackRow<T>(list: readonly T[], fromUi: number, insertBeforeUi: number): T[] {
  const ui = list.slice().reverse();
  if (fromUi < 0 || fromUi >= ui.length) return ui.reverse();
  const [moved] = ui.splice(fromUi, 1);
  const raw = insertBeforeUi > fromUi ? insertBeforeUi - 1 : insertBeforeUi;
  ui.splice(Math.max(0, Math.min(ui.length, raw)), 0, moved);
  return ui.reverse();
}

export function slotFromPointerY(centers: readonly number[], y: number): number {
  let slot = 0;
  while (slot < centers.length && y >= centers[slot]) slot++;
  return slot;
}

export function topLayer<T extends { enabled?: boolean }>(
  list: readonly T[] | undefined | null
): T | undefined {
  if (!list || list.length === 0) return undefined;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i] && list[i].enabled !== false) return list[i];
  }
  return list[list.length - 1];
}

export function effectiveStrokes(el: { strokes?: Stroke[] | null }): Stroke[] | undefined {
  return Array.isArray(el.strokes) && el.strokes.length > 0 ? el.strokes : undefined;
}

export function topPaint(list: readonly Paint[] | undefined | null): Paint | undefined {
  return topLayer(list);
}

export function cssPaintOrder<T>(list: readonly T[]): T[] {
  return list.slice().reverse();
}

export function paintLayerIndex<T>(source: readonly T[] | undefined, paint: T, fallback: number): number {
  const i = source ? source.indexOf(paint) : -1;
  return i >= 0 ? i : fallback;
}

export function maskChannelVaries(list: readonly Paint[] | undefined | null): boolean {
  return (list ?? []).some((f) => !!f && f.enabled !== false && f.type !== "solid");
}
