

import type { AutoLayout, LayoutCell, TrackSize } from "../types";
import { DEFAULT_FLEX_DIRECTION } from "../layout-flat";
import {
  asBoolean,
  asNumber,
  canonicalKey,
  isPlainObject,
  lengthUnit,
  pxLength,
  type NormalizationRepair
} from "./shared";

export const LAYOUT_FIELDS = {
  mode: ["mode", "display"],
  direction: ["direction", "flex-direction", "flexDirection"],
  gap: ["gap"],
  rowGap: ["rowGap", "row-gap"],
  columnGap: ["columnGap", "column-gap"],
  padding: ["padding"],
  justify: ["justify", "justify-content", "justifyContent"],
  align: ["align", "align-items", "alignItems"],
  alignContent: ["alignContent", "align-content"],
  wrap: ["wrap", "flex-wrap", "flexWrap"],
  columns: ["columns"],
  rows: ["rows"],
  columnSizes: ["columnSizes", "column-sizes"],
  rowSizes: ["rowSizes", "row-sizes"],
  cellAlign: ["cellAlign", "cell-align"],
  placement: ["placement"],
  masonry: ["masonry"],
  columnsMode: ["columnsMode", "columns-mode"],
  columnWidthMin: ["columnWidthMin", "column-width-min"]
} as const satisfies Record<string, readonly string[]>;

type LayoutField = keyof typeof LAYOUT_FIELDS;

export const LAYOUT_KEYS = new Set<string>(
  Object.values(LAYOUT_FIELDS).flatMap((spellings) => [...spellings])
);

const spellingsOf = (...fields: LayoutField[]): string[] =>
  fields.flatMap((field) => [...LAYOUT_FIELDS[field]]);

export const GRID_ONLY_LAYOUT_KEYS = spellingsOf(
  "columns", "rows",
  "columnSizes", "rowSizes",
  "cellAlign", "placement", "masonry", "columnsMode", "columnWidthMin"
);
export const FLEX_ONLY_LAYOUT_KEYS = spellingsOf("direction", "justify", "align", "alignContent", "wrap");

export const MAX_GRID_TRACKS = 256;

export const CSS_LINE_ALIASES: Record<string, string> = {
  "flex-start": "start",
  "flex-end": "end",
  "self-start": "start",
  "self-end": "end",
  left: "start",
  right: "end"
};

export const cssLineValue = (value: string): string => CSS_LINE_ALIASES[value] ?? value;

export function expandFourSides<T>(values: readonly T[]): [T, T, T, T] {
  if (values.length === 1) return [values[0], values[0], values[0], values[0]];
  if (values.length === 2) return [values[0], values[1], values[0], values[1]];
  if (values.length === 3) return [values[0], values[1], values[2], values[1]];
  return [values[0], values[1], values[2], values[3]];
}

export function expandPadding(values: number[]): number | [number, number, number, number] {
  if (values.length === 1) return values[0];
  return expandFourSides(values);
}

function normalizeSideShape(raw: unknown, clamp: boolean): number | [number, number, number, number] | undefined {
  const side = (v: unknown): number | undefined => {
    const n = pxLength(v);
    if (n === undefined) return undefined;
    return clamp ? Math.max(0, n) : n;
  };

  if (typeof raw === "number") return side(raw);

  if (typeof raw === "string") {
    const parts = raw.trim().split(/[\s,]+/).filter(Boolean);
    if (parts.length === 0 || parts.length > 4) return undefined;
    const nums = parts.map(side);
    if (nums.some((n) => n === undefined)) return undefined;
    return expandPadding(nums as number[]);
  }

  if (Array.isArray(raw)) {
    if (raw.length === 0 || raw.length > 4) return undefined;
    const nums = raw.map(side);
    if (nums.some((n) => n === undefined)) return undefined;
    return expandPadding(nums as number[]);
  }

  if (isPlainObject(raw)) {
    const named = ["top", "right", "bottom", "left", "t", "r", "b", "l"];
    if (!named.some((k) => raw[k] !== undefined)) return undefined;

    const read = (long: string, short: string): number | undefined => {
      const v = raw[long] !== undefined ? raw[long] : raw[short];
      return v === undefined ? 0 : side(v);
    };
    const corners = [read("top", "t"), read("right", "r"), read("bottom", "b"), read("left", "l")];
    if (corners.some((n) => n === undefined)) return undefined;
    return corners as [number, number, number, number];
  }

  return undefined;
}

