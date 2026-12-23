import type { Effect, LiquidGlassEffect } from "../types";
import { LIQUID_GLASS_DEFAULTS, clampGlassParam } from "../liquid-glass";
import { asBoolean, asNumber, isPlainObject, pxLength, type NormalizationRepair } from "./shared";
import { readBlendMode } from "./blend-mode";
import { normalizeTear } from "./tear";

const EFFECT_META_KEYS = ["type", "enabled", "tokenId", "tokenBindings"];
const SHADOW_KEYS = ["color", "offset", "offsetX", "offsetY", "x", "y", "blur", "spread", "blendMode", "blend", "mix-blend-mode"];
const EFFECT_TYPE_KEYS: Readonly<Record<string, readonly string[]>> = {
  "drop-shadow": SHADOW_KEYS,
  "inner-shadow": SHADOW_KEYS,
  "layer-blur": ["blur"],
  "backdrop-blur": ["blur"],
  "liquid-glass": ["frost", "refraction", "depth", "dispersion", "lightAngle", "lightIntensity", "splay"],
  tear: ["form", "profile", "side", "at", "scale", "roughness", "fiber", "seed", "inset"]
};
const EFFECT_KEY_HINTS: Readonly<Record<string, string>> = {
  radius: "blur",
  blurRadius: "blur",
  blurradius: "blur",
  sigma: "blur",
  strength: "blur",
  amount: "blur",
  colour: "color",
  colors: "color",
  opacity: "enabled"
};

function reportUnknownEffectKeys(
  item: Record<string, unknown>,
  type: string,
  index: number,
  path: string | undefined,
  repairs: NormalizationRepair[] | undefined
): void {
  if (!path || !repairs) return;
  const allowed = new Set([...EFFECT_META_KEYS, ...(EFFECT_TYPE_KEYS[type] ?? [])]);
  for (const key of Object.keys(item)) {
    if (allowed.has(key)) continue;
    const lowered = key.toLowerCase();
    const suggestion =
      EFFECT_KEY_HINTS[key] ??
      EFFECT_KEY_HINTS[lowered] ??
      (allowed.has(lowered) ? lowered : undefined);
    repairs.push({
      kind: "effect",
      path: `${path}/${index}/${key}`,
      message: `unknown key "${key}" in effects entry (${type})${suggestion ? ` — did you mean "${suggestion}"?` : ""}; allowed keys: ${[...allowed].join(", ")}`
    });
  }
}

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

export function normalizeEffects(
  raw: unknown,
  path?: string,
  repairs?: NormalizationRepair[]
): Effect[] {
  if (!Array.isArray(raw)) return [];
  const out: Effect[] = [];
  raw.forEach((item, index) => {
    if (!isPlainObject(item)) return;
    const type = typeof item.type === "string" ? item.type.toLowerCase() : "";
    if (!EFFECT_TYPE_KEYS[type]) {
      if (path && repairs) {
        repairs.push({
          kind: "effect",
          path: `${path}/${index}/type`,
          message: `unknown effect type ${JSON.stringify(item.type)}; expected one of: ${Object.keys(EFFECT_TYPE_KEYS).join(" | ")}`
        });
      }
      return;
    }
    reportUnknownEffectKeys(item, type, index, path, repairs);
    if (type === "drop-shadow") {
      const effect = dropShadowFrom(item);
      if (effect) out.push(effect);
    } else if (type === "inner-shadow") {
      const effect = innerShadowFrom(item);
      if (effect) out.push(effect);
    } else if (type === "layer-blur" || type === "backdrop-blur") {
      if (path && repairs) {
        if (item.blur === undefined) {
          repairs.push({
            kind: "effect",
            path: `${path}/${index}/blur`,
            message: `${type} needs "blur" in px, e.g. { "type": "${type}", "blur": 22 }`
          });
        } else if (pxLength(item.blur) === undefined) {
          repairs.push({
            kind: "effect",
            path: `${path}/${index}/blur`,
            message: `${type} "blur" must be a pixel number; got ${JSON.stringify(item.blur)}`
          });
        }
      }
      out.push({
        type,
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
  });
  return out;
}
