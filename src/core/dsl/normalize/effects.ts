import type { Effect, LiquidGlassEffect } from "../types";
import { LIQUID_GLASS_DEFAULTS, clampGlassParam } from "../liquid-glass";
import { asBoolean, asNumber, isPlainObject, pxLength } from "./shared";
import { readBlendMode } from "./blend-mode";
import { normalizeTear } from "./tear";

function effectTokens(raw: Record<string, unknown>): { tokenId?: string; tokenBindings?: Record<string, string> } {
  const tokenId = typeof raw.tokenId === "string" && raw.tokenId ? raw.tokenId : undefined;
  const bindings: Record<string, string> = {};
  if (isPlainObject(raw.tokenBindings)) {
    for (const [prop, id] of Object.entries(raw.tokenBindings as Record<string, unknown>)) {
      if (typeof id === "string" && id) bindings[prop] = id;
    }
  }
  return {
    ...(tokenId ? { tokenId } : {}),
    ...(Object.keys(bindings).length > 0 ? { tokenBindings: bindings } : {})
  };
}

export function dropShadowFrom(raw: unknown): Effect | undefined {
  if (!isPlainObject(raw)) return undefined;
  const spread = asNumber(raw.spread);
  const offset = isPlainObject(raw.offset) ? raw.offset : undefined;
  const blendMode = readBlendMode(raw).mode;
  return {
    type: "drop-shadow",
    color: (typeof raw.color === "string" && raw.color) || "rgba(0,0,0,0.25)",
    offset: {
      x: pxLength(raw.offsetX ?? raw.x ?? offset?.x) ?? 0,
      y: pxLength(raw.offsetY ?? raw.y ?? offset?.y) ?? 0
    },
    blur: Math.max(0, pxLength(raw.blur) ?? 0),
    ...(spread !== undefined ? { spread } : {}),
    ...(blendMode && blendMode !== "normal" ? { blendMode } : {}),
    ...effectTokens(raw),
    enabled: asBoolean(raw.enabled) ?? true
  };
}

export function innerShadowFrom(raw: unknown): Effect | undefined {
  if (!isPlainObject(raw)) return undefined;
  const spread = asNumber(raw.spread);
  const offset = isPlainObject(raw.offset) ? raw.offset : undefined;
  const blendMode = readBlendMode(raw).mode;
  return {
    type: "inner-shadow",
    color: (typeof raw.color === "string" && raw.color) || "rgba(0,0,0,0.35)",
    offset: {
      x: pxLength(raw.offsetX ?? raw.x ?? offset?.x) ?? 0,
      y: pxLength(raw.offsetY ?? raw.y ?? offset?.y) ?? 0
    },
    blur: Math.max(0, pxLength(raw.blur) ?? 0),
    ...(spread !== undefined ? { spread } : {}),
    ...(blendMode && blendMode !== "normal" ? { blendMode } : {}),
    ...effectTokens(raw),
    enabled: asBoolean(raw.enabled) ?? true
  };
}

export function liquidGlassFrom(raw: unknown): LiquidGlassEffect | undefined {
  if (!isPlainObject(raw)) return undefined;
  const p = LIQUID_GLASS_DEFAULTS;
  return {
    type: "liquid-glass",
    frost: clampGlassParam("frost", asNumber(raw.frost) ?? p.frost),
    refraction: clampGlassParam("refraction", asNumber(raw.refraction) ?? p.refraction),
    depth: clampGlassParam("depth", asNumber(raw.depth) ?? p.depth),
    dispersion: clampGlassParam("dispersion", asNumber(raw.dispersion) ?? p.dispersion),
    lightAngle: clampGlassParam("lightAngle", asNumber(raw.lightAngle) ?? p.lightAngle),
    lightIntensity: clampGlassParam("lightIntensity", asNumber(raw.lightIntensity) ?? p.lightIntensity),
    splay: clampGlassParam("splay", asNumber(raw.splay) ?? p.splay),
    ...effectTokens(raw),
    enabled: asBoolean(raw.enabled) ?? true
  };
}

export function normalizeEffects(raw: unknown): Effect[] {
  if (!Array.isArray(raw)) return [];
  const out: Effect[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const type = typeof item.type === "string" ? item.type.toLowerCase() : "";
    if (type === "drop-shadow") {
      const effect = dropShadowFrom(item);
      if (effect) out.push(effect);
    } else if (type === "inner-shadow") {
      const effect = innerShadowFrom(item);
      if (effect) out.push(effect);
    } else if (type === "layer-blur") {
      out.push({
        type: "layer-blur",
        blur: Math.max(0, pxLength(item.blur) ?? 0),
        ...effectTokens(item),
        enabled: asBoolean(item.enabled) ?? true
      });
    } else if (type === "backdrop-blur") {
      out.push({
        type: "backdrop-blur",
        blur: Math.max(0, pxLength(item.blur) ?? 0),
        ...effectTokens(item),
        enabled: asBoolean(item.enabled) ?? true
      });
    } else if (type === "liquid-glass") {
      const effect = liquidGlassFrom(item);
      if (effect) out.push(effect);
    } else if (type === "tear") {
      const effect = normalizeTear(item);
      if (effect) out.push(effect);
    }
  }
  return out;
}