export function normalizePaddingShape(raw: unknown): number | [number, number, number, number] | undefined {
  return normalizeSideShape(raw, true);
}

export function normalizeMarginShape(raw: unknown): number | [number, number, number, number] | undefined {
  return normalizeSideShape(raw, false);
}

const BOX_SIDE_SUFFIXES = [
  "top", "right", "bottom", "left", "inline", "block",
  "Top", "Right", "Bottom", "Left", "Inline", "Block"
] as const;

export const BOX_SIDE_LONGHAND_KEYS = (kind: "padding" | "margin"): string[] =>
  BOX_SIDE_SUFFIXES.map((s) => `${kind}${s.startsWith(s[0].toLowerCase()) ? `-${s}` : s}`);

export function hasBoxSideLonghands(el: Record<string, unknown>, kind: "padding" | "margin"): boolean {
  return BOX_SIDE_LONGHAND_KEYS(kind).some((k) => el[k] !== undefined);
}

export function toSideTuple(raw: unknown, clamp: boolean): [number, number, number, number] | undefined {
  const normalized = normalizeSideShape(raw, clamp);
  if (typeof normalized === "number") return [normalized, normalized, normalized, normalized];
  return normalized;
}

export interface ParsedBoxSidesResult {
  value?: number | [number, number, number, number];
  autoSides?: [boolean, boolean, boolean, boolean];
  invalidKey?: string;
  invalidValue?: unknown;
}

function parseAutoTuple(
  raw: unknown,
  clamp: boolean
): { nums: [number, number, number, number]; autos: [boolean, boolean, boolean, boolean] } | undefined {
  const tokenOf = (v: unknown): { num: number; auto: boolean } | undefined => {
    if (typeof v === "string" && canonicalKey(v) === "auto") return { num: 0, auto: true };
    const n = pxLength(v);
    if (n === undefined) return undefined;
    return { num: clamp ? Math.max(0, n) : n, auto: false };
  };
  let items: unknown[];
  if (typeof raw === "string") {
    items = raw.trim().split(/[\s,]+/).filter(Boolean);
  } else if (Array.isArray(raw)) {
    items = raw;
  } else {
    return undefined;
  }
  if (items.length === 0 || items.length > 4) return undefined;
  const parsed = items.map(tokenOf);
  if (parsed.some((p) => p === undefined)) return undefined;
  const [a, b, c, d] = expandFourSides(parsed as Array<{ num: number; auto: boolean }>);
  return {
    nums: [a.num, b.num, c.num, d.num],
    autos: [a.auto, b.auto, c.auto, d.auto]
  };
}

function parsePairInput(
  raw: unknown,
  clamp: boolean,
  allowAuto: boolean
): { values: [number, number]; autos: [boolean, boolean] } | undefined {
  const single = (v: unknown): { num: number; auto: boolean } | undefined => {
    if (allowAuto && typeof v === "string" && canonicalKey(v) === "auto") return { num: 0, auto: true };
    const n = pxLength(v);
    if (n === undefined) return undefined;
    return { num: clamp ? Math.max(0, n) : n, auto: false };
  };
  const items = typeof raw === "string"
    ? raw.trim().split(/[\s,]+/).filter(Boolean)
    : Array.isArray(raw)
      ? raw
      : [raw];
  if (items.length === 0 || items.length > 2) return undefined;
  const first = single(items[0]);
  const second = items.length === 2 ? single(items[1]) : first;
  if (!first || !second) return undefined;
  return { values: [first.num, second.num], autos: [first.auto, second.auto] };
}

