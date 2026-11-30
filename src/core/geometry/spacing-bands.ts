import { AutoLayout, DesignElement, FrameElement } from "../dsl/types";
import { layoutOf } from "../dsl/layout-flat";
import { elementAABB } from "./element-bounds";
import { transformBoundsToAABB, Rect } from "./bounds";
import type { Matrix2D } from "./matrix";
import { detectSmartSelection, groupFlexLines } from "./smart-selection";
import { resolveContentInsets } from "../layout/box";
import { inFlowChildren } from "../layout/auto-layout";
import { gridColumnTracks, gridPlacements } from "../layout/grid-layout";


export type SpacingKind = "padding" | "margin" | "gap";

export type OriginOf = (el: DesignElement) => { x: number; y: number };

export type MatrixOf = (el: DesignElement) => Matrix2D;

export type Quad = [number, number, number, number];

export type SideSet = number[];

export interface SpacingScrub {
  elementId: string;
  kind: SpacingKind;
  sides: SideSet;
  axis?: "x" | "y";
}

export interface SpacingBand {
  x: number;
  y: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
  label: string;
  tone: "coral" | "margin";
}

const EPS = 0.01;

function band(rect: Rect, value: number, tone: SpacingBand["tone"]): SpacingBand {
  return {
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    cx: rect.x + rect.width / 2,
    cy: rect.y + rect.height / 2,
    label: String(Math.round(value * 100) / 100),
    tone
  };
}

const union = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y
  };
};

export function paddingBands(box: Rect, pad: Quad, sides: SideSet): SpacingBand[] {
  const [pt, pr, pb, pl] = pad;
  const inner = {
    x: box.x + pl,
    y: box.y + pt,
    width: Math.max(0, box.width - pl - pr),
    height: Math.max(0, box.height - pt - pb)
  };
  const out: SpacingBand[] = [];
  if (sides.includes(0)) out.push(band({ x: box.x, y: box.y, width: box.width, height: pt }, pt, "coral"));
  if (sides.includes(1)) out.push(band({ x: inner.x + inner.width, y: inner.y, width: pr, height: inner.height }, pr, "coral"));
  if (sides.includes(2)) out.push(band({ x: inner.x, y: inner.y + inner.height, width: inner.width, height: pb }, pb, "coral"));
  if (sides.includes(3)) out.push(band({ x: box.x, y: inner.y, width: pl, height: inner.height }, pl, "coral"));
  return out;
}

export function marginBands(box: Rect, m: Quad, sides: SideSet): SpacingBand[] {
  const out: SpacingBand[] = [];
  if (sides.includes(0)) out.push(band({ x: box.x, y: box.y - m[0], width: box.width, height: Math.abs(m[0]) }, m[0], "margin"));
  if (sides.includes(1)) out.push(band({ x: box.x + box.width, y: box.y, width: Math.abs(m[1]), height: box.height }, m[1], "margin"));
  if (sides.includes(2)) out.push(band({ x: box.x, y: box.y + box.height, width: box.width, height: Math.abs(m[2]) }, m[2], "margin"));
  if (sides.includes(3)) out.push(band({ x: box.x - m[3], y: box.y, width: Math.abs(m[3]), height: box.height }, m[3], "margin"));
  return out;
}

function worldBoxOf(child: DesignElement, originOf: OriginOf, matrixOf?: MatrixOf): Rect {
  const box = elementAABB(child);
  return matrixOf?.(child) != null
    ? transformBoundsToAABB(box, matrixOf(child))!
    : { x: box.x + originOf(child).x, y: box.y + originOf(child).y, width: box.width, height: box.height };
}

function flexGapBands(
  frame: FrameElement,
  axis: "x" | "y",
  gap: number,
  originOf: OriginOf,
  matrixOf?: MatrixOf
): SpacingBand[] {
  const layout = layoutOf(frame)!;
  if (layout.wrap !== "wrap") {
    const info = detectSmartSelection([frame], { originOf, matrixOf });
    if (!info) return [];
    return info.handles.filter((h) => h.axis === axis).map((h) => band(h.box, gap, "coral"));
  }

  const flow = inFlowChildren(frame.children ?? []);
  if (flow.length < 2) return [];
  const boxes = flow.map((child) => worldBoxOf(child, originOf, matrixOf));
  const main = layout.direction === "column" ? "y" : "x";
  const mainStart = (b: Rect) => (main === "x" ? b.x : b.y);
  const mainEnd = (b: Rect) => (main === "x" ? b.x + b.width : b.y + b.height);
  const crossStart = (b: Rect) => (main === "x" ? b.y : b.x);
  const crossEnd = (b: Rect) => (main === "x" ? b.y + b.height : b.x + b.width);

  const lines = groupFlexLines(boxes, main);

  const out: SpacingBand[] = [];
  const between = (a: Rect, b: Rect, along: "main" | "cross") => {
    const m0 = along === "main" ? mainEnd(a) : Math.min(mainStart(a), mainStart(b));
    const m1 = along === "main" ? mainStart(b) : Math.max(mainEnd(a), mainEnd(b));
    const c0 = along === "main" ? Math.min(crossStart(a), crossStart(b)) : crossEnd(a);
    const c1 = along === "main" ? Math.max(crossEnd(a), crossEnd(b)) : crossStart(b);
    const thickness = along === "main" ? m1 - m0 : c1 - c0;
    if (thickness < -EPS) return;
    const rect: Rect =
      main === "x"
        ? { x: m0, y: c0, width: Math.max(0, m1 - m0), height: c1 - c0 }
        : { x: c0, y: m0, width: c1 - c0, height: Math.max(0, m1 - m0) };
    out.push(band(rect, gap, "coral"));
  };

  if (axis === main) {
    for (const line of lines) {
      const sorted = [...line].sort((a, b) => mainStart(a) - mainStart(b));
      for (let i = 0; i < sorted.length - 1; i++) between(sorted[i], sorted[i + 1], "main");
    }
    return out;
  }

  const extent = (line: Rect[]) => line.reduce((acc, b) => union(acc, b), line[0]);
  for (let i = 0; i < lines.length - 1; i++) between(extent(lines[i]), extent(lines[i + 1]), "cross");
  return out;
}

