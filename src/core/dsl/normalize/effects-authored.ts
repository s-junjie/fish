import type { Effect } from "../types";
import { parseBoxShadows, type ParsedShadow } from "../../import/css-values";

export function shadowToEffect(sh: ParsedShadow): Effect {
  return {
    type: sh.inset ? "inner-shadow" : "drop-shadow",
    color: sh.color,
    offset: { x: sh.offsetX, y: sh.offsetY },
    blur: sh.blur,
    ...(sh.spread ? { spread: sh.spread } : {}),
    enabled: true
  };
}

export function normalizeBoxShadow(raw: unknown): Effect[] | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "none") return undefined;
  const shadows = parseBoxShadows(trimmed);
  if (shadows.length === 0) return undefined;
  return shadows.reverse().map(shadowToEffect);
}

export function normalizeTextShadow(raw: unknown): Effect[] | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "none") return undefined;
  const shadows = parseBoxShadows(trimmed).filter((sh) => !sh.inset);
  if (shadows.length === 0) return undefined;
  return shadows.reverse().map(shadowToEffect);
}

export function takeTextShadow<T extends { textShadow?: string }>(
  style: T
): { style: T; effects: Effect[] } {
  const effects = normalizeTextShadow(style.textShadow);
  if (!effects) return { style, effects: [] };
  const { textShadow: _alias, ...rest } = style;
  return { style: rest as T, effects };
}
