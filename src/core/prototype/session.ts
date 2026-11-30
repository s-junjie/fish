import { INTERACTION_ATTRIBUTE, parseInteractionsAttr, ResolvedOverlaySpec, resolveOverlaySpec } from "../dsl/interactions";
import type { Interaction, OverlaySpec, SlideSpec } from "../dsl/types";

export interface HistoryEntry {
  frameId: string;
  slide?: SlideSpec;
}

export interface ActiveOverlay {
  id: string;
  frameId: string;
  overlay: ResolvedOverlaySpec;
  slide?: SlideSpec;
}

export function interactionListAt(target: EventTarget | null): Interaction[] | null {
  if (!target || typeof target !== "object" || !("closest" in target)) return null;
  const host = (target as Element).closest(`[${INTERACTION_ATTRIBUTE}]`);
  if (!host) return null;
  const list = parseInteractionsAttr(host.getAttribute(INTERACTION_ATTRIBUTE));
  return list.length > 0 ? list : null;
}

export function pushHistoryEntry(
  history: readonly HistoryEntry[],
  frameId: string,
  slide?: SlideSpec
): HistoryEntry[] {
  return [...history, { frameId, slide }];
}

export function popHistoryEntry(history: readonly HistoryEntry[]): {
  entry: HistoryEntry | null;
  rest: HistoryEntry[];
} {
  if (history.length === 0) return { entry: null, rest: [] };
  return {
    entry: history[history.length - 1],
    rest: history.slice(0, history.length - 1)
  };
}

export function createActiveOverlay(
  frameId: string,
  spec?: OverlaySpec,
  slide?: SlideSpec,
  seq = 0
): ActiveOverlay {
  return {
    id: `${frameId}_${seq}`,
    frameId,
    overlay: resolveOverlaySpec(spec),
    slide
  };
}