export function resolveBoxSidesInput(
  el: Record<string, unknown>,
  kind: "padding" | "margin",
  clamp: boolean
): ParsedBoxSidesResult {
  const allowAuto = kind === "margin";
  const baseRaw = el[kind];
  const hasLonghands = hasBoxSideLonghands(el, kind);
  if (baseRaw === undefined && !hasLonghands) return {};

  if (!hasLonghands && baseRaw !== undefined) {
    const direct = normalizeSideShape(baseRaw, clamp);
    if (direct !== undefined) return { value: direct };
    if (allowAuto) {
      const withAuto = parseAutoTuple(baseRaw, clamp);
      if (withAuto) {
        const allZero = withAuto.nums.every((n) => n === 0);
        return {
          value: allZero ? 0 : withAuto.nums,
          autoSides: withAuto.autos
        };
      }
    }
    return { invalidKey: kind, invalidValue: baseRaw };
  }

  let tuple: [number, number, number, number] = [0, 0, 0, 0];
  let autos: [boolean, boolean, boolean, boolean] = [false, false, false, false];

  if (baseRaw !== undefined) {
    const parsedBase = toSideTuple(baseRaw, clamp);
    if (parsedBase) {
      tuple = parsedBase;
    } else if (allowAuto) {
      const withAuto = parseAutoTuple(baseRaw, clamp);
      if (!withAuto) return { invalidKey: kind, invalidValue: baseRaw };
      tuple = withAuto.nums;
      autos = withAuto.autos;
    } else {
      return { invalidKey: kind, invalidValue: baseRaw };
    }
  }

  const readLogical = (suffix: string, indices: readonly [number, number]): boolean => {
    const kebab = `${kind}-${suffix.toLowerCase()}`;
    const camel = `${kind}${suffix}`;
    const rawVal = el[kebab] ?? el[camel];
    if (rawVal === undefined) return true;
    const key = el[kebab] !== undefined ? kebab : camel;
    const pair = parsePairInput(rawVal, clamp, allowAuto);
    if (!pair) {
      return false;
    }
    tuple[indices[0]] = pair.values[0];
    tuple[indices[1]] = pair.values[1];
    autos[indices[0]] = pair.autos[0];
    autos[indices[1]] = pair.autos[1];
    void key;
    return true;
  };

  if (!readLogical("Block", [0, 2])) {
    const key = el[`${kind}-block`] !== undefined ? `${kind}-block` : `${kind}Block`;
    return { invalidKey: key, invalidValue: el[key] };
  }
  if (!readLogical("Inline", [3, 1])) {
    const key = el[`${kind}-inline`] !== undefined ? `${kind}-inline` : `${kind}Inline`;
    return { invalidKey: key, invalidValue: el[key] };
  }

  const sides: ReadonlyArray<readonly [string, string, number]> = [
    [`${kind}-top`, `${kind}Top`, 0],
    [`${kind}-right`, `${kind}Right`, 1],
    [`${kind}-bottom`, `${kind}Bottom`, 2],
    [`${kind}-left`, `${kind}Left`, 3]
  ];
  for (const [kebab, camel, idx] of sides) {
    const rawVal = el[kebab] ?? el[camel];
    if (rawVal === undefined) continue;
    const key = el[kebab] !== undefined ? kebab : camel;
    if (allowAuto && typeof rawVal === "string" && canonicalKey(rawVal) === "auto") {
      tuple[idx] = 0;
      autos[idx] = true;
      continue;
    }
    const n = pxLength(rawVal);
    if (n === undefined) return { invalidKey: key, invalidValue: rawVal };
    tuple[idx] = clamp ? Math.max(0, n) : n;
    autos[idx] = false;
  }

  return {
    value: tuple,
    ...(autos.some(Boolean) ? { autoSides: autos } : {})
  };
}

export function normalizeLayoutCell(raw: unknown): LayoutCell | undefined {
  if (!isPlainObject(raw)) return undefined;
  const index = (v: unknown): number | undefined => {
    const n = Math.floor(asNumber(v) ?? NaN);
    return Number.isFinite(n) && n >= 1 && n <= MAX_GRID_TRACKS ? n : undefined;
  };
  const column = index(raw.column ?? raw.col ?? raw.columnStart);
  const row = index(raw.row ?? raw.rowStart);
  const columnSpan = index(raw.columnSpan ?? raw.colSpan);
  const rowSpan = index(raw.rowSpan);

  const cell: LayoutCell = {};
  if (column !== undefined) cell.column = column;
  if (row !== undefined) cell.row = row;
  if (columnSpan !== undefined) cell.columnSpan = columnSpan;
  if (rowSpan !== undefined) cell.rowSpan = rowSpan;
  return Object.keys(cell).length > 0 ? cell : undefined;
}

