import { AutoLayout, AutoLayoutFields, ContainerElement, DesignElement, FrameElement, LayoutCell, TextElement, TrackSize } from "../dsl/types";
import { alignSelfOf, layoutOf } from "../dsl/layout-flat";
import { MAX_GRID_TRACKS } from "../dsl/normalize/auto-layout";
import { envelopeOf, placeChildAt } from "../geometry/element-bounds";
import { axisIsPinned, resolveAxis } from "../geometry/resolve-axis";
import { measureText } from "../geometry/text-measure";
import {
  ChildSizeResolver,
  childEnvelope,
  clampAxis,
  hugsAxis,
  maxFrom,
  resolveContentInsets,
  resolveMargin,
  round2,
  sizeForEnvelope
} from "./box";
import { resolveTextSizing, textSpec } from "./text-sizing";

const MIN_CELL_SIZE = 1;

export const EMPTY_GRID_CELL_SIZE = 24;

const columnGapOf = (layout: AutoLayout): number => layout.columnGap ?? layout.gap ?? 0;
const rowGapOf = (layout: AutoLayout): number => layout.rowGap ?? layout.gap ?? 0;

export function gridColumnCount(layout: AutoLayout, contentW: number): number {
  if (layout.columnSizes && layout.columnSizes.length > 0) {
    return Math.min(MAX_GRID_TRACKS, layout.columnSizes.length);
  }
  const colGap = columnGapOf(layout);
  if ((layout.columnsMode ?? "fixed") === "auto") {
    const min = Math.max(1, layout.columnWidthMin ?? 100);

    return Math.min(MAX_GRID_TRACKS, Math.max(1, Math.floor((contentW + colGap) / (min + colGap))));
  }
  return Math.min(MAX_GRID_TRACKS, Math.max(1, Math.round(layout.columns ?? 2)));
}

export interface GridTracks {
  
  offsets: number[];
  sizes: number[];
}

export function trackPx(track: TrackSize): number | undefined {
  return typeof track === "number" ? Math.max(0, track) : undefined;
}

export function trackFr(track: TrackSize): number {
  return typeof track === "number" ? 0 : Math.max(0, track.fr);
}

export function resolveTracks(
  tracks: TrackSize[],
  content: number,
  gap: number
): number[] {
  const list = tracks.slice(0, MAX_GRID_TRACKS);
  const fixed = list.reduce<number>((sum, t) => sum + (trackPx(t) ?? 0), 0);
  const weights = list.reduce<number>((sum, t) => sum + trackFr(t), 0);
  const leftover = Math.max(0, content - Math.max(0, list.length - 1) * gap - fixed);
  return list.map((t) => {
    const px = trackPx(t);
    if (px !== undefined) return px;
    return weights > 0 ? (leftover * trackFr(t)) / weights : 0;
  });
}

export function gridColumnTracks(layout: AutoLayout, contentW: number): GridTracks {
  const explicit = layout.columnSizes;
  const gap = columnGapOf(layout);
  if (explicit && explicit.length > 0) {
    const sizes = resolveTracks(explicit, contentW, gap);
    const offsets: number[] = [];
    let acc = 0;
    for (const size of sizes) {
      offsets.push(acc);
      acc += size + gap;
    }
    return { offsets, sizes };
  }
  const columns = gridColumnCount(layout, contentW);
  const cellW = Math.max(MIN_CELL_SIZE, (contentW - (columns - 1) * gap) / columns);
  return {
    offsets: Array.from({ length: columns }, (_, i) => i * (cellW + gap)),
    sizes: new Array(columns).fill(cellW)
  };
}

export function gridSpanWidth(tracks: GridTracks, col: number, span: number, gap: number): number {
  const end = Math.min(tracks.sizes.length, col + Math.max(1, span));
  let width = 0;
  for (let i = col; i < end; i++) width += tracks.sizes[i];
  return Math.max(MIN_CELL_SIZE, width + Math.max(0, end - col - 1) * gap);
}

export function equalGridRowHeight(layout: AutoLayout, contentH: number, rows: number): number {
  const rowGap = rowGapOf(layout);
  return Math.max(MIN_CELL_SIZE, (Math.max(0, contentH) - (rows - 1) * rowGap) / rows);
}

export function gridCellWidth(layout: AutoLayout, contentW: number): number {
  const tracks = gridColumnTracks(layout, contentW);
  return Math.max(MIN_CELL_SIZE, tracks.sizes[0] ?? MIN_CELL_SIZE);
}

