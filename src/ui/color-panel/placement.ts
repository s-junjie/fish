import type { PaintKind } from "../paint-kind";

export const COLOR_PANEL_WIDTH = 240;

export const COLOR_PANEL_MIN_HEIGHT = 430;

const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 10;
const BOTTOM_MARGIN = 20;

const HOST_SELECTOR = "[data-style-picker-popover], [data-color-panel], [data-host-popover]";

export type PanelSide = "below" | "above";

export interface PanelDecision {
  anchor: HTMLElement;
  kind: PaintKind;
  side: PanelSide;
  offset: number;
}

export interface PanelPlacement {
  left: number;
  top: number;
  maxHeight: number | null;
  decision: PanelDecision;
}

export interface PlaceColorPanelArgs {
  anchor: HTMLElement;
  panel: HTMLElement;
  kind: PaintKind;
  isImage: boolean;
  previous: PanelDecision | null;
  viewport: { width: number; height: number };
}

export function placeColorPanel({
  anchor,
  panel,
  kind,
  isImage,
  previous,
  viewport
}: PlaceColorPanelArgs): PanelPlacement {
  const anchorRect = anchor.getBoundingClientRect();
  const host = anchor.closest(HOST_SELECTOR);
  const bounds = host ? host.getBoundingClientRect() : anchorRect;

  let left = bounds.left - COLOR_PANEL_WIDTH - ANCHOR_GAP;
  if (left < VIEWPORT_MARGIN) {
    left = Math.min(bounds.right + ANCHOR_GAP, viewport.width - COLOR_PANEL_WIDTH - VIEWPORT_MARGIN);
  }
  left = Math.max(VIEWPORT_MARGIN, left);

  const contentHeight = panel.scrollHeight || panel.offsetHeight;
  const bottom = viewport.height - BOTTOM_MARGIN;
  const clampTop = (v: number) => Math.max(VIEWPORT_MARGIN, Math.min(v, bottom - COLOR_PANEL_MIN_HEIGHT));

  const kept = previous && previous.anchor === anchor && previous.kind === kind ? previous : null;
  const decision = kept ?? decideSide(anchor, anchorRect.top, contentHeight, kind, clampTop, bottom);

  const top = clampTop(anchorRect.top + decision.offset);
  const room = Math.max(COLOR_PANEL_MIN_HEIGHT, bottom - top);
  return {
    left,
    top,
    maxHeight: isImage || contentHeight > room ? room : null,
    decision
  };
}

function decideSide(
  anchor: HTMLElement,
  anchorTop: number,
  contentHeight: number,
  kind: PaintKind,
  clampTop: (v: number) => number,
  bottom: number
): PanelDecision {
  const shown = (top: number) => Math.min(contentHeight, bottom - clampTop(top));
  const above = shown(anchorTop - contentHeight);
  const below = shown(anchorTop);
  return above > below
    ? { anchor, kind, side: "above", offset: -above }
    : { anchor, kind, side: "below", offset: 0 };
}
