

import { type SizeMode } from "../types";
import { deepEqual } from "../../deep-equal";
import { canonicalKey, isPlainObject, ElementType, NormalizationRepair } from "./shared";
import { sizeModeFrom, type SizingAxis } from "./text-sizing";

export const FLAT_TEXT_KEYS: Record<string, string> = {
  "font-size": "fontSize",
  "font-weight": "fontWeight",
  "font-family": "fontFamily",
  "font-style": "fontStyle",
  "line-height": "lineHeight",
  "letter-spacing": "letterSpacing",
  "text-align": "align",
  "text-transform": "textTransform",
  "text-decoration": "textDecoration",

  "vertical-align": "verticalAlign",
  "text-shadow": "textShadow",
  "font-variant-numeric": "fontVariantNumeric",
  "text-overflow": "textOverflow",
  "line-clamp": "maxLines",
  "-webkit-line-clamp": "maxLines",
  "webkit-line-clamp": "maxLines",

  "max-lines": "maxLines",
  maxLines: "maxLines",

  color: "color"
};

export function flatSizeMode(raw: unknown, axis: SizingAxis): SizeMode | "percent" | undefined {
  if (typeof raw === "string") {
    const match = raw.trim().match(/^(\d+(?:\.\d+)?)%$/);
    if (match) return match[1] === "100" ? "fill" : "percent";
  }
  return sizeModeFrom(raw, axis);
}

const STYLE_KEY_CANON: Record<string, string> = {
  fill: "fill",
  "text-color": "textColor",
  size: "size",
  weight: "weight",
  "token-bindings": "tokenBindings"
};

const STORED_TEXT_KEYS: ReadonlySet<string> = new Set(Object.values(FLAT_TEXT_KEYS));

export function canonicalizeStyleKeys(
  raw: unknown,
  path?: string,
  repairs?: NormalizationRepair[]
): Record<string, unknown> {
  if (!isPlainObject(raw)) return {};
  const style = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const aliases: Array<{ key: string; target: string; value: unknown }> = [];
  const unknown: string[] = [];

  for (const key of Object.keys(style)) {

    if (key.includes("_")) {
      unknown.push(key);
      continue;
    }
    const canonical = canonicalKey(key);
    const target = FLAT_TEXT_KEYS[canonical];
    if (target !== undefined) {
      if (target === key) out[key] = style[key];
      else aliases.push({ key, target, value: style[key] });
    } else if (STORED_TEXT_KEYS.has(key)) {
      out[key] = style[key];
    } else {
      const stored = STYLE_KEY_CANON[canonical];
      if (stored) out[stored] = style[key];
      else unknown.push(key);
    }
  }
  for (const { key, target, value } of aliases) {
    if (out[target] === undefined) {
      out[target] = value;
    } else if (!deepEqual(out[target], value)) {
      repairs?.push({
        kind: "dropped-property",
        path: `${path ?? ""}/style/${key}`,
        message: `"${key}" ignored: style.${target} is already ${JSON.stringify(out[target])}`
      });
    }
  }
  for (const key of unknown) {
    repairs?.push({
      kind: "dropped-property",
      path: `${path ?? ""}/style/${key}`,
      message: `unknown property "${key}" is unsupported inside style; dropped`
    });
  }
  return out;
}

export function absorbFlatText(
  el: Record<string, unknown>,
  type: ElementType,
  path: string,
  repairs: NormalizationRepair[]
): Record<string, unknown> {
  if (type !== "text") return el;
  const folds: Array<{ key: string; target: string; value: unknown }> = [];
  for (const key of Object.keys(el)) {

    if (key === "style" || key.includes("_")) continue;
    const target = FLAT_TEXT_KEYS[canonicalKey(key)];
    if (target) folds.push({ key, target, value: el[key] });
  }
  if (folds.length === 0) return el;

  const style: Record<string, unknown> = isPlainObject(el.style)
    ? { ...(el.style as Record<string, unknown>) }
    : {};

  const held = (target: string): { key: string; value: unknown } | undefined => {
    if (style[target] !== undefined) return { key: target, value: style[target] };
    for (const key of Object.keys(style)) {
      if (FLAT_TEXT_KEYS[canonicalKey(key)] === target) return { key, value: style[key] };
    }
    return undefined;
  };
  for (const { key, target, value } of folds) {
    const existing = held(target);
    if (!existing) {

      style[target] = value;
    } else if (!deepEqual(existing.value, value)) {
      repairs.push({ kind: "dropped-property", path: `${path}/${key}`, message: `outer "${key}" ignored: style.${existing.key} is already set` });
    }
  }
  const out: Record<string, unknown> = { ...el, style };
  for (const { key } of folds) delete out[key];
  return out;
}