export function gridRowCount(
  layout: AutoLayout,
  contentW: number,
  childCount: number,
  cells?: Array<LayoutCell | undefined>
): { rows: number; used: number } {
  const columns = gridColumnCount(layout, contentW);
  const derived = Math.min(MAX_GRID_TRACKS, Math.max(1, Math.ceil(childCount / columns)));

  const explicitRows = Math.max(Math.round(layout.rows ?? 0), layout.rowSizes?.length ?? 0);
  const rows = explicitRows
    ? Math.min(MAX_GRID_TRACKS, Math.max(Math.max(1, explicitRows), derived))
    : derived;

  if (cells && cells.length > 0) {
    let lastRow = 0;
    for (const placement of gridPlacements(layout, cells, columns)) {
      lastRow = Math.max(lastRow, placement.row + placement.rowSpan - 1);
    }
    const totalRows = Math.min(MAX_GRID_TRACKS, Math.max(rows, lastRow + 1));
    return { rows: totalRows, used: Math.min(totalRows, lastRow + 1) };
  }

  const placement = layout.placement ?? "row";

  let lastRow = 0;
  for (let i = 0; i < childCount; i++) {
    const row = gridCellIndex(i, columns, rows, placement).row;
    if (row > lastRow) lastRow = row;
  }
  return { rows, used: Math.min(rows, childCount === 0 ? 0 : lastRow + 1) };
}

export function gridCellIndex(
  i: number,
  columns: number,
  rows: number,
  placement: AutoLayout["placement"]
): { col: number; row: number } {
  if (placement === "column") {
    return { row: i % rows, col: Math.floor(i / rows) };
  }
  return { col: i % columns, row: Math.floor(i / columns) };
}

export interface GridPlacement {
  col: number;
  row: number;
  colSpan: number;
  rowSpan: number;
  
  explicit: boolean;
}

export function gridPlacements(
  layout: AutoLayout,
  cells: Array<LayoutCell | undefined>,
  columns: number
): GridPlacement[] {
  const flow: NonNullable<AutoLayout["placement"]> = layout.placement ?? "row";
  const cols = Math.max(1, columns);

  let maxRowSpan = 1;
  for (const cell of cells) maxRowSpan = Math.max(maxRowSpan, Math.min(MAX_GRID_TRACKS, Math.max(1, Math.round(cell?.rowSpan ?? 1))));

  const base = Math.max(1, Math.round(layout.rows ?? 0), Math.ceil(cells.length / cols));
  const rowBound = Math.min(MAX_GRID_TRACKS, base + cells.length + maxRowSpan);

  const rowStride = flow === "column" ? Math.max(1, Math.round(layout.rows ?? 0), base) : 1;
  const slotAt = (i: number) =>
    flow === "column"
      ? { col: Math.floor(i / rowStride), row: i % rowStride }
      : { col: i % cols, row: Math.floor(i / cols) };

  const taken = new Set<number>();
  const key = (row: number, col: number) => row * MAX_GRID_TRACKS + col;
  const free = (col: number, row: number, colSpan: number, rowSpan: number): boolean => {
    if (col + colSpan > cols || row + rowSpan > rowBound) return false;
    for (let r = row; r < row + rowSpan; r++) {
      for (let c = col; c < col + colSpan; c++) {
        if (taken.has(key(r, c))) return false;
      }
    }
    return true;
  };

  const out: GridPlacement[] = [];
  let cursor = 0;

  for (const cell of cells) {
    const colSpan = Math.min(cols, Math.max(1, Math.round(cell?.columnSpan ?? 1)));
    const rowSpan = Math.min(MAX_GRID_TRACKS, Math.max(1, Math.round(cell?.rowSpan ?? 1)));
    const wantCol = cell?.column === undefined ? undefined : Math.max(0, Math.min(cols - colSpan, Math.round(cell.column) - 1));
    const wantRow = cell?.row === undefined ? undefined : Math.max(0, Math.round(cell.row) - 1);
    const explicit = wantCol !== undefined || wantRow !== undefined;

    let placed: GridPlacement | undefined;

    const start = explicit ? 0 : cursor;
    for (let i = start; i < (rowBound + 1) * (cols + 1); i++) {
      const slot = slotAt(i);
      if (slot.row >= rowBound) break;
      if (slot.col >= cols) continue;
      if (wantCol !== undefined && slot.col !== wantCol) continue;
      if (wantRow !== undefined && slot.row !== wantRow) continue;
      if (!free(slot.col, slot.row, colSpan, rowSpan)) continue;
      placed = { col: slot.col, row: slot.row, colSpan, rowSpan, explicit };
      if (!explicit) cursor = i + 1;
      break;
    }

    if (!placed) {
      const row = Math.min(rowBound - 1, out.reduce((max, p) => Math.max(max, p.row + p.rowSpan), 0));
      placed = { col: wantCol ?? 0, row: Math.max(0, row), colSpan, rowSpan, explicit };
    }

    for (let r = placed.row; r < placed.row + placed.rowSpan; r++) {
      for (let c = placed.col; c < placed.col + placed.colSpan; c++) taken.add(key(r, c));
    }
    out.push(placed);
  }

  return out;
}

