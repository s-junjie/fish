import type { AutoLayout, ElementSizing, LayoutCell, SizeMode, TrackSize } from "../dsl/types";
import type { UnmappedSink } from "./html-style";
import { resolveTracks } from "../layout/grid-layout";
import { absolutePx, px } from "./css-values";
import { splitTopLevel } from "./split";

export interface LayoutDecision {
  layout?: AutoLayout;
}

const JUSTIFY: Record<string, NonNullable<AutoLayout["justify"]>> = {
  "flex-start": "start",
  start: "start",
  "flex-end": "end",
  end: "end",
  center: "center",
  "space-between": "space-between",
  "space-around": "space-around",
  "space-evenly": "space-evenly"
};

const ALIGN: Record<string, NonNullable<AutoLayout["align"]>> = {
  "flex-start": "start",
  start: "start",
  "flex-end": "end",
  end: "end",
  center: "center",
  baseline: "baseline"
};

const ALIGN_CONTENT: Record<string, NonNullable<AutoLayout["alignContent"]>> = {
  "flex-start": "start",
  start: "start",
  "flex-end": "end",
  end: "end",
  center: "center",
  "space-between": "space-between",
  "space-around": "space-around",
  "space-evenly": "space-evenly"
};

const lengthOrZero = (raw: string): number => {
  if (!raw || raw === "normal") return 0;
  return Math.max(0, px(raw) ?? 0);
};

const round2 = (n: number): number => Math.round(n * 100) / 100;

function flexLayout(cs: CSSStyleDeclaration, sink: UnmappedSink): LayoutDecision {
  const rawDirection = cs.flexDirection;
  if (rawDirection.endsWith("-reverse")) {
    sink("flex-direction", rawDirection);
    return {};
  }

  const direction: AutoLayout["direction"] = rawDirection.startsWith("row") ? "row" : "column";
  const layout: AutoLayout = { mode: "flex", direction };

  const rowGap = lengthOrZero(cs.rowGap);
  const columnGap = lengthOrZero(cs.columnGap);
  const mainGap = direction === "row" ? columnGap : rowGap;
  const crossGap = direction === "row" ? rowGap : columnGap;
  if (mainGap > 0) layout.gap = mainGap;
  if (crossGap !== mainGap) {
    if (direction === "row") layout.rowGap = crossGap;
    else layout.columnGap = crossGap;
  }

  const justify = JUSTIFY[cs.justifyContent];
  if (justify) layout.justify = justify;
  else if (cs.justifyContent !== "normal") sink("justify-content", cs.justifyContent);

  const align = ALIGN[cs.alignItems];
  if (align) layout.align = align;
  else if (cs.alignItems !== "normal" && cs.alignItems !== "stretch") sink("align-items", cs.alignItems);

  if (cs.flexWrap === "wrap") layout.wrap = "wrap";
  else if (cs.flexWrap !== "nowrap") sink("flex-wrap", cs.flexWrap);

  const alignContent = ALIGN_CONTENT[cs.alignContent];
  if (alignContent) layout.alignContent = alignContent;
  else if (cs.alignContent !== "normal" && cs.alignContent !== "stretch") sink("align-content", cs.alignContent);

  return { layout };
}

const CELL_ALIGN: Record<string, NonNullable<AutoLayout["cellAlign"]>> = {
  normal: "stretch",
  stretch: "stretch",
  start: "start",
  "flex-start": "start",
  center: "center",
  end: "end",
  "flex-end": "end"
};