function gridLine(raw: string): { line?: number; span?: number } | undefined {
  const text = raw.trim().toLowerCase();
  if (!text || text === "auto") return undefined;
  const span = /^span\s+(\d+)$/.exec(text);
  if (span) {
    const n = Number(span[1]);
    return n >= 1 && n <= MAX_GRID_TRACKS ? { span: n } : undefined;
  }
  if (/^\d+$/.test(text)) {
    const n = Number(text);
    return n >= 1 && n <= MAX_GRID_TRACKS ? { line: n } : undefined;
  }
  return undefined;
}

function gridTrackRange(raw: string): { start?: number; span?: number } | undefined {
  const parts = raw.split("/").map((part) => part.trim());
  if (parts.length === 0 || parts.length > 2) return undefined;
  const first = gridLine(parts[0]);
  const second = parts.length > 1 ? gridLine(parts[1]) : undefined;
  if (parts.length > 1 && second === undefined) return undefined;
  if (first === undefined && second === undefined) return undefined;
  const out: { start?: number; span?: number } = {};
  if (first?.line !== undefined) out.start = first.line;
  if (first?.span !== undefined) out.span = first.span;
  if (second?.span !== undefined) out.span = second.span;
  if (second?.line !== undefined && first?.line !== undefined) {
    const span = second.line - first.line;
    if (span >= 1 && span <= MAX_GRID_TRACKS) out.span = span;
  }
  return out;
}

export function readGridPlacement(
  el: Record<string, unknown>,
  onRefused?: (key: string, value: unknown) => void
): LayoutCell | undefined {
  const cell: LayoutCell = {};

  const area = el["grid-area"];
  if (isPlainObject(area)) {
    const fromObject = normalizeLayoutCell(area);
    if (fromObject) Object.assign(cell, fromObject);
    else onRefused?.("grid-area", area);
  } else if (typeof area === "string" && area.trim()) {
    const parts = area.split("/").map((part) => part.trim());

    const [rowStart, columnStart, rowEnd, columnEnd] = parts;
    const row = rowStart ? gridTrackRange(rowEnd ? `${rowStart} / ${rowEnd}` : rowStart) : undefined;
    const column = columnStart ? gridTrackRange(columnEnd ? `${columnStart} / ${columnEnd}` : columnStart) : undefined;
    if (row?.start !== undefined) cell.row = row.start;
    if (row?.span !== undefined) cell.rowSpan = row.span;
    if (column?.start !== undefined) cell.column = column.start;
    if (column?.span !== undefined) cell.columnSpan = column.span;
    if (!row && !column) onRefused?.("grid-area", area);
  }

  for (const [key, axis] of [
    ["grid-column", "column"],
    ["grid-row", "row"]
  ] as const) {
    const raw = el[key];
    if (raw === undefined) continue;
    const range = typeof raw === "string" ? gridTrackRange(raw) : undefined;
    if (!range) {
      onRefused?.(key, raw);
      continue;
    }
    if (axis === "column") {
      if (range.start !== undefined) cell.column = range.start;
      else delete cell.column;
      if (range.span !== undefined) cell.columnSpan = range.span;
      else delete cell.columnSpan;
    } else {
      if (range.start !== undefined) cell.row = range.start;
      else delete cell.row;
      if (range.span !== undefined) cell.rowSpan = range.span;
      else delete cell.rowSpan;
    }
  }

  return Object.keys(cell).length > 0 ? cell : undefined;
}

