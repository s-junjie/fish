import type { Effect } from "../../../core/dsl/types";
import type { AuthoredNormalizeHooks } from "../../../core/dsl/normalize/authored-hooks";
import type { ParsedShadow } from "../../../core/dsl/normalize/css-values";
import { backgroundLayers, paintFromBackgroundImage, parseBoxShadows, parseFilterValue } from "../../_host";

function shadowToEffect(sh: ParsedShadow): Effect {
  return {
    type: sh.inset ? "inner-shadow" : "drop-shadow",
    color: sh.color,
    offset: { x: sh.offsetX, y: sh.offsetY },
    blur: sh.blur,
    ...(sh.spread ? { spread: sh.spread } : {}),
    enabled: true
  };
}

function normalizeBoxShadow(raw: unknown): Effect[] | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "none") return undefined;
  const shadows = parseBoxShadows(trimmed);
  if (shadows.length === 0) return undefined;
  return shadows.reverse().map(shadowToEffect);
}

function normalizeTextShadow(raw: unknown): Effect[] | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "none") return undefined;
  const shadows = parseBoxShadows(trimmed).filter((sh) => !sh.inset);
  if (shadows.length === 0) return undefined;
  return shadows.reverse().map(shadowToEffect);
}

function takeTextShadow<T extends { textShadow?: string }>(
  style: T
): { style: T; effects: Effect[] } {
  const effects = normalizeTextShadow(style.textShadow);
  if (!effects) return { style, effects: [] };
  const { textShadow: _alias, ...rest } = style;
  return { style: rest as T, effects };
}

export const AGENT_AUTHORED_HOOKS: AuthoredNormalizeHooks = {
  paintFromBackgroundImage,
  backgroundLayers,
  parseFilterValue,
  shadowToEffect,
  normalizeBoxShadow,
  takeTextShadow
};
