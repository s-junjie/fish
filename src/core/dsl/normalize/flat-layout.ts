import type { AutoLayout } from "../types";
import { splitTopLevelWhitespace } from "../length-expr";
import { LAYOUT_FIELD_TO_FLAT, FLAT_LAYOUT_KEYS } from "../layout-flat";
import { BOX_SIDE_LONGHAND_KEYS, buildNormalizedAutoLayout, hasBoxSideLonghands, MAX_GRID_TRACKS, resolveBoxSidesInput } from "./auto-layout";
import { canonicalKey, pxLength, type ElementType, type NormalizationRepair } from "./shared";

const flatOwners = (): Map<string, string[]> => {
  const owners = new Map<string, string[]>();
  for (const [field, flat] of Object.entries(LAYOUT_FIELD_TO_FLAT)) {
    const list = owners.get(flat);
    if (list) list.push(field);
    else owners.set(flat, [field]);
  }
  return owners;
};

const owners = flatOwners();

export const FLAT_ROUTED_KEYS: readonly string[] = [
  "display",
  ...[...owners.entries()].filter(([, fields]) => fields.length !== 1).map(([flat]) => flat)
];

export const FLAT_TO_FIELD: ReadonlyArray<readonly [string, string]> = [...owners.entries()]
  .filter(([flat, fields]) => fields.length === 1 && !FLAT_ROUTED_KEYS.includes(flat))
  .map(([flat, [field]]) => [flat, field] as const);

const splitTrackTokens = splitTopLevelWhitespace;

function parseFlatGridTemplate(
  raw: unknown,
  allowAutoColumns: boolean
): { count?: number; sizes?: unknown; autoColumnMin?: number } {
  if (raw === undefined) return {};
  if (typeof raw === "number") return { count: raw };
  if (Array.isArray(raw)) return { sizes: raw };
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.toLowerCase() === "none") return {};
    if (/^\d+$/.test(trimmed)) return { count: Number(trimmed) };
    if (allowAutoColumns) {

      const autoColumns = /^repeat\(\s*auto-(?:fit|fill)\s*,\s*minmax\(\s*([^,]+?)\s*,\s*1fr\s*\)\s*\)$/i.exec(trimmed);
      if (autoColumns) {
        const minPx = pxLength(autoColumns[1].trim());
        if (minPx !== undefined && minPx > 0) return { autoColumnMin: minPx };
      }
    }
    const tokens = splitTrackTokens(trimmed);
    if (tokens.length === 0) return { sizes: raw };
    const expanded: string[] = [];
    for (const token of tokens) {
      const rep = /^repeat\(\s*(\d+)\s*,\s*(.+)\s*\)$/i.exec(token);
      if (rep) {
        const n = Math.min(MAX_GRID_TRACKS, Math.max(0, Number(rep[1])));
        const inner = splitTrackTokens(rep[2].trim());
        if (n > 0 && inner.length > 0) {
          for (let i = 0; i < n && expanded.length < MAX_GRID_TRACKS; i++) expanded.push(...inner);
          continue;
        }
      }
      expanded.push(token);
    }
    return { sizes: expanded };
  }
  return { sizes: raw };
}

const NO_LAYOUT_DISPLAYS: ReadonlySet<string> = new Set([
  "block",
  "none",
  "off",
  "disabled",
  "false"
]);

const displayModeOf = (raw: unknown): string | undefined =>
  typeof raw === "string" ? canonicalKey(raw).replace(/^inline-/, "") : undefined;

const GRID_ONLY_FLAT_KEYS = [
  ["grid-template-columns", "columns"],
  ["grid-template-rows", "rows"],
  ["grid-auto-flow", "placement"],
  ["masonry", "masonry"],
  ["columns-mode", "columnsMode"],
  ["column-width-min", "columnWidthMin"]
] as const;

const FLEX_ONLY_FLAT_KEYS = [
  ["flex-direction", "direction"],
  ["justify-content", "justify"],
  ["align-content", "alignContent"],
  ["flex-wrap", "wrap"]
] as const;