export function frWeightOf(raw: unknown): number | undefined {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    const match = /^(-?\d+(?:\.\d+)?)fr$/i.exec(trimmed);
    if (match) return Math.max(0, Number(match[1]));
    const minmax = /^minmax\(\s*0(?:px)?\s*,\s*(-?\d+(?:\.\d+)?)fr\s*\)$/i.exec(trimmed);
    if (minmax) return Math.max(0, Number(minmax[1]));
    return undefined;
  }
  if (isPlainObject(raw)) {
    const weight = asNumber(raw.fr);
    return weight === undefined || !Number.isFinite(weight) ? undefined : Math.max(0, weight);
  }
  return undefined;
}

function trackSizeOf(
  key: string,
  raw: unknown,
  drop: (key: string, message: string) => void
): TrackSize | undefined {
  const weight = frWeightOf(raw);
  if (weight !== undefined) return { fr: weight };
  const px = pxLength(raw);
  if (px === undefined) {
    const unit = lengthUnit(raw);
    drop(
      key,
      `track ${JSON.stringify(raw)} is neither a px length nor an fr share${
        unit ? ` (it carries "${unit}"; percentages and em are not resolved in a track)` : ""
      }; dropped`
    );
    return undefined;
  }
  return Math.max(0, Math.round(px * 100) / 100);
}

function gapPairOf(raw: unknown): { row: number; column: number } | undefined {
  let parts: unknown[];
  if (Array.isArray(raw)) parts = raw;
  else if (typeof raw === "string") parts = raw.trim().split(/\s+/).filter(Boolean);
  else return undefined;
  if (parts.length !== 2) return undefined;
  const row = pxLength(parts[0]);
  const column = pxLength(parts[1]);
  if (row === undefined || column === undefined) return undefined;
  return { row, column };
}

export interface AutoLayoutInput {
  displayRaw: unknown;
  direction?: unknown;
  gap?: unknown;
  rowGap?: unknown;
  columnGap?: unknown;
  padding?: unknown;
  justify?: unknown;
  align?: unknown;
  alignContent?: unknown;
  wrap?: unknown;
  columns?: unknown;
  rows?: unknown;
  columnSizes?: unknown;
  rowSizes?: unknown;
  cellAlign?: unknown;
  placement?: unknown;
  masonry?: unknown;
  columnsMode?: unknown;
  columnWidthMin?: unknown;
  onWrongMode?: (mode: "flex" | "grid", drop: (key: string, message: string) => void) => void;
}

export function buildNormalizedAutoLayout(
  input: AutoLayoutInput,
  path: string,
  repairs: NormalizationRepair[]
): AutoLayout | undefined {
  const drop = (key: string, message: string) => {
    repairs.push({ kind: "layout", path: `${path}/${key}`, message });
  };
  const note = (key: string, message: string) => {
    repairs.push({ kind: "layout", path: `${path}/${key}`, severity: "info", message });
  };
  const length = (key: string, value: unknown): number | undefined => {
    if (value === undefined) return undefined;
    const n = pxLength(value);
    if (n === undefined) {
      const unit = lengthUnit(value);
      drop(
        key,
        `${JSON.stringify(value)} is not a px length${
          unit ? ` (it carries "${unit}"; percentages and em are not resolved against a parent here)` : ""
        }`
      );
      return undefined;
    }
    return n;
  };
  const display = typeof input.displayRaw === "string" ? canonicalKey(input.displayRaw).replace(/^inline-/, "") : undefined;
  const modeRaw = display === undefined ? "flex" : display;
  if (modeRaw === "block") {
    drop("mode", 'layout.mode "block" is free canvas placement, not CSS block flow (use flex with direction "column" to stack children)');
    return undefined;
  }
  if (modeRaw === "none" || modeRaw === "off" || modeRaw === "disabled" || modeRaw === "false") {
    return undefined;
  }
  const count = (key: string, value: unknown): number | undefined => {
    const n = asNumber(value);
    if (n === undefined) return undefined;
    const rounded = Math.max(1, Math.round(n));
    if (rounded > MAX_GRID_TRACKS) {
      drop(key, `${rounded} exceeds the ${MAX_GRID_TRACKS} track limit; clamped`);
      return MAX_GRID_TRACKS;
    }
    return rounded;
  };
  const direction = canonicalKey(String(input.direction ?? DEFAULT_FLEX_DIRECTION));
  const mode = modeRaw === "grid" ? "grid" : "flex";
  if (mode !== modeRaw) {
    drop("mode", `layout.mode "${String(input.displayRaw)}" is not supported (flex | grid); treated as ${mode}`);
  }
  const layout: Record<string, unknown> = { mode };
  const gapPair = gapPairOf(input.gap);
  if (gapPair) {
    layout.rowGap = gapPair.row;
    layout.columnGap = gapPair.column;
  } else {
    const gap = length("gap", input.gap);
    if (gap !== undefined) layout.gap = gap;
  }
  const columnGap = length("columnGap", input.columnGap);
  if (columnGap !== undefined) layout.columnGap = columnGap;
  const rowGap = length("rowGap", input.rowGap);
  if (rowGap !== undefined) layout.rowGap = rowGap;

  const padding = normalizePaddingShape(input.padding);
  if (padding !== undefined) layout.padding = padding;
  else if (input.padding !== undefined) {
    drop(
      "padding",
      `${JSON.stringify(input.padding)} is not a padding shape (px | "t r b l" | {t,r,b,l})`
    );
  }

  const pick = (
    key: string,
    value: unknown,
    allowed: string[],
    canonical: (v: string) => string = (v) => canonicalKey(v)
  ): string | undefined => {
    if (typeof value !== "string") return undefined;
    const c = canonical(value);
    if (allowed.includes(c)) return c;
    drop(key, `${key} "${value}" is not one of ${allowed.join("|")}`);
    return undefined;
  };
  const pickCss = (key: string, value: unknown, allowed: string[]): string | undefined =>
    typeof value === "string" ? pick(key, value, allowed, (v) => cssLineValue(canonicalKey(v))) : undefined;

  if (mode === "flex") {
    const directionRaw = input.direction ?? DEFAULT_FLEX_DIRECTION;
    const dirBase = direction.replace(/-?reverse$/, "");
    const reversed = dirBase !== direction;
    const axis = dirBase === "row" || dirBase === "horizontal" ? "row" : dirBase === "column" || dirBase === "vertical" ? "column" : undefined;
    if (axis === undefined) {
      drop("direction", `direction "${String(directionRaw)}" is not one of row|column; treated as "${DEFAULT_FLEX_DIRECTION}"`);
    } else if (reversed) {
      drop("direction", `direction "${String(directionRaw)}" reversal is not supported; treated as "${axis}"`);
    }
    layout.direction = axis ?? DEFAULT_FLEX_DIRECTION;
    const justify = pickCss("justify", input.justify, ["start", "center", "end", "space-between", "space-around", "space-evenly"]);
    if (justify) layout.justify = justify;
    const align = pickCss("align", input.align, ["start", "center", "end", "stretch", "baseline"]);
    if (align) layout.align = align;
    const alignContent = pickCss(
      "alignContent",
      input.alignContent,
      ["start", "center", "end", "stretch", "space-between", "space-around", "space-evenly"]
    );
    if (alignContent) layout.alignContent = alignContent;
    const wrap = pick("wrap", input.wrap, ["wrap", "nowrap"]);
    if (wrap) layout.wrap = wrap;
    if (wrap === undefined && asBoolean(input.wrap) === true) {
      layout.wrap = "wrap";
      note("wrap", 'layout.wrap true migrated to layout.wrap "wrap"');
    }
    input.onWrongMode?.("flex", drop);
  } else {
    const columns = count("columns", input.columns);
    if (columns !== undefined) layout.columns = columns;
    const tracks = (key: string, value: unknown): TrackSize[] | undefined => {
      if (value === undefined) return undefined;
      if (!Array.isArray(value)) {
        drop(key, `${key} must be an array of px lengths or fr shares`);
        return undefined;
      }
      if (value.length > MAX_GRID_TRACKS) {
        drop(key, `${value.length} tracks, past the ${MAX_GRID_TRACKS} track limit; clamped`);
      }
      const out: TrackSize[] = [];
      for (const entry of value.slice(0, MAX_GRID_TRACKS)) {
        const track = trackSizeOf(key, entry, drop);
        if (track !== undefined) out.push(track);
      }
      return out.length > 0 ? out : undefined;
    };
    const columnSizes = tracks("columnSizes", input.columnSizes);
    if (columnSizes) layout.columnSizes = columnSizes;
    const rowSizes = tracks("rowSizes", input.rowSizes);
    if (rowSizes) layout.rowSizes = rowSizes;
    const rowsRaw = asNumber(input.rows);
    const masonry = asBoolean(input.masonry) === true;
    if (masonry) {
      layout.masonry = true;
      if (rowsRaw !== undefined) {
        drop("rows", "rows has no effect when masonry is on (columns grow to fit)");
      }
      for (const key of ["columnSizes", "rowSizes"] as const) {
        if (layout[key] !== undefined) {
          drop(key, `${key} has no effect when masonry is on (columns are equal and grow to fit)`);
          delete layout[key];
        }
      }
    } else if (rowsRaw !== undefined) {
      layout.rows = count("rows", rowsRaw);
    }
    const cellAlign = pickCss("cellAlign", input.cellAlign, ["stretch", "start", "center", "end"]);
    if (cellAlign) layout.cellAlign = cellAlign;
    const placement = pick("placement", input.placement, ["row", "column"]);
    if (placement) layout.placement = placement;
    const columnsMode = pick("columnsMode", input.columnsMode, ["auto", "fixed"]);
    if (columnsMode) layout.columnsMode = columnsMode;
    const columnWidthMin = length("columnWidthMin", input.columnWidthMin);
    if (columnWidthMin !== undefined) layout.columnWidthMin = Math.max(1, columnWidthMin);
    input.onWrongMode?.("grid", drop);
  }

  return layout as unknown as AutoLayout;
}

