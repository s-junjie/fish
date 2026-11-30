import type { DesignElement, LayoutGuide, LayoutGuideKind, PatternPaint } from "../dsl/types";


export interface GuideBox {
  width: number;
  height: number;
}

export interface GuideRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type LayoutGuideGeometry =
  | { kind: "bands"; rects: GuideRect[]; bandSize: number }
  | { kind: "cells"; columns: number; rows: number; size: number }
  | { kind: "none" };

export const DEFAULT_GUIDE_COLOR = "#FF00001A";

const positive = (value: number | undefined, fallback = 0): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;

const alignOf = (guide: LayoutGuide): LayoutGuide["align"] => guide.align ?? "stretch";

export function guideGeometry(guide: LayoutGuide, box: GuideBox): LayoutGuideGeometry {
  const width = positive(box.width);
  const height = positive(box.height);
  if (width <= 0 || height <= 0) return { kind: "none" };

  if (guide.kind === "grid") {
    const size = positive(guide.size);
    if (size <= 0) return { kind: "none" };
    return { kind: "cells", columns: Math.floor(width / size), rows: Math.floor(height / size), size };
  }

  const count = Math.floor(positive(guide.count));
  if (count <= 0) return { kind: "none" };

  const margin = positive(guide.margin);
  const gutter = positive(guide.gutter);
  const horizontal = guide.kind === "columns";
  const main = horizontal ? width : height;
  const cross = horizontal ? height : width;
  const usable = main - margin * 2;
  if (usable <= 0) return { kind: "none" };

  const align = alignOf(guide);
  let band: number;
  let start: number;
  if (align === "stretch") {
    band = (usable - (count - 1) * gutter) / count;
    start = margin;
  } else {
    band = positive(horizontal ? guide.width : guide.height);
    if (band <= 0) return { kind: "none" };
    const total = count * band + (count - 1) * gutter;
    start =
      align === "start" ? margin : align === "end" ? main - margin - total : margin + (usable - total) / 2;
  }
  if (band <= 0) return { kind: "none" };

  const rects: GuideRect[] = [];
  for (let i = 0; i < count; i++) {
    const at = start + i * (band + gutter);
    rects.push(
      horizontal
        ? { x: at, y: 0, width: band, height: cross }
        : { x: 0, y: at, width: cross, height: band }
    );
  }
  return { kind: "bands", rects, bandSize: band };
}

export function retargetGuide(guide: LayoutGuide, kind: LayoutGuideKind, box: GuideBox): LayoutGuide {
  const colour = guide.color ? { color: guide.color } : {};
  const hidden = guide.visible === false ? { visible: false } : {};
  if (kind === "grid") return { kind, size: guide.size ?? 8, ...colour, ...hidden };

  const band = guideGeometry(guide, box);
  const size = Math.round(band.kind === "bands" ? band.bandSize : 96);
  const fixed =
    (guide.align ?? "stretch") === "stretch" ? {} : kind === "columns" ? { width: size } : { height: size };
  return {
    kind,
    count: guide.count ?? (kind === "columns" ? 5 : 3),
    align: guide.align ?? "stretch",
    gutter: guide.gutter ?? 20,
    margin: guide.margin ?? 0,
    ...fixed,
    ...colour,
    ...hidden
  };
}

export function guidePatternPaint(guide: LayoutGuide, zoom = 1): PatternPaint {
  return {
    type: "pattern",
    motif: "grid",
    tile: { width: positive(guide.size, 1), height: positive(guide.size, 1) },
    weight: 1 / (zoom > 0 ? zoom : 1),
    foreground: guide.color ?? DEFAULT_GUIDE_COLOR
  };
}

export function guideSummary(guide: LayoutGuide, box: GuideBox): { key: string; vars: Record<string, number> } {
  if (guide.kind === "grid") {
    return { key: "layoutGuide.summary.grid", vars: { size: positive(guide.size, 0) } };
  }
  return {
    key: guide.kind === "columns" ? "layoutGuide.summary.columns" : "layoutGuide.summary.rows",
    vars: { count: Math.floor(positive(guide.count)) }
  };
}

export function withLayoutGuides(el: DesignElement, guides: readonly LayoutGuide[]): DesignElement {
  const next = { ...el } as Record<string, unknown>;
  if (guides.length === 0) delete next.layoutGuides;
  else next.layoutGuides = guides.map((guide) => ({ ...guide }));
  return next as unknown as DesignElement;
}


export interface GuideSpan {
  position: number;
  start: number;
  end: number;
}

export interface GuideLineSet {
  vertical: GuideSpan[];
  horizontal: GuideSpan[];
}

const EMPTY_LINES: GuideLineSet = { vertical: [], horizontal: [] };

const lineCache = new WeakMap<object, { frameId: string; lines: GuideLineSet }>();

export function guideSnapLines(page: readonly DesignElement[], frameId?: string): GuideLineSet {
  if (!frameId) return EMPTY_LINES;
  const cached = lineCache.get(page);
  if (cached && cached.frameId === frameId) return cached.lines;

  const lines: GuideLineSet = { vertical: [], horizontal: [] };
  const walk = (list: readonly DesignElement[], ox: number, oy: number) => {
    for (const el of list) {
      if (el.visible === false) continue;
      const turned = typeof el.rotation === "number" && Math.abs(el.rotation) > 0.01;
      if (turned) continue;
      const x = ox + (el.x ?? 0);
      const y = oy + (el.y ?? 0);
      const guides = el.id === frameId ? (el as { layoutGuides?: LayoutGuide[] }).layoutGuides : undefined;
      if (Array.isArray(guides)) {
        for (const guide of guides) {
          if (guide.visible === false) continue;
          const width = el.width ?? 0;
          const height = el.height ?? 0;
          const geometry = guideGeometry(guide, { width, height });
          if (geometry.kind === "cells") {
            for (let i = 0; i <= geometry.columns; i++) {
              lines.vertical.push({ position: x + i * geometry.size, start: y, end: y + height });
            }
            for (let j = 0; j <= geometry.rows; j++) {
              lines.horizontal.push({ position: y + j * geometry.size, start: x, end: x + width });
            }
            continue;
          }
          if (geometry.kind !== "bands") continue;
          for (const rect of geometry.rects) {
            if (guide.kind === "columns") {
              lines.vertical.push(
                { position: x + rect.x, start: y, end: y + height },
                { position: x + rect.x + rect.width, start: y, end: y + height }
              );
            } else {
              lines.horizontal.push(
                { position: y + rect.y, start: x, end: x + width },
                { position: y + rect.y + rect.height, start: x, end: x + width }
              );
            }
          }
        }
      }
      const children = (el as { children?: DesignElement[] }).children;
      if (Array.isArray(children)) walk(children, x, y);
    }
  };
  walk(page, 0, 0);

  lineCache.set(page, { frameId, lines });
  return lines;
}

const nearest = (spans: readonly GuideSpan[], value: number, reach: number): number | null => {
  let best: number | null = null;
  for (const span of spans) {
    const delta = Math.abs(span.position - value);
    if (delta <= reach && (best === null || delta < Math.abs(best - value))) best = span.position;
  }
  return best;
};

export function snapPointToGuides(
  lines: GuideLineSet,
  point: { x: number; y: number },
  reach: number
): { x: number; y: number } {
  const x = nearest(lines.vertical, point.x, reach);
  const y = nearest(lines.horizontal, point.y, reach);
  return { x: x ?? point.x, y: y ?? point.y };
}