function gridGapBands(
  frame: FrameElement,
  axis: "x" | "y",
  gap: number,
  originOf: OriginOf,
  matrixOf?: MatrixOf
): SpacingBand[] {
  const layout = layoutOf(frame)!;
  const flow = inFlowChildren(frame.children ?? []);
  if (flow.length < 2) return [];
  const [, pr, , pl] = resolveContentInsets(frame, layout.padding);
  const contentW = Math.max(0, frame.width - pl - pr);
  const columns = gridColumnTracks(layout, contentW).sizes.length;
  const placements = gridPlacements(layout, flow.map((c) => c["grid-area"]), columns);

  const cells = flow.map((child, i) => {
    const world = worldBoxOf(child, originOf, matrixOf);
    return {
      span: axis === "x" ? placements[i].colSpan : placements[i].rowSpan,
      index: axis === "x" ? placements[i].col : placements[i].row,
      start: axis === "x" ? world.x : world.y,
      end: axis === "x" ? world.x + world.width : world.y + world.height,
      box: world
    };
  });

  const byTrack = new Map<number, typeof cells>();
  for (const cell of cells) {
    const list = byTrack.get(cell.index) ?? [];
    list.push(cell);
    byTrack.set(cell.index, list);
  }

  const edgeOf = (list: typeof cells, side: "start" | "end") => {
    const span1 = list.filter((c) => c.span === 1);
    if (span1.length === 0) return null;
    return side === "start"
      ? Math.min(...span1.map((c) => c.start))
      : Math.max(...span1.map((c) => c.end));
  };

  const out: SpacingBand[] = [];
  for (const index of [...byTrack.keys()].sort((a, b) => a - b)) {
    const here = byTrack.get(index)!;
    const next = byTrack.get(index + 1);
    if (!next) continue;
    const a = edgeOf(here, "end");
    const b = edgeOf(next, "start");
    if (a === null || b === null || b - a < -EPS) continue;
    const cross = here.concat(next).reduce((acc, c) => union(acc, c.box), here[0].box);
    const rect: Rect = axis === "x"
      ? { x: a, y: cross.y, width: b - a, height: cross.height }
      : { x: cross.x, y: a, width: cross.width, height: b - a };
    out.push(band(rect, gap, "coral"));
  }
  return out;
}

export function spacingBands(
  scrub: SpacingScrub,
  el: DesignElement,
  originOf: OriginOf,
  matrixOf?: MatrixOf
): SpacingBand[] {
  const local = elementAABB(el);
  const box: Rect =
    matrixOf?.(el) != null
      ? transformBoundsToAABB(local, matrixOf(el))!
      : { x: local.x + originOf(el).x, y: local.y + originOf(el).y, width: local.width, height: local.height };

  if (scrub.kind === "margin") {
    return marginBands(box, resolveQuad(el.margin), scrub.sides);
  }

  if (el.type !== "frame" || !layoutOf(el)) return [];
  if (scrub.kind === "padding") {
    return paddingBands(box, resolveQuad(layoutOf(el)!.padding), scrub.sides);
  }

  const layout = layoutOf(el)!;
  if (layout.mode === "grid") {
    const axis = scrub.axis ?? "x";
    return gridGapBands(el, axis, gapOf(layout, axis), originOf, matrixOf);
  }
  const isRow = layout.direction !== "column";
  const axis = scrub.axis ?? (isRow ? "x" : "y");
  return flexGapBands(el, axis, gapOf(layout, axis), originOf, matrixOf);
}

function gapOf(layout: AutoLayout, axis: "x" | "y"): number {
  return (axis === "x" ? layout.columnGap : layout.rowGap) ?? layout.gap ?? 0;
}

function resolveQuad(raw: unknown): Quad {
  if (Array.isArray(raw) && raw.length === 4) return [raw[0] ?? 0, raw[1] ?? 0, raw[2] ?? 0, raw[3] ?? 0];
  const v = typeof raw === "number" ? raw : 0;
  return [v, v, v, v];
}