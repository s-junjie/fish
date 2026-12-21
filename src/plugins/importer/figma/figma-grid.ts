
import type { AutoLayout, LayoutCell, TrackSize } from "../../../core/dsl/types";
import { resolveTracks } from "../../_host";
import { parseTrackList, type TrackList } from "../../_shared/import-common/parse-track-list";
import type { FigmaGap, FigmaGridTrack, FigmaNode } from "./figma-types";

const CHILD_ALIGN: Record<string, NonNullable<AutoLayout["cellAlign"]>> = {
  MIN: "start",
  CENTER: "center",
  MAX: "end"
};

const TRACK_TOLERANCE = 0.5;

const round2 = (n: number): number => Math.round(n * 100) / 100;

const num = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

function pluginTracks(tracks: FigmaGridTrack[] | undefined): TrackSize[] | undefined {
  if (!Array.isArray(tracks) || tracks.length === 0) return undefined;
  const out: TrackSize[] = [];
  for (const track of tracks) {
    if (!track || typeof track !== "object") return undefined;
    if (track.type === "FLEX") out.push({ fr: Math.max(0, num(track.value) ?? 1) });
    else if (track.type === "FIXED") out.push(Math.max(0, num(track.value) ?? 0));
    else return undefined;
  }
  return out;
}

function declaredTracks(
  css: string | undefined,
  plugin: FigmaGridTrack[] | undefined
): { tracks?: TrackSize[]; autoFit?: { min: number } } | undefined {
  const structured = pluginTracks(plugin);
  if (structured) return { tracks: structured };
  return parseTrackList(css) as TrackList | undefined;
}

function measuredTracks(
  children: FigmaNode[],
  count: number,
  axis: "x" | "y",
  gap: number
): number[] | undefined {
  if (children.length < count || count <= 0) return undefined;
  const boxes = children
    .map((child) => child.absoluteBoundingBox)
    .filter((b): b is NonNullable<typeof b> => Boolean(b));
  if (boxes.length !== children.length) return undefined;

  const along = (b: NonNullable<FigmaNode["absoluteBoundingBox"]>): number => (axis === "x" ? b.x : b.y);
  const across = (b: NonNullable<FigmaNode["absoluteBoundingBox"]>): number => (axis === "x" ? b.width : b.height);
  const sorted = [...boxes].sort((a, b) => along(a) - along(b));

  const sizes: number[] = [];
  let cursor = along(sorted[0]);
  for (const box of sorted) {
    if (Math.abs(along(box) - cursor) > TRACK_TOLERANCE) return undefined;
    sizes.push(across(box));
    cursor = along(box) + across(box) + gap;
  }
  return sizes.length === count ? sizes : undefined;
}

function planTracks(
  declared: { tracks?: TrackSize[] } | undefined,
  measured: number[] | undefined,
  content: number,
  gap: number,
  count: number
): { sizes?: TrackSize[]; count?: number } {
  const tracks = declared?.tracks;
  const usable = count > 0 && measured !== undefined && measured.length === count;

  if (!usable) {
    if (tracks && tracks.length > 0) return { sizes: tracks.map((t) => (typeof t === "number" ? round2(t) : t)) };
    return count > 0 ? { count } : {};
  }

  const even = Math.abs(Math.max(0, (content - Math.max(0, count - 1) * gap) / count) - (measured[0] ?? -1));
  if (even <= TRACK_TOLERANCE) return { count };

  if (tracks && tracks.length === measured.length) {
    const resolved = resolveTracks(tracks, content, gap);
    if (resolved.every((size, i) => Math.abs(size - measured[i]) <= TRACK_TOLERANCE)) {
      return { sizes: tracks.map((t) => (typeof t === "number" ? round2(t) : t)) };
    }
  }
  return { sizes: measured.map(round2) };
}

function hasHugTrack(tracks: FigmaGridTrack[] | undefined): boolean {
  return Array.isArray(tracks) && tracks.some((t) => t?.type === "HUG");
}