export interface GridRowGeometry {
  
  rows: number;
  
  usedRows: number;
  heights: number[];
  
  topOffsets: number[];
}

export function gridRowGeometry(
  frameEl: ContainerElement,
  layout: AutoLayout,
  children: DesignElement[],
  placements: GridPlacement[],
  resolveChild?: ChildSizeResolver
): GridRowGeometry {
  const [pt, , pb] = resolveContentInsets(frameEl, layout.padding);
  const rowGap = rowGapOf(layout);
  const reachedRows = placements.reduce((max, p) => Math.max(max, p.row + p.rowSpan), 0);
  const authoredRows = Math.max(Math.round(layout.rows ?? 0), layout.rowSizes?.length ?? 0);
  const rows = Math.min(MAX_GRID_TRACKS, Math.max(1, reachedRows, authoredRows));

  const heights: number[] = new Array(rows).fill(0);
  const sizedRows = layout.rowSizes;
  if (sizedRows && sizedRows.length >= rows) {

    const resolved = resolveTracks(sizedRows, Math.max(0, frameEl.height - pt - pb), rowGap);
    for (let r = 0; r < rows; r++) heights[r] = resolved[r] ?? 0;
  } else if (hugsAxis(frameEl, "height")) {
    const sized = children.map((child, i) => {
      const { row, rowSpan } = placements[i];
      const m = resolveMargin(child.margin);
      const outer = Math.max(0, m.top + childEnvelope(child, resolveChild).height + m.bottom);
      const last = Math.max(row, Math.min(rows - 1, row + rowSpan - 1));
      return { row, span: last - row + 1, last, outer };
    });
    for (const item of sized) {
      if (item.span === 1) heights[item.row] = Math.max(heights[item.row], item.outer);
    }
    const spanned = sized.filter((item) => item.span > 1).sort((a, b) => a.span - b.span || a.row - b.row);
    for (const item of spanned) {
      let have = (item.span - 1) * rowGap;
      for (let r = item.row; r <= item.last; r++) have += heights[r];
      if (have < item.outer) heights[item.last] += item.outer - have;
    }
    let filled = 0;
    for (const h of heights) if (h > 0.5) filled = Math.max(filled, h);
    const reserved = filled > 0.5 ? filled : EMPTY_GRID_CELL_SIZE;
    for (let r = 0; r < rows; r++) if (heights[r] <= 0.5) heights[r] = reserved;
  } else {
    const cellH = equalGridRowHeight(layout, Math.max(0, frameEl.height - pt - pb), rows);
    for (let r = 0; r < rows; r++) heights[r] = cellH;
  }

  const topOffsets: number[] = [];
  let acc = 0;
  for (let r = 0; r < rows; r++) {
    topOffsets.push(acc);
    acc += heights[r] + rowGap;
  }
  return { rows, usedRows: Math.max(0, Math.min(rows, reachedRows)), heights, topOffsets };
}

export interface GridCellRect {
  