export function readFlatAutoLayout(
  el: Record<string, unknown>,
  path: string,
  repairs: NormalizationRepair[],
  type?: ElementType
): AutoLayout | undefined {
  const flat = new Map<string, { key: string; value: unknown }>();
  for (const key of Object.keys(el)) {
    const c = canonicalKey(key);
    if (type === "ellipse" && c === "gap") continue;
    if (!flat.has(c)) flat.set(c, { key, value: el[key] });
  }
  const get = (c: string) => flat.get(c)?.value;

  const hasPaddingSides = hasBoxSideLonghands(el, "padding");
  const hasFlat = FLAT_LAYOUT_KEYS.some((k) => flat.has(k)) || hasPaddingSides;
  if (!hasFlat) return undefined;

  const displayRaw = get("display");
  const display = displayModeOf(displayRaw);
  let effectiveDisplay = display;
  let effectiveDisplayRaw = displayRaw;
  if (display === "none") {
    repairs.push({
      kind: "layout",
      path: `${path}/display`,
      severity: "info",
      message: `display "none" normalized to visible: false`
    });
    const hasOtherLayoutKeys =
      hasPaddingSides ||
      FLAT_LAYOUT_KEYS.some((k) => k !== "display" && flat.has(k));
    if (hasOtherLayoutKeys) {
      const hasGridKey = GRID_ONLY_FLAT_KEYS.some(([k]) => flat.has(k));
      effectiveDisplay = hasGridKey ? "grid" : "flex";
      effectiveDisplayRaw = effectiveDisplay;
    }
  } else if (display === "block") {
    repairs.push({
      kind: "layout",
      path: `${path}/display`,
      message: `display "block" is free canvas placement, not CSS block flow: children keep their x/y instead of stacking. Omit display for free placement, or set display "flex" with "flex-direction": "column" to stack children`
    });
  }
  if (type === "text" || effectiveDisplay === undefined || NO_LAYOUT_DISPLAYS.has(effectiveDisplay)) {
    const dropped: string[] = [];
    const seen = new Set<string>();
    for (const key of [...FLAT_LAYOUT_KEYS, ...BOX_SIDE_LONGHAND_KEYS("padding")]) {
      if (key === "display" && type !== "text") continue;
      if (key === "display" && display === "none") continue;
      const canon = canonicalKey(key);
      if (seen.has(canon)) continue;
      seen.add(canon);
      const entry = flat.get(canon);
      if (entry) dropped.push(entry.key);
    }
    for (const key of dropped) {
      repairs.push({
        kind: "dropped-property",
        path: `${path}/${key}`,
        message:
          type === "text"
            ? `"${key}" is not supported on text (text nodes do not support padding or display: flex); wrap it in a frame with display: flex and "${key}"${key.startsWith("padding") ? ', or set explicit width/height with vertical-align: middle' : ""}`
            : `"${key}" needs a layout; set display "flex" or "grid"`
      });
    }
    return undefined;
  }

  const resolvedPadding = hasPaddingSides ? resolveBoxSidesInput(el, "padding", true) : undefined;
  if (resolvedPadding?.invalidKey) {
    repairs.push({
      kind: "layout",
      path: `${path}/layout/${resolvedPadding.invalidKey}`,
      message: `${resolvedPadding.invalidKey} ${JSON.stringify(resolvedPadding.invalidValue)} is not a padding length`
    });
  }

  const isGrid = effectiveDisplay === "grid";
  const cols = parseFlatGridTemplate(get("grid-template-columns"), true);
  const rows = parseFlatGridTemplate(get("grid-template-rows"), false);

  const splitPair = (raw: unknown): [string | undefined, string | undefined] => {
    if (typeof raw !== "string") return [undefined, undefined];
    const parts = raw.trim().split(/\s+/).filter(Boolean);
    return [parts[0], parts[1]];
  };
  const [placeAlignItems] = splitPair(get("place-items"));
  const [placeAlignContent, placeJustifyContent] = splitPair(get("place-content"));
  const isContainerType = type === "frame" || type === "component" || type === "componentSet";
  let alignAlias: unknown;
  if (get("align-items") === undefined && isContainerType && flat.has("align")) {
    alignAlias = get("align");
    repairs.push({
      kind: "layout",
      path: `${path}/align`,
      severity: "info",
      message: `"align" folded into "align-items"`
    });
  }
  const resolvedAlignItems = get("align-items") ?? alignAlias ?? placeAlignItems;
  const resolvedAlignContent = get("align-content") ?? placeAlignContent;
  const resolvedJustifyContent = get("justify-content") ?? placeJustifyContent ?? placeAlignContent;

  return buildNormalizedAutoLayout(
    {
      displayRaw: effectiveDisplayRaw,
      direction: get("flex-direction"),
      gap: get("gap"),
      rowGap: get("row-gap"),
      columnGap: get("column-gap"),
      padding: resolvedPadding ? (resolvedPadding.invalidKey ? undefined : resolvedPadding.value) : get("padding"),
      justify: resolvedJustifyContent,
      align: isGrid ? undefined : resolvedAlignItems,
      cellAlign: isGrid ? resolvedAlignItems : undefined,
      alignContent: resolvedAlignContent,
      wrap: get("flex-wrap"),
      columns: cols.count,
      columnSizes: cols.sizes,
      rows: rows.count,
      rowSizes: rows.sizes,
      placement: get("grid-auto-flow"),
      masonry: get("masonry"),
      columnsMode: cols.autoColumnMin !== undefined ? "auto" : get("columns-mode"),
      columnWidthMin: cols.autoColumnMin !== undefined ? cols.autoColumnMin : get("column-width-min"),
      onWrongMode: (mode, drop) => {
        const incompatible = mode === "flex" ? GRID_ONLY_FLAT_KEYS : FLEX_ONLY_FLAT_KEYS;
        const label = mode === "flex" ? `grid layouts (mode is "flex")` : `Stack layouts (mode is "grid")`;
        for (const [flatKey, field] of incompatible) {
          if (flat.has(flatKey)) drop(field, `${field} only applies to ${label}`);
        }
      }
    },
    `${path}/layout`,
    repairs
  );
}