export function mapFigmaGridLayout(node: FigmaNode, gaps?: FigmaGap[]): AutoLayout | undefined {
  if (node.layoutMode !== "GRID") return undefined;
  const report = (property: string, value?: string): void => {
    gaps?.push({ id: node.id, name: node.name || node.type, property, value });
  };

  const columnGap = num(node.gridColumnGap) ?? 0;
  const rowGap = num(node.gridRowGap) ?? 0;
  const layout: AutoLayout = {
    mode: "grid",
    padding: [node.paddingTop ?? 0, node.paddingRight ?? 0, node.paddingBottom ?? 0, node.paddingLeft ?? 0]
  };
  if (columnGap > 0) layout.columnGap = columnGap;
  if (rowGap > 0) layout.rowGap = rowGap;

  const box = node.absoluteBoundingBox;
  const contentW = box ? Math.max(0, box.width - (node.paddingLeft ?? 0) - (node.paddingRight ?? 0)) : 0;
  const contentH = box ? Math.max(0, box.height - (node.paddingTop ?? 0) - (node.paddingBottom ?? 0)) : 0;
  const children = (node.children ?? []).filter((child) => child.visible !== false);

  const declaredCols = declaredTracks(node.gridColumnsSizing, node.gridColumnSizes);
  const colCount = Math.round(num(node.gridColumnCount) ?? declaredCols?.tracks?.length ?? 0);
  const colPlan = planTracks(
    declaredCols,
    measuredTracks(children, colCount, "x", columnGap),
    contentW,
    columnGap,
    colCount
  );
  if (colPlan.sizes) layout.columnSizes = colPlan.sizes;
  else if (colPlan.count !== undefined) layout.columns = Math.max(1, colPlan.count);

  const declaredRows = declaredTracks(node.gridRowsSizing, node.gridRowSizes);
  const rowCountRaw = num(node.gridRowCount) ?? declaredRows?.tracks?.length;
  const rowCount = rowCountRaw === undefined ? undefined : Math.round(rowCountRaw);
  const rowPlan = planTracks(
    declaredRows,
    rowCount === undefined ? undefined : measuredTracks(children, rowCount, "y", rowGap),
    contentH,
    rowGap,
    rowCount ?? 0
  );
  if (rowPlan.sizes) layout.rowSizes = rowPlan.sizes;
  else if (rowPlan.count !== undefined) layout.rows = Math.max(1, rowPlan.count);

  const centred =
    children.length > 0 &&
    children.every(
      (child) =>
        CHILD_ALIGN[child.gridChildHorizontalAlign ?? ""] === "center" &&
        CHILD_ALIGN[child.gridChildVerticalAlign ?? ""] === "center"
    );
  layout.cellAlign = centred ? "center" : "start";

  if (hasHugTrack(node.gridRowSizes) || hasHugTrack(node.gridColumnSizes)) {
    report("grid:track:HUG", "a HUG grid track sizes to its content, which has no DSL track spelling");
  }
  return layout;
}

export function mapFigmaGridChild(node: FigmaNode): { layoutCell?: LayoutCell } | undefined {
  const column = num(node.gridColumnAnchorIndex);
  const row = num(node.gridRowAnchorIndex);
  const columnSpan = num(node.gridColumnSpan);
  const rowSpan = num(node.gridRowSpan);
  if (column === undefined && row === undefined && columnSpan === undefined && rowSpan === undefined) {
    return undefined;
  }
  const cell: LayoutCell = {};
  if (column !== undefined && column > 0) cell.column = Math.round(column) + 1;
  if (row !== undefined && row > 0) cell.row = Math.round(row) + 1;
  if (columnSpan !== undefined && columnSpan > 1) cell.columnSpan = Math.max(1, Math.round(columnSpan));
  if (rowSpan !== undefined && rowSpan > 1) cell.rowSpan = Math.max(1, Math.round(rowSpan));
  return Object.keys(cell).length > 0 ? { layoutCell: cell } : undefined;
}