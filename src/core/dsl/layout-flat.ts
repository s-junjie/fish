
import type { AutoLayout, AutoLayoutFields, DesignElement, TrackSize } from "./types";

export const LAYOUT_FIELD_TO_FLAT = {
  mode: "display",
  direction: "flex-direction",
  justify: "justify-content",
  align: "align-items",
  alignContent: "align-content",
  wrap: "flex-wrap",
  gap: "gap",
  rowGap: "row-gap",
  columnGap: "column-gap",
  padding: "padding",
  columns: "grid-template-columns",
  rows: "grid-template-rows",
  columnSizes: "grid-template-columns",
  rowSizes: "grid-template-rows",
  cellAlign: "align-items",
  placement: "grid-auto-flow",
  masonry: "masonry",
  columnsMode: "columns-mode",
  columnWidthMin: "column-width-min"
} as const;

export const FLAT_LAYOUT_KEYS: readonly string[] = [...new Set(Object.values(LAYOUT_FIELD_TO_FLAT))];

export type FlatAutoLayout = AutoLayoutFields;

export const toCssLine = (v: string): string => (v === "start" ? "flex-start" : v === "end" ? "flex-end" : v);
export const toDslLine = (v: string): string => (v === "flex-start" ? "start" : v === "flex-end" ? "end" : v);

export const DEFAULT_FLEX_DIRECTION = "row";
export const DEFAULT_FLEX_ALIGN = "stretch";

const NUM: ReadonlyArray<readonly [string, string]> = [
  ["gap", "gap"],
  ["rowGap", "row-gap"],
  ["columnGap", "column-gap"]
];

const FLEX: ReadonlyArray<readonly [string, string] | readonly [string, string, readonly string[]]> = [
  ["direction", "flex-direction", ["row", "column"]],
  ["justify", "justify-content"],
  ["align", "align-items"],
  ["alignContent", "align-content"],
  ["wrap", "flex-wrap", ["nowrap", "wrap"]]
];

export function alignSelfOf(el: object | null | undefined): AutoLayout["align"] | undefined {
  if (!el) return undefined;
  const v = (el as Record<string, unknown>)["align-self"];
  return typeof v === "string" ? (toDslLine(v) as AutoLayout["align"]) : undefined;
}

export const isInFlow = (el: DesignElement): boolean =>
  el.position !== "absolute" && el.visible !== false;

export function layoutOf(element: object | null | undefined): AutoLayout | undefined {
  if (!element) return undefined;
  const el = element as Record<string, unknown>;
  const display = el.display;
  if (display !== "flex" && display !== "grid") return undefined;
  const layout: AutoLayout = { mode: display };
  const out = layout as unknown as Record<string, unknown>;

  for (const [field, key] of NUM) if (typeof el[key] === "number") out[field] = el[key];
  if (el.padding !== undefined) layout.padding = el.padding as AutoLayout["padding"];

  if (display === "grid") {
    const cols = el["grid-template-columns"];
    if (typeof cols === "number") layout.columns = cols;
    else if (Array.isArray(cols)) layout.columnSizes = cols as TrackSize[];
    const rows = el["grid-template-rows"];
    if (typeof rows === "number") layout.rows = rows;
    else if (Array.isArray(rows)) layout.rowSizes = rows as TrackSize[];
    const cellAlign = el["align-items"];
    if (cellAlign === "start" || cellAlign === "center" || cellAlign === "end" || cellAlign === "stretch") {
      layout.cellAlign = cellAlign;
    }
    const flow = el["grid-auto-flow"];
    if (flow === "row" || flow === "column") layout.placement = flow;
    if (el.masonry === true) layout.masonry = true;
    if (el["columns-mode"] === "auto" || el["columns-mode"] === "fixed") layout.columnsMode = el["columns-mode"];
    if (typeof el["column-width-min"] === "number") layout.columnWidthMin = el["column-width-min"] as number;
  } else {
    for (const [field, key, allowed] of FLEX) {
      const v = el[key];
      if (typeof v === "string" && (!allowed || allowed.includes(v))) out[field] = toDslLine(v);
    }
  }
  return layout;
}

export function flattenLayout(layout: AutoLayout): FlatAutoLayout {
  const out: FlatAutoLayout = { display: layout.mode };
  const src = layout as unknown as Record<string, unknown>;

  for (const [field, key] of NUM) if (typeof src[field] === "number") (out as Record<string, unknown>)[key] = src[field];
  if (layout.padding !== undefined) out.padding = layout.padding;

  if (layout.mode === "grid") {
    if (layout.columnSizes && layout.columnSizes.length > 0) out["grid-template-columns"] = layout.columnSizes;
    else if (typeof layout.columns === "number") out["grid-template-columns"] = layout.columns;
    if (layout.rowSizes && layout.rowSizes.length > 0) out["grid-template-rows"] = layout.rowSizes;
    else if (typeof layout.rows === "number") out["grid-template-rows"] = layout.rows;
    if (layout.cellAlign) out["align-items"] = layout.cellAlign;
    if (layout.placement) out["grid-auto-flow"] = layout.placement;
    if (layout.masonry === true) out.masonry = true;
    if (layout.columnsMode) out["columns-mode"] = layout.columnsMode;
    if (typeof layout.columnWidthMin === "number") out["column-width-min"] = layout.columnWidthMin;
  } else {
    for (const [field, key] of FLEX) {
      const v = src[field];
      if (typeof v === "string") (out as Record<string, unknown>)[key] = toCssLine(v);
    }
  }
  return out;
}

export function withLayout<T extends object>(el: T, layout: AutoLayout | undefined): T {
  const out = { ...el } as Record<string, unknown>;
  for (const key of FLAT_LAYOUT_KEYS) delete out[key];
  if (layout) Object.assign(out, flattenLayout(layout));
  return out as T;
}
