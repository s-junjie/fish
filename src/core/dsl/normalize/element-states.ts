import type { CornerRadius, ElementSizing, ElementStateStyle, ElementStateTransition, SlideEasing } from "../types";
import { SLIDE_EASINGS } from "../schema-enums";
import { normalizeEffects } from "./effects";
import { readBlendMode, reportRefusedBlendMode } from "./blend-mode";
import type { AuthoredNormalizeHooks } from "./authored-hooks";
import { normalizeFillStack } from "./paint";
import { asBoolean, asNumber, canonicalKey, isPlainObject, opacityValue, type NormalizationRepair } from "./shared";
import { applyNormalizedBorderRadius, normalizeStrokes } from "./stroke";
import { normalizePartialTextStyle } from "./text-sizing";
import { absorbTransform, settleSkew } from "./transform";

const MAX_STATE_TRANSITION_MS = 5000;

export function asCornerRadius(raw: unknown): CornerRadius | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.max(0, raw);
  if (Array.isArray(raw) && raw.length === 4 && raw.every((v) => typeof v === "number" && Number.isFinite(v))) {
    return raw.map((v) => Math.max(0, v as number)) as CornerRadius;
  }
  return undefined;
}

export function normalizeElementStateStyle(
  raw: unknown,
  path: string,
  repairs: NormalizationRepair[],
  box?: { width: number; height: number },
  authoredHooks?: AuthoredNormalizeHooks
): ElementStateStyle | undefined {
  if (!isPlainObject(raw)) return undefined;
  const el = raw;
  const out: Record<string, unknown> = {};

  if (
    el.fills !== undefined ||
    el.fill !== undefined ||
    el.background !== undefined ||
    el.backgroundColor !== undefined ||
    el["background-color"] !== undefined
  ) {
    const fillInput =
      el.fills === undefined && el.fill !== undefined
        ? { ...el, fills: Array.isArray(el.fill) ? el.fill : [el.fill] }
        : el;
    const fills = normalizeFillStack(fillInput, path, repairs, authoredHooks, box);
    if (fills !== undefined) out.fills = fills;
  }

  const fillEnabled = asBoolean(el.fillEnabled);
  if (fillEnabled !== undefined) out.fillEnabled = fillEnabled;

  if (el.strokes !== undefined || el.border !== undefined) {
    const strokes = normalizeStrokes(el, path, repairs);
    if (strokes) out.strokes = strokes;
    else if (Array.isArray(el.strokes) && el.strokes.length === 0) out.strokes = [];
  }

  const effects = el.effects !== undefined ? normalizeEffects(el.effects, `${path}/effects`, repairs) : [];

  const backdropFilterRaw = el["backdrop-filter"] ?? el.backdropFilter;
  if (
    authoredHooks &&
    typeof backdropFilterRaw === "string" &&
    backdropFilterRaw.trim() &&
    backdropFilterRaw.trim() !== "none"
  ) {
    const parsed = authoredHooks.parseFilterValue(backdropFilterRaw);
    if (parsed.blur !== undefined && parsed.blur > 0) {
      effects.push({ type: "backdrop-blur", blur: parsed.blur, enabled: true });
    }
  }

  const boxShadowRaw = el.boxShadow ?? el["box-shadow"];
  if (authoredHooks && typeof boxShadowRaw === "string" && boxShadowRaw.trim() && boxShadowRaw.trim() !== "none") {
    const bsEffects = authoredHooks.normalizeBoxShadow(boxShadowRaw);
    if (bsEffects && bsEffects.length) effects.push(...bsEffects);
  }

  const textShadowRaw = el.textShadow ?? el["text-shadow"];
  if (authoredHooks && typeof textShadowRaw === "string" && textShadowRaw.trim() && textShadowRaw.trim() !== "none") {
    const tsEffects = authoredHooks.normalizeBoxShadow(textShadowRaw);
    if (tsEffects && tsEffects.length) effects.push(...tsEffects);
  }

  if (effects.length > 0 || el.effects !== undefined) {
    out.effects = effects;
  }

  const opacity = opacityValue(el.opacity);
  if (opacity !== undefined) out.opacity = opacity;

  const blend = readBlendMode(el);
  if (blend.mode) out.blendMode = blend.mode;
  else reportRefusedBlendMode(blend, "element", `${path}/blendMode`, repairs);

  if (el.borderRadius !== undefined || el["border-radius"] !== undefined) {
    applyNormalizedBorderRadius(el, out, path, repairs, box ?? { width: 0, height: 0 });
  }

  const stateRadiusY = asCornerRadius(el.borderRadiusY);
  if (stateRadiusY !== undefined) out.borderRadiusY = stateRadiusY;

  const smoothing = asNumber(el.cornerSmoothing);
  if (smoothing !== undefined) out.cornerSmoothing = Math.min(1, Math.max(0, smoothing));

  for (const key of ["rotation", "rotateX", "rotateY", "skewX", "skewY", "offsetX", "offsetY"] as const) {
    const n = asNumber(el[key]);
    if (n !== undefined) out[key] = n;
  }
  for (const sKey of ["scaleX", "scaleY"] as const) {
    const s = asNumber(el[sKey]);
    if (s !== undefined && s >= 0) out[sKey] = Math.min(100, s);
  }
  const sweep = asNumber(el.sweep);
  if (sweep !== undefined) out.sweep = Math.min(360, Math.max(0, sweep));
  const startAngle = asNumber(el.startAngle);
  if (startAngle !== undefined) out.startAngle = ((startAngle % 360) + 360) % 360;
  const innerRadius = asNumber(el.innerRadius);
  if (innerRadius !== undefined) out.innerRadius = Math.min(0.99, Math.max(0, innerRadius));
  const gap = asNumber(el.gap);
  if (gap !== undefined) out.gap = Math.min(180, Math.max(0, gap));
  const sides = asNumber(el.sides);
  if (sides !== undefined) out.sides = Math.max(3, Math.round(sides));
  const points = asNumber(el.points);
  if (points !== undefined) out.points = Math.min(60, Math.max(3, Math.round(points)));
  const perspective = asNumber(el.perspective);
  if (perspective !== undefined && perspective > 0) out.perspective = perspective;
  for (const flip of ["flipX", "flipY"] as const) {
    const b = asBoolean(el[flip]);
    if (b !== undefined) out[flip] = b;
  }
  absorbTransform(el, out, path, repairs);
  settleSkew(out, path, repairs);

  if (typeof el.color === "string" && el.color.trim()) {
    out.color = el.color.trim();
  }

  if (el.style !== undefined) {
    const partialStyle = normalizePartialTextStyle(el.style, `${path}/style`, repairs);
    if (partialStyle) out.style = partialStyle;
  }

  for (const sid of ["fillStyleId", "strokeStyleId", "textStyleId", "effectStyleId"] as const) {
    const v = el[sid];
    if (typeof v === "string" && v.trim()) out[sid] = v.trim();
    else if (v === null) out[sid] = null;
  }

  return Object.keys(out).length > 0 ? (out as ElementStateStyle) : undefined;
}

export function normalizeElementStateTransition(raw: unknown): ElementStateTransition | undefined {
  if (!isPlainObject(raw)) return undefined;
  const out: ElementStateTransition = {};
  const duration = asNumber(raw.durationMs);
  if (duration !== undefined) {
    out.durationMs = Math.min(MAX_STATE_TRANSITION_MS, Math.max(0, Math.round(duration)));
  }
  if (typeof raw.easing === "string") {
    const key = canonicalKey(raw.easing);
    if ((SLIDE_EASINGS as readonly string[]).includes(key)) {
      out.easing = key as SlideEasing;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