function gridLayout(
  cs: CSSStyleDeclaration,
  sink: UnmappedSink,
  content: { width: number; height: number },
  authored?: (property: string) => string | undefined
): LayoutDecision {
  const used = trackSizes(cs.gridTemplateColumns);
  if (used.length === 0 && !authored) {
    sink("grid-template-columns", cs.gridTemplateColumns);
    return {};
  }
  const declared = parseTrackList(authored?.("grid-template-columns"));
  if (authored?.("grid-template-columns") && !declared) {
    sink("grid-template-columns", authored("grid-template-columns") as string);
  }
  if (used.length === 0) {
    sink("grid-template-columns", cs.gridTemplateColumns);
    return {};
  }
  if (lengthOrZero(cs.gridColumnGap) !== lengthOrZero(cs.gridRowGap)) {
    sink("gap", `row ${cs.gridRowGap} / column ${cs.gridColumnGap}`);
  }

  const columnGap = lengthOrZero(cs.columnGap);
  const rowGap = lengthOrZero(cs.rowGap);
  const plan = trackPlan(declared, used, content.width, columnGap);

  const layout: AutoLayout = { mode: "grid", columns: used.length };
  if (plan.autoFit !== undefined) {
    layout.columnsMode = "auto";
    layout.columnWidthMin = plan.autoFit;
  } else if (plan.sizes) {
    layout.columnSizes = plan.sizes;
  }

  const declaredRows = parseTrackList(authored?.("grid-template-rows"));
  const usedRows = trackSizes(cs.gridTemplateRows);
  const rowPlan = trackPlan(
    declaredRows?.autoFit ? undefined : declaredRows,
    usedRows,
    content.height,
    rowGap
  );
  if (rowPlan.sizes && !uniformShares(rowPlan.sizes)) layout.rowSizes = rowPlan.sizes;
  if (columnGap > 0) layout.columnGap = columnGap;
  if (rowGap > 0) layout.rowGap = rowGap;
  const alignItems = CELL_ALIGN[cs.alignItems];
  const justifyItems = CELL_ALIGN[cs.justifyItems];
  if (alignItems && justifyItems) {
    if (alignItems === justifyItems) {
      if (alignItems !== "stretch") layout.cellAlign = alignItems;
    } else {
      sink("place-items", `${cs.alignItems} ${cs.justifyItems}`);
      if (justifyItems !== "stretch") layout.cellAlign = justifyItems;
    }
  } else if (cs.alignItems === "baseline" || cs.justifyItems === "baseline") {
    sink("place-items", `${cs.alignItems} ${cs.justifyItems}`);
  }

  if (cs.gridAutoFlow === "column" || cs.gridAutoFlow === "column dense") layout.placement = "column";
  if (cs.gridAutoFlow.endsWith("dense")) sink("grid-auto-flow", cs.gridAutoFlow);

  if (!isContentDefault(cs.justifyContent)) sink("justify-content", cs.justifyContent);
  if (!isContentDefault(cs.alignContent)) sink("align-content", cs.alignContent);

  const autoRows = authored?.("grid-auto-rows");
  if (autoRows && autoRows !== "auto") sink("grid-auto-rows", autoRows);

  return { layout };
}

function isContentDefault(value: string): boolean {
  return value === "normal" || value === "stretch" || value === "start" || value === "flex-start" || value === "auto";
}

function trackSizes(raw: string): number[] {
  if (!raw || raw === "none") return [];
  return raw
    .split(/\s+/)
    .map((t) => px(t))
    .filter((n): n is number => n !== undefined);
}

export interface TrackList {
  tracks?: TrackSize[];
  autoFit?: { min: number };
}

export function parseTrackList(raw: string | undefined): TrackList | undefined {
  if (!raw || raw === "none") return undefined;
  const list: TrackList = {};
  const tracks = expandTracks(splitTopLevel(raw), list);
  if (list.autoFit) return list;
  return tracks && tracks.length > 0 ? { tracks } : undefined;
}

function uniformShares(tracks: TrackSize[]): boolean {
  if (tracks.length === 0) return false;
  const [first] = tracks;
  const same = (t: TrackSize): boolean =>
    typeof first === "number"
      ? typeof t === "number" && Math.abs(t - first) <= 0.5
      : typeof t !== "number" && Math.abs(t.fr - first.fr) <= 0.5;
  return tracks.every(same);
}

function trackPlan(
  declared: TrackList | undefined,
  used: number[],
  content: number,
  gap: number
): { sizes?: TrackSize[]; autoFit?: number } {
  if (used.length === 0) return {};
  const measured = (sizes: number[]): boolean =>
    sizes.length === used.length && sizes.every((s, i) => Math.abs(s - used[i]) <= 0.5);
  const even = (count: number): number[] =>
    new Array(count).fill(Math.max(0, (content - Math.max(0, count - 1) * gap) / count));

  if (declared?.autoFit !== undefined) {
    const min = declared.autoFit.min;
    const count = Math.max(1, Math.floor((content + gap) / (min + gap)));
    return count === used.length && measured(even(count)) ? { autoFit: min } : { sizes: used.map(round2) };
  }
  if (!declared?.tracks) {
    return measured(even(used.length)) ? {} : { sizes: used.map(round2) };
  }
  const tracks = declared.tracks;
  if (tracks.length !== used.length) return { sizes: used.map(round2) };
  if (uniformShares(tracks) && measured(even(tracks.length))) return {};
  return measured(resolveTracks(tracks, content, gap)) ? { sizes: tracks } : { sizes: used.map(round2) };
}

function expandTracks(tokens: string[], autoFit?: TrackList): TrackSize[] | undefined {
  const out: TrackSize[] = [];
  for (const token of tokens) {
    const counted = /^repeat\(\s*(\d+)\s*,\s*(.+?)\s*\)$/i.exec(token);
    if (counted) {
      const inner = expandTracks(splitTopLevel(counted[2]), autoFit);
      if (!inner) return undefined;
      for (let i = 0; i < Number(counted[1]); i++) out.push(...inner);
      continue;
    }
    const auto = /^repeat\(\s*auto-(fit|fill)\s*,\s*(.+?)\s*\)$/i.exec(token);
    if (auto) {
      if (auto[1].toLowerCase() !== "fit") return undefined;
      const min = trackMin(auto[2]);
      if (min === undefined) return undefined;
      if (autoFit) autoFit.autoFit = { min };
      return [];
    }
    const track = trackOf(token);
    if (track === undefined) return undefined;
    out.push(track);
  }
  return out;
}

function trackMin(raw: string): number | undefined {
  const minmax = /^minmax\(\s*([^,]+)\s*,/i.exec(raw.trim());
  return lengthOf((minmax ? minmax[1] : raw).trim());
}

function trackOf(token: string): TrackSize | undefined {
  const text = token.trim();
  const weight = /^(-?\d+(?:\.\d+)?)fr$/i.exec(text);
  if (weight) return { fr: Math.max(0, Number(weight[1])) };
  const length = lengthOf(text);
  if (length !== undefined) return length;
  const minmax = /^minmax\(\s*([^,]+)\s*,\s*(.+?)\s*\)$/i.exec(text);
  if (!minmax) return undefined;
  const upper = /^(-?\d+(?:\.\d+)?)fr$/i.exec(minmax[2].trim());
  if (upper) {
    const floor = lengthOf(minmax[1].trim()) ?? 0;
    return floor > 0 ? undefined : { fr: Math.max(0, Number(upper[1])) };
  }
  return undefined;
}

function lengthOf(raw: string): number | undefined {
  const value = absolutePx(raw.trim());
  return value === undefined ? undefined : Math.max(0, value);
}

export function layoutFor(
  cs: CSSStyleDeclaration,
  sink: UnmappedSink,
  content: { width: number; height: number },
  authored?: (property: string) => string | undefined
): LayoutDecision {
  const display = cs.display;
  if (display === "flex" || display === "inline-flex") return flexLayout(cs, sink);
  if (display === "grid" || display === "inline-grid") return gridLayout(cs, sink, content, authored);
  return {};
}

export interface ChildBox {
  width: number;
  height: number;
}

export type AlignSelf = NonNullable<AutoLayout["align"]>;

const ALIGN_SELF: Record<string, AlignSelf> = {
  "flex-start": "start",
  start: "start",
  center: "center",
  "flex-end": "end",
  end: "end",
  stretch: "stretch",
  baseline: "baseline"
};

export interface ChildLayout {
  sizing?: ElementSizing;
  alignSelf?: AlignSelf;
  grow?: number;
  cell?: LayoutCell;
}

function setAxis(sizing: ElementSizing, axis: "width" | "height", mode: SizeMode): void {
  if (axis === "width") sizing.width = mode;
  else if (mode !== "max-content") sizing.height = mode;
}

export function childSizingFor(
  cs: CSSStyleDeclaration,
  layout: AutoLayout,
  container: ChildBox,
  child: ChildBox,
  sink: UnmappedSink
): ChildLayout {
  const sizing: ElementSizing = {};
  const result: ChildLayout = {};
  const isRow = layout.mode === "flex" && layout.direction === "row";
  const mainAxis: "width" | "height" = layout.mode === "grid" ? "width" : isRow ? "width" : "height";
  const crossAxis: "width" | "height" = mainAxis === "width" ? "height" : "width";

  if (layout.mode === "flex") {
    const grow = Number.parseFloat(cs.flexGrow);
    if (Number.isFinite(grow) && grow > 0) {
      setAxis(sizing, mainAxis, "fill");
      if (grow !== 1) result.grow = grow;
    }

    const shrink = Number.parseFloat(cs.flexShrink);
    if (Number.isFinite(shrink) && shrink !== 1 && shrink !== 0) sink("flex-shrink", cs.flexShrink);
  }

  const alignSelf = cs.alignSelf;
  if (alignSelf && alignSelf !== "auto") {
    const mapped = ALIGN_SELF[alignSelf];
    if (mapped === "stretch") setAxis(sizing, crossAxis, "fill");
    else if (mapped) result.alignSelf = mapped;
    else sink("align-self", alignSelf);
  } else if (cs.alignItems === "stretch" || cs.alignItems === "normal" || layout.mode === "grid") {
    const measured = crossAxis === "width" ? child.width : child.height;
    const available = crossAxis === "width" ? container.width : container.height;
    if (available > 0 && Math.abs(measured - available) <= 0.5) setAxis(sizing, crossAxis, "fill");
  }

  const order = Number.parseFloat(cs.order);
  if (Number.isFinite(order) && order !== 0) sink("order", cs.order);

  for (const [property, raw, key] of [
    ["min-width", cs.minWidth, "minWidth"],
    ["max-width", cs.maxWidth, "maxWidth"],
    ["min-height", cs.minHeight, "minHeight"],
    ["max-height", cs.maxHeight, "maxHeight"]
  ] as const) {
    if (!raw || raw === "none" || raw === "auto") continue;
    const value = absolutePx(raw);
    if (value === undefined) {
      sink(property, raw);
      continue;
    }
    if (value > 0) sizing[key] = round2(value);
  }

  if (layout.mode === "grid") {
    const cell = cellOf(cs, layout, sink);
    if (cell) result.cell = cell;
    const justifySelf = cs.justifySelf;
    if (justifySelf && justifySelf !== "auto" && justifySelf !== "normal" && justifySelf !== "stretch") {
      sink("justify-self", justifySelf);
    }
  }

  if (Object.keys(sizing).length > 0) result.sizing = sizing;
  return result;
}

const endLine = (raw: string, count: number): number | undefined => {
  const n = plainLine(raw);
  if (n === undefined) return undefined;
  if (n > 0) return n;
  if (count < 1) return undefined;
  return count + 2 + n;
};

const startLine = (raw: string, count: number): number | undefined => {
  const n = plainLine(raw);
  if (n === undefined) return undefined;
  if (n > 0) return n;
  if (count < 1) return undefined;
  return count + 1 + n;
};

const plainLine = (raw: string): number | undefined => {
  const value = raw.trim();
  if (!/^-?\d+$/.test(value)) return undefined;
  const n = Number(value);
  return n === 0 ? undefined : n;
};

const spanIn = (raw: string): number | undefined => {
  const match = /^span\s+(\d+)$/.exec(raw.trim());
  return match ? Number(match[1]) : undefined;
};

const isBackwardsLine = (raw: string): boolean => /^-\d+$/.test(raw.trim());

function axisOf(start: string, end: string, count: number): { start?: number; span?: number } | undefined {
  if (count < 1 && (isBackwardsLine(start) || isBackwardsLine(end))) return undefined;
  const span = spanIn(start) ?? spanIn(end);
  const from = startLine(start, count);
  const to = endLine(end, count);
  if (from !== undefined) {
    if (to !== undefined && to > from) return { start: from, span: to - from };
    return span !== undefined ? { start: from, span } : { start: from };
  }
  if (to !== undefined) return { span: Math.max(1, to - 1) };
  if (span !== undefined) return { span };
  return undefined;
}

const isAuto = (value: string): boolean => {
  const v = value.trim();
  return v === "" || v === "auto";
};

function cellOf(cs: CSSStyleDeclaration, layout: AutoLayout, sink: UnmappedSink): LayoutCell | undefined {
  const columns = layout.columnSizes?.length ?? Math.round(layout.columns ?? 0);
  const rows = Math.max(layout.rowSizes?.length ?? 0, Math.round(layout.rows ?? 0));
  const column = axisOf(cs.gridColumnStart, cs.gridColumnEnd, Math.max(1, columns));
  const row = axisOf(cs.gridRowStart, cs.gridRowEnd, rows);
  if (!isAuto(cs.gridColumnStart) && column === undefined) sink("grid-column", `${cs.gridColumnStart} / ${cs.gridColumnEnd}`);
  if (!isAuto(cs.gridRowStart) && row === undefined) sink("grid-row", `${cs.gridRowStart} / ${cs.gridRowEnd}`);
  if (column === undefined && row === undefined) return undefined;
  return {
    ...(column?.start !== undefined ? { column: column.start } : {}),
    ...(row?.start !== undefined ? { row: row.start } : {}),
    ...(column?.span !== undefined ? { columnSpan: column.span } : {}),
    ...(row?.span !== undefined ? { rowSpan: row.span } : {})
  };
}

export function marginOf(
  cs: CSSStyleDeclaration,
  sink: UnmappedSink
): number | [number, number, number, number] | undefined {
  const sides = [cs.marginTop, cs.marginRight, cs.marginBottom, cs.marginLeft];
  if (sides.some((side) => side === "auto")) {
    sink("margin", sides.join(" "));
    return undefined;
  }
  const values = sides.map((side) => px(side) ?? 0);
  if (values.every((v) => v === 0)) return undefined;
  return values.every((v) => v === values[0]) ? values[0] : (values as [number, number, number, number]);
}

export function layoutPadding(
  cs: CSSStyleDeclaration
): number | [number, number, number, number] {
  const values = [
    px(cs.paddingTop) ?? 0,
    px(cs.paddingRight) ?? 0,
    px(cs.paddingBottom) ?? 0,
    px(cs.paddingLeft) ?? 0
  ].map((v) => Math.max(0, Math.round(v * 100) / 100));
  if (values.every((v) => v === values[0])) return values[0];
  return values as [number, number, number, number];
}
