import { DesignElement } from "../dsl/types";
import { Rect } from "./bounds";
import type { SmartGapHandle, SmartSelectionInfo } from "./smart-selection";

export const EVEN_SPACING_TOLERANCE = 1;

export function gapsMatch(handles: SmartGapHandle[], axis: "x" | "y"): boolean {
  const gaps = handles.filter((h) => h.axis === axis).map((h) => h.gap);
  if (gaps.length <= 1) return true;
  return Math.max(...gaps) - Math.min(...gaps) <= EVEN_SPACING_TOLERANCE;
}

export function gridAxesEven(
  matrix: (DesignElement | null)[][],
  boxOf: (el: DesignElement) => Rect
): { x: boolean; y: boolean } {
  const boxes = new Map<string, Rect>();
  const box = (el: DesignElement): Rect => {
    let r = boxes.get(el.id);
    if (!r) boxes.set(el.id, (r = boxOf(el)));
    return r;
  };
  const present = (line: (DesignElement | null)[]) => line.filter((el): el is DesignElement => !!el);
  const aligned = (values: number[]) =>
    values.length <= 1 ||
    Math.max(...values) - Math.min(...values) <= EVEN_SPACING_TOLERANCE;

  const columns = Array.from({ length: matrix[0]?.length ?? 0 }, (_, c) =>
    present(matrix.map((row) => row[c]))
  );
  return {
    x: columns.every((line) => aligned(present(line).map((el) => box(el).x))),
    y: matrix.every((row) => aligned(present(row).map((el) => box(el).y)))
  };
}

export function gapMean(boxes: readonly Rect[], axis: "x" | "y"): number | null {
  if (boxes.length < 2) return null;
  const lead = axis === "x" ? (b: Rect) => b.x : (b: Rect) => b.y;
  const size = axis === "x" ? (b: Rect) => b.width : (b: Rect) => b.height;
  const ordered = [...boxes].sort((a, b) => lead(a) - lead(b));
  let total = 0;
  for (let i = 1; i < ordered.length; i++) {
    total += lead(ordered[i]) - lead(ordered[i - 1]) - size(ordered[i - 1]);
  }
  return total / (ordered.length - 1);
}

export function inferGap(boxes: readonly Rect[]): number | null {
  if (boxes.length < 2) return null;
  const span = (axis: "x" | "y") => {
    const lead = axis === "x" ? (b: Rect) => b.x : (b: Rect) => b.y;
    const size = axis === "x" ? (b: Rect) => b.width : (b: Rect) => b.height;
    let min = Infinity;
    let max = -Infinity;
    let total = 0;
    for (const b of boxes) {
      min = Math.min(min, lead(b));
      max = Math.max(max, lead(b) + size(b));
      total += size(b);
    }
    return max - min - total;
  };
  const mean = gapMean(boxes, span("x") >= span("y") ? "x" : "y");
  return mean === null ? null : Math.round(mean);
}

export function tidySpacing(
  info: SmartSelectionInfo,
  boxOf: (el: DesignElement) => Rect,
  axis?: "x" | "y"
): Map<string, { dx: number; dy: number }> | null {
  if (info.parentFrame) return null;

  const deltas = new Map<string, { dx: number; dy: number }>();

  if (info.axis === "grid" && info.grid) {
    const wanted = axis ? [axis] : (["x", "y"] as const);
    for (const a of wanted) if (!alignGrid(info.grid.matrix, a, boxOf, deltas)) return null;
    return deltas.size > 0 ? deltas : null;
  }

  if (!spread(info.sortedElements, info.axis === "y" ? "y" : "x", boxOf, deltas)) return null;
  return deltas;
}

function spread(
  ordered: DesignElement[],
  axis: "x" | "y",
  boxOf: (el: DesignElement) => Rect,
  deltas: Map<string, { dx: number; dy: number }>
): boolean {
  if (ordered.length < 3) return false;
  const boxes = ordered.map(boxOf);
  const meanGap = gapMean(boxes, axis);
  if (meanGap === null) return false;
  const lead = (b: Rect) => (axis === "x" ? b.x : b.y);
  const size = (b: Rect) => (axis === "x" ? b.width : b.height);

  let cursor = lead(boxes[0]);
  for (let i = 1; i < boxes.length; i++) {
    cursor += size(boxes[i - 1]) + meanGap;
    const shift = Math.round(cursor - lead(boxes[i]));
    add(deltas, ordered[i].id, axis, shift);
  }
  return true;
}

function alignGrid(
  matrix: (DesignElement | null)[][],
  axis: "x" | "y",
  boxOf: (el: DesignElement) => Rect,
  deltas: Map<string, { dx: number; dy: number }>
): boolean {
  const lines =
    axis === "x"
      ? Array.from({ length: matrix[0]?.length ?? 0 }, (_, c) => matrix.map((row) => row[c]))
      : matrix;

  let moved = false;
  for (const line of lines) {
    const cells = line.filter((el): el is DesignElement => !!el);
    if (cells.length < 2) continue;
    const lead = (el: DesignElement) => {
      const b = boxOf(el);
      return axis === "x" ? b.x : b.y;
    };
    const anchor = lead(cells[0]);
    for (const el of cells.slice(1)) {
      const shift = Math.round(anchor - lead(el));
      if (shift === 0) continue;
      add(deltas, el.id, axis, shift);
      moved = true;
    }
  }
  return moved;
}

function add(
  deltas: Map<string, { dx: number; dy: number }>,
  id: string,
  axis: "x" | "y",
  shift: number
) {
  const prev = deltas.get(id) ?? { dx: 0, dy: 0 };
  deltas.set(id, axis === "x" ? { dx: prev.dx + shift, dy: prev.dy } : { dx: prev.dx, dy: prev.dy + shift });
}
