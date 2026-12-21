import type { DesignElement } from "./types";
import { overflowAxes, type OverflowFields } from "./overflow";
import { REGISTRY_CSS_KEY_MAP } from "./property-runtime";
import { OVERRIDABLE_PROPERTY_SPELLINGS } from "./constants";
import type { OverridableProperty } from "./types";

export const CSS_KEY_MAP: Readonly<Record<string, string>> = REGISTRY_CSS_KEY_MAP;

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const px = (value: unknown): unknown => {
  if (typeof value !== "number") return value;
  return value === 0 ? "0" : `${value}px`;
};

function cssSides(value: unknown): unknown {
  if (!Array.isArray(value) || value.length !== 4 || value.some((n) => typeof n !== "number")) {
    return typeof value === "number" ? px(value) : value;
  }
  const [top, right, bottom, left] = value as number[];
  if (top === right && right === bottom && bottom === left) return px(top);
  if (top === bottom && right === left) return `${px(top)} ${px(right)}`;
  if (right === left) return `${px(top)} ${px(right)} ${px(bottom)}`;
  return `${px(top)} ${px(right)} ${px(bottom)} ${px(left)}`;
}

function cssTracks(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value
    .map((track) => {
      if (typeof track === "number") return px(track);
      if (isObject(track) && typeof track.fr === "number") return `${track.fr}fr`;
      return track;
    })
    .join(" ");
}

function cssGridAxis(start: unknown, span: unknown): string | undefined {
  if (typeof start !== "number") return typeof span === "number" ? `span ${span}` : undefined;
  return typeof span === "number" ? `${start} / span ${span}` : `${start}`;
}

const CSS_VALUES: Readonly<Record<string, (value: unknown) => unknown>> = {
  visible: (value) => (value === false ? "hidden" : "visible"),
  x: px,
  y: px,
  width: px,
  height: px,
  perspective: px,
  gap: px,
  "row-gap": px,
  "column-gap": px,
  minWidth: px,
  maxWidth: px,
  minHeight: px,
  maxHeight: px,
  scrollX: px,
  scrollY: px,
  "grid-template-columns": cssTracks,
  "grid-template-rows": cssTracks,
  padding: cssSides,
  margin: cssSides
};

export const FLAT_STYLE_KEYS: Readonly<Record<string, string>> = {
  fontFamily: "font-family",
  fontSize: "font-size",
  fontWeight: "font-weight",
  fontStyle: "font-style",
  fontVariantNumeric: "font-variant-numeric",
  lineHeight: "line-height",
  letterSpacing: "letter-spacing",
  align: "text-align",
  verticalAlign: "vertical-align",
  color: "color",
  textDecoration: "text-decoration",
  textTransform: "text-transform",
  maxLines: "line-clamp",
  textOverflow: "text-overflow",
  textShadow: "text-shadow"
};

function cssRadius(value: unknown): unknown {
  return cssSides(value);
}

function flattenStyle(style: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const leftovers: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(style)) {
    const cssKey = FLAT_STYLE_KEYS[field];
    if (cssKey === undefined) {
      leftovers[field] = value;
      continue;
    }
    if (value === undefined) continue;
    if (field === "fontSize" || field === "letterSpacing") out[cssKey] = px(value);
    else if (field === "textDecoration" && Array.isArray(value)) out[cssKey] = value.join(" ");
    else out[cssKey] = value;
  }

  if (Object.keys(leftovers).length > 0) out.style = leftovers;
  return out;
}

const toKebab = (key: string): string => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

const spellPropKey = (key: string): string => {
  const mapped = CSS_KEY_MAP[key];
  if (mapped && mapped !== "(flattened)") return mapped;
  return FLAT_STYLE_KEYS[key] ?? toKebab(key);
};