export function resolveElementMargin(
  el: Record<string, unknown>,
  base: Record<string, unknown>,
  opts: {
    parentLayout?: AutoLayout | null;
    isAbsolute: boolean;
    alignSelfValue?: AutoLayout["align"];
    path: string;
    repairs: NormalizationRepair[];
  }
): AutoLayout["align"] | undefined {
  let alignSelfValue = opts.alignSelfValue;
  if (el.margin === undefined && !hasBoxSideLonghands(el, "margin")) return alignSelfValue;
  const parsedMargin = resolveBoxSidesInput(el, "margin", false);
  if (parsedMargin.invalidKey) {
    opts.repairs.push({
      kind: "layout",
      path: `${opts.path}/${parsedMargin.invalidKey}`,
      message: `${parsedMargin.invalidKey} ${JSON.stringify(parsedMargin.invalidValue)} is not a supported shape (px | "t r b l" | {t,r,b,l})`
    });
    return alignSelfValue;
  }
  if (parsedMargin.autoSides) {
    const [autoTop, autoRight, autoBottom, autoLeft] = parsedMargin.autoSides;
    const inFlex = opts.parentLayout?.mode === "flex" && !opts.isAbsolute;
    const isRow = opts.parentLayout?.direction === "row";
    const crossCentered = inFlex && (isRow ? autoTop && autoBottom : autoLeft && autoRight);
    const strayAuto =
      !inFlex ||
      (isRow ? autoLeft || autoRight || autoTop !== autoBottom : autoTop || autoBottom || autoLeft !== autoRight);
    if (crossCentered && alignSelfValue === undefined) {
      alignSelfValue = "center";
      base["align-self"] = "center";
    }
    if (strayAuto) {
      opts.repairs.push({
        kind: "layout",
        path: `${opts.path}/margin`,
        message: inFlex
          ? 'margin: "auto" on the main axis or a single side has no layout field; use justify-content on the flex container (e.g. "justify-content": "space-between")'
          : 'margin: "auto" needs a flex parent; treated as 0'
      });
    }
  }
  if (parsedMargin.value !== undefined && parsedMargin.value !== 0) {
    base.margin = parsedMargin.value;
  } else if (parsedMargin.value === 0 && !parsedMargin.autoSides) {
    base.margin = 0;
  }
  return alignSelfValue;
}