  column: number;
  row: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export const MAX_GRID_CELL_RECTS = 240;

export function gridCellRects(frameEl: ContainerElement, limit = MAX_GRID_CELL_RECTS): GridCellRect[] {
  const layout = layoutOf(frameEl as AutoLayoutFields);
  if (!layout || layout.mode !== "grid" || layout.masonry === true) return [];
  const [pt, pr, , pl] = resolveContentInsets(frameEl, layout.padding);
  const tracks = gridColumnTracks(layout, Math.max(0, frameEl.width - pl - pr));
  const children = (frameEl.children ?? []).filter((c) => c.visible !== false && c.position !== "absolute");
  const placements = gridPlacements(
    layout,
    children.map((child) => child["grid-area"]),
    tracks.sizes.length
  );
  const { heights, topOffsets } = gridRowGeometry(frameEl, layout, children, placements);
  if (tracks.sizes.length * heights.length > limit) return [];

  const cells: GridCellRect[] = [];
  for (let r = 0; r < heights.length; r++) {
    for (let c = 0; c < tracks.sizes.length; c++) {
      cells.push({
        column: c,
        row: r,
        x: pl + tracks.offsets[c],
        y: pt + topOffsets[r],
        width: tracks.sizes[c],
        height: heights[r]
      });
    }
  }
  return cells;
}

export function applyGridLayout(
  frameEl: FrameElement,
  rawChildren: DesignElement[],
  resolveChild?: ChildSizeResolver
): FrameElement {
  const layout = layoutOf(frameEl)!;
  const [pt, pr, pb, pl] = resolveContentInsets(frameEl, layout.padding);
  const columnsMode = layout.columnsMode ?? "fixed";
  const colGap = layout.columnGap ?? layout.gap ?? 0;
  const rowGap = layout.rowGap ?? layout.gap ?? 0;
  const cellAlign = layout.cellAlign ?? "stretch";

  const hugHeight = hugsAxis(frameEl, "height");

  const hugWidth = hugsAxis(frameEl, "width") && columnsMode !== "auto";

  const authoredContentW = Math.max(0, frameEl.width - pl - pr);

  const explicitTracks = Boolean(layout.columnSizes && layout.columnSizes.length > 0);
  let tracks = gridColumnTracks(layout, authoredContentW);
  const columns = tracks.sizes.length;
  const masonry = layout.masonry === true;

  const placements = gridPlacements(layout, rawChildren.map((child) => child["grid-area"]), columns);
  const cellWidthAt = (i: number): number =>
    gridSpanWidth(tracks, placements[i].col, placements[i].colSpan, colGap);

  const measured = rawChildren.map((child, i) =>
    child.type === "text" ? resolveTextSizing(child, hugWidth ? Infinity : cellWidthAt(i)) : child
  );

  if (hugWidth && !explicitTracks) {

    const widest = measured.reduce((max, child) => {
      const m = resolveMargin(child.margin);
      const e = childEnvelope(child, resolveChild);
      return Math.max(max, e.width + m.left + m.right);
    }, MIN_CELL_SIZE);
    const offsets: number[] = [];
    let acc = 0;
    for (let i = 0; i < columns; i++) {
      offsets.push(acc);
      acc += widest + colGap;
    }
    tracks = { offsets, sizes: new Array(columns).fill(widest) };
  }

  const children = measured.map((child, i) => {
    if (child.type !== "text") return child;
    const m = resolveMargin(child.margin);
    const mode = resolveAxis(child, frameEl, "width");
    const stretched =
      mode === "fill" || (cellAlign === "stretch" && mode === "fixed" && !axisIsPinned(child, "width"));
    const paintedWidth = clampAxis(
      child,
      "width",
      stretched ? Math.max(0, cellWidthAt(i) - m.left - m.right) : child.width
    );
    if (paintedWidth === child.width) return child;
    const height = measureText(child.content, textSpec(child.style, (child as TextElement).spans), paintedWidth).height;
    return height === child.height ? child : { ...child, height };
  });

  if (masonry) {
    return applyMasonryLayout(frameEl, children, {
      columns,
      cellW: tracks.sizes[0] ?? MIN_CELL_SIZE,
      colGap,
      rowGap,
      pt,
      pb,
      pl,
      pr,
      cellAlign,
      hugWidth
    });
  }

  const { rows, heights: rowHeights, topOffsets: rowTopOffsets } = gridRowGeometry(
    frameEl,
    layout,
    children,
    placements,
    resolveChild
  );

  const laidOutChildren = children.map((child, i) => {
    const { col, row, colSpan, rowSpan } = placements[i];
    const x0 = pl + tracks.offsets[col];
    const lastRow = Math.max(row, Math.min(rows - 1, row + rowSpan - 1));
    const cellW = gridSpanWidth(tracks, col, colSpan, colGap);
    let rowH = Math.max(0, lastRow - row) * rowGap;
    for (let r = row; r <= lastRow; r++) rowH += rowHeights[r];
    const y0 = pt + rowTopOffsets[row];

    const align = alignSelfOf(child) ?? cellAlign;
    const m = resolveMargin(child.margin);

    const innerW = Math.max(0, cellW - m.left - m.right);
    const innerH = Math.max(0, rowH - m.top - m.bottom);
    const childWidthMode = resolveAxis(child, frameEl, "width");
    const childHeightMode = resolveAxis(child, frameEl, "height");
    const stretchW =
      childWidthMode === "fill" || (align === "stretch" && childWidthMode === "fixed" && !axisIsPinned(child, "width"));
    const stretchH =
      childHeightMode === "fill" || (align === "stretch" && childHeightMode === "fixed" && !axisIsPinned(child, "height"));

    const baseW = clampAxis(child, "width", child.width);
    const baseH = clampAxis(child, "height", child.height);
    const w = stretchW
      ? clampAxis(child, "width", sizeForEnvelope(child, innerW, baseH, baseW, "x"))
      : baseW;
    const h = stretchH
      ? clampAxis(child, "height", sizeForEnvelope(child, innerH, w, baseH, "y"))
      : baseH;
    const env = envelopeOf(child, w, h);

    let x = x0 + m.left;
    let y = y0 + m.top;
    if (align === "center") {
      x = x0 + m.left + (innerW - env.width) / 2;
      y = y0 + m.top + (innerH - env.height) / 2;
    } else if (align === "end") {
      x = x0 + m.left + innerW - env.width;
      y = y0 + m.top + innerH - env.height;
    }

    return placeChildAt(child, x - env.left, y - env.top, Math.max(0, w), Math.max(0, h));
  });

  let finalWidth = frameEl.width;
  let finalHeight = frameEl.height;
  if (hugWidth) {
    const spanned = Math.max(0, columns - 1) * colGap;
    finalWidth = round2(
      clampAxis(frameEl, "width", tracks.sizes.reduce((total, size) => total + size, 0) + spanned + pl + pr)
    );
  }
  if (hugHeight) {

    finalHeight = round2(
      clampAxis(
        frameEl,
        "height",
        rowHeights.reduce((a, h) => a + h, 0) +
          Math.max(0, rows - 1) * rowGap +
          pt +
          pb
      )
    );
  }

  return {
    ...frameEl,
    width: finalWidth,
    height: finalHeight,
    children: laidOutChildren
  };
}

function applyMasonryLayout(
  frameEl: FrameElement,
  children: DesignElement[],
  opts: {
    columns: number;
    cellW: number;
    colGap: number;
    rowGap: number;
    pt: number;
    pb: number;
    pl: number;
    pr: number;
    cellAlign: AutoLayout["cellAlign"];
    hugWidth: boolean;
  }
): FrameElement {
  const { columns, cellW, colGap, rowGap, pt, pb, pl, pr, cellAlign, hugWidth } = opts;
  const columnBottoms = new Array(columns).fill(0);

  const laidOutChildren = children.map((child) => {
    let col = 0;
    for (let c = 1; c < columns; c++) {
      if (columnBottoms[c] < columnBottoms[col] - 1e-6) col = c;
    }
    const align = alignSelfOf(child) ?? cellAlign;
    const m = resolveMargin(child.margin);
    const innerW = Math.max(0, cellW - m.left - m.right);
    const stretchW =
      resolveAxis(child, frameEl, "width") === "fill" ||
      (align === "stretch" && resolveAxis(child, frameEl, "width") === "fixed" && !axisIsPinned(child, "width"));
    const baseW = clampAxis(child, "width", child.width);
    const baseH = clampAxis(child, "height", child.height);
    const w = stretchW
      ? clampAxis(child, "width", sizeForEnvelope(child, innerW, baseH, baseW, "x"))
      : baseW;
    const env = envelopeOf(child, w, baseH);
    let x = pl + col * (cellW + colGap) + m.left;
    if (align === "center") x += (innerW - env.width) / 2;
    else if (align === "end") x += innerW - env.width;

    const y = pt + columnBottoms[col] + m.top;
    columnBottoms[col] += m.top + env.height + m.bottom + rowGap;

    return placeChildAt(child, x - env.left, y - env.top, Math.max(0, w), Math.max(0, baseH));
  });

  const tallest = maxFrom(columnBottoms, 0) - rowGap;
  const finalHeight = hugsAxis(frameEl, "height")
    ? round2(clampAxis(frameEl, "height", Math.max(0, tallest) + pt + pb))
    : frameEl.height;
  const finalWidth = hugWidth
    ? round2(clampAxis(frameEl, "width", columns * cellW + Math.max(0, columns - 1) * colGap + pl + pr))
    : frameEl.width;

  return { ...frameEl, width: finalWidth, height: finalHeight, children: laidOutChildren };
}