export function spellElement(el: Record<string, unknown>): Record<string, unknown> {
  const { rotation, flipX, flipY, rotateX, rotateY, skewX, skewY, borderRadius, borderRadiusY, borderRadiusExpr, style, sizing, "grid-area": gridArea, overflow, overflowX, overflowY, scrollX, scrollY, ...rest } = el;
  const out: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(rest)) {
    if (key === "children" && Array.isArray(value)) {
      out.children = value.map(spellChild);
      continue;
    }
    const cssKey = CSS_KEY_MAP[key] ?? key;
    out[cssKey] = CSS_VALUES[key]?.(value) ?? value;
  }

  const axes = overflowAxes({ overflow, overflowX, overflowY } as OverflowFields);
  if (axes.x === axes.y) {
    if (axes.x !== "visible") out.overflow = axes.x;
  } else {
    out["overflow-x"] = axes.x;
    out["overflow-y"] = axes.y;
  }

  if (typeof scrollX === "number" && scrollX > 0) {
    out["scroll-x"] = px(scrollX);
  }
  if (typeof scrollY === "number" && scrollY > 0) {
    out["scroll-y"] = px(scrollY);
  }

  const spelledBorderRadiusY = borderRadiusY;
  const spelledBorderRadiusExpr = borderRadiusExpr;
  if (isObject(sizing)) {
    const {
      minWidth,
      maxWidth,
      minHeight,
      maxHeight,
      widthExpr,
      heightExpr,
      minWidthExpr,
      maxWidthExpr,
      minHeightExpr,
      maxHeightExpr,
      ...sizingRest
    } = sizing;
    if (typeof widthExpr === "string") {
      out.width = widthExpr;
      if (sizingRest.width === "fixed") delete sizingRest.width;
    }
    if (typeof heightExpr === "string") {
      out.height = heightExpr;
      if (sizingRest.height === "fixed") delete sizingRest.height;
    }
    if (minWidthExpr !== undefined) out["min-width"] = minWidthExpr;
    else if (minWidth !== undefined) out["min-width"] = px(minWidth);
    if (maxWidthExpr !== undefined) out["max-width"] = maxWidthExpr;
    else if (maxWidth !== undefined) out["max-width"] = px(maxWidth);
    if (minHeightExpr !== undefined) out["min-height"] = minHeightExpr;
    else if (minHeight !== undefined) out["min-height"] = px(minHeight);
    if (maxHeightExpr !== undefined) out["max-height"] = maxHeightExpr;
    else if (maxHeight !== undefined) out["max-height"] = px(maxHeight);
    if (Object.keys(sizingRest).length > 0) out.sizing = sizingRest;
  } else if (sizing !== undefined) {
    out.sizing = sizing;
  }

  if (isObject(gridArea)) {
    const column = cssGridAxis(gridArea.column, gridArea.columnSpan);
    const row = cssGridAxis(gridArea.row, gridArea.rowSpan);
    if (column) out["grid-column"] = column;
    if (row) out["grid-row"] = row;
  } else if (gridArea !== undefined) {
    out["grid-area"] = gridArea;
  }

  if (rotation !== undefined) out.rotate = `${rotation}deg`;

  const sx = flipX === true ? -1 : 1;
  const sy = flipY === true ? -1 : 1;
  if (sx === -1 || sy === -1) out.scale = `${sx} ${sy}`;
  if (rotateX !== undefined || rotateY !== undefined || skewX !== undefined || skewY !== undefined) {
    out.transform = [
      rotateX !== undefined ? `rotateX(${rotateX}deg)` : "",
      rotateY !== undefined ? `rotateY(${rotateY}deg)` : "",
      skewX !== undefined ? `skewX(${skewX}deg)` : "",
      skewY !== undefined ? `skewY(${skewY}deg)` : ""
    ]
      .filter(Boolean)
      .join(" ");
  }
  if (typeof spelledBorderRadiusExpr === "string") {
    out["border-radius"] = spelledBorderRadiusExpr;
  } else if (borderRadius !== undefined) {
    out["border-radius"] =
      spelledBorderRadiusY !== undefined
        ? `${cssRadius(borderRadius)} / ${cssRadius(spelledBorderRadiusY)}`
        : cssRadius(borderRadius);
  }

  if (isObject(style)) {
    if (el.type === "text") Object.assign(out, flattenStyle(style));
    else out.style = style;
  }
  if (el.type === "text" && Array.isArray(out.fills) && out.fills.length === 1) {
    const f = out.fills[0] as Record<string, unknown> | undefined;
    if (
      f &&
      f.type === "solid" &&
      f.enabled !== false &&
      f.opacity === undefined &&
      !f.tokenId &&
      (!f.blendMode || f.blendMode === "normal") &&
      typeof f.color === "string"
    ) {
      out.color = f.color;
      delete out.fills;
    }
  }
  if (Array.isArray(out.overrides)) {
    out.overrides = out.overrides.map((ov) =>
      isObject(ov) && typeof ov.property === "string"
        ? {
            ...ov,
            property:
              OVERRIDABLE_PROPERTY_SPELLINGS[ov.property as OverridableProperty] ??
              spellPropKey(ov.property)
          }
        : ov
    );
  }
  if (isObject(out.tokenBindings)) {
    const spelledBindings: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(out.tokenBindings)) {
      spelledBindings[spellPropKey(k)] = v;
    }
    out.tokenBindings = spelledBindings;
  }
  return out;
}

const spellChild = (child: unknown): unknown => (isObject(child) ? spellElement(child) : child);

export function applyCssSpelling(plain: Record<string, unknown>): Record<string, unknown> {
  const pages = plain.pages;
  if (!Array.isArray(pages)) return plain;
  return {
    ...plain,
    pages: pages.map((page) => {
      if (!isObject(page)) return page;
      const record = page as Record<string, unknown>;
      return Array.isArray(record.children)
        ? { ...record, children: (record.children as DesignElement[]).map(spellChild) }
        : page;
    })
  };
}
