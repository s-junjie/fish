import type { Effect, Paint } from "../dsl/types";
import { hexToRgb, parseBlendFlood, parseColorAlpha, rgbToHex } from "./color-utils";

export function hasBackdropSurfaceInEffects(effects: readonly Effect[] | undefined): boolean {
  if (!effects || effects.length === 0) return false;
  for (let i = 0; i < effects.length; i++) {
    const ef = effects[i];
    if (ef && ef.enabled !== false && (ef.type === "liquid-glass" || ef.type === "backdrop-blur")) {
      return true;
    }
  }
  return false;
}

export function hasBlendOnlyFillStack(fills: readonly Paint[] | undefined): boolean {
  if (!fills || fills.length === 0) return false;
  const active = fills.filter((f) => f && f.enabled !== false);
  return active.length > 0 && active.every((f) => Boolean(f.blendMode && f.blendMode !== "normal"));
}

export function shouldKnockOutDropShadow(
  fills: readonly Paint[] | undefined,
  effects: readonly Effect[] | undefined,
  shadowBlendMode?: string
): boolean {
  return (
    hasBackdropSurfaceInEffects(effects) ||
    hasBlendOnlyFillStack(fills) ||
    Boolean(shadowBlendMode && shadowBlendMode !== "normal")
  );
}

export function isIdentityBlendPaint(f: Paint): boolean {
  if (f.type !== "solid") return false;
  const c = f.color.trim().toLowerCase();
  const isWhite =
    c === "#fff" ||
    c === "#ffffff" ||
    c === "rgb(255, 255, 255)" ||
    c === "rgb(255,255,255)" ||
    c === "rgba(255, 255, 255, 1)" ||
    c === "rgba(255,255,255,1)";
  if (isWhite && (f.blendMode === "multiply" || f.blendMode === "color-burn")) return true;
  const isBlack =
    c === "#000" ||
    c === "#000000" ||
    c === "rgb(0, 0, 0)" ||
    c === "rgb(0,0,0)" ||
    c === "rgba(0, 0, 0, 1)" ||
    c === "rgba(0,0,0,1)";
  if (isBlack && (f.blendMode === "screen" || f.blendMode === "color-dodge")) return true;
  return false;
}

export function resolveSolidPaintBlend(
  f: Paint,
  activeFills: readonly Paint[],
  hasGlass: boolean,
  isMaskStencil: boolean
): { fillVal?: string; opacity: number; blendMode?: string } {
  const isIdentityBlend = isIdentityBlendPaint(f);
  const rawOpacity = typeof f.opacity === "number" ? f.opacity : 1;
  if (isIdentityBlend) {
    return { opacity: 0, blendMode: undefined };
  }
  if (f.type !== "solid") {
    return {
      opacity: rawOpacity,
      blendMode: f.blendMode && f.blendMode !== "normal" ? f.blendMode : undefined
    };
  }
  void hasGlass;
  if (!isMaskStencil && (f.blendMode === "plus-lighter" || f.blendMode === "color-burn")) {
    const { floodColor, floodOpacity, effectiveBlendMode } = parseBlendFlood(f.color, f.blendMode);
    const netOpacity = rawOpacity * floodOpacity;
    const isOpaqueWhiteAdd =
      effectiveBlendMode === "plus-lighter" &&
      floodColor.toLowerCase() === "#ffffff" &&
      netOpacity >= 0.999;
    return {
      fillVal: floodColor,
      opacity: netOpacity,
      blendMode:
        !isOpaqueWhiteAdd && effectiveBlendMode && effectiveBlendMode !== "normal"
          ? effectiveBlendMode
          : undefined
    };
  }
  const isBlendOnlyStack =
    !isMaskStencil &&
    activeFills.length > 0 &&
    activeFills.every((p) => Boolean(p.blendMode && p.blendMode !== "normal"));
  if (isBlendOnlyStack && (f.blendMode === "lighten" || f.blendMode === "screen")) {
    const { hex6, alphaPct } = parseColorAlpha(f.color);
    const { r, g, b } = hexToRgb(hex6);
    const m = Math.max(r, g, b) / 255;
    if (m <= 0) return { fillVal: "#000000", opacity: 0, blendMode: undefined };
    const scale = f.blendMode === "lighten" ? 0.15 : 1;
    return {
      fillVal: rgbToHex(r / m, g / m, b / m),
      opacity: Math.round(rawOpacity * (alphaPct / 100) * m * scale * 1000) / 1000,
      blendMode: f.blendMode
    };
  }
  const isBaseLessBlendStack =
    isBlendOnlyStack &&
    activeFills.length > 1 &&
    activeFills.some((p) => p.blendMode === "luminosity");
  if (isBaseLessBlendStack && f.blendMode === "color-dodge") {
    const { hex6, alphaPct } = parseColorAlpha(f.color);
    const { r, g, b } = hexToRgb(hex6);
    const m = Math.max(r, g, b) / 255;
    if (m <= 0) return { fillVal: "#000000", opacity: 0, blendMode: undefined };
    return {
      fillVal: rgbToHex(r / m, g / m, b / m),
      opacity: rawOpacity * (alphaPct / 100) * m * 0.2,
      blendMode: "color-dodge"
    };
  }
  if (isBaseLessBlendStack && f.blendMode === "luminosity") {
    const dodgeFill = activeFills.find((p) => p.type === "solid" && p.blendMode === "color-dodge") as
      | (Paint & { type: "solid" })
      | undefined;
    if (dodgeFill) {
      const { hex6, alphaPct } = parseColorAlpha(dodgeFill.color);
      const { r, g, b } = hexToRgb(hex6);
      const dodgeFactor = Math.min(
        0.85,
        (typeof dodgeFill.opacity === "number" ? dodgeFill.opacity : 1) *
          (alphaPct / 100) *
          (Math.max(r, g, b) / 255)
      );
      const netDarkAlpha = Math.max(0.08, 1 - (1 - rawOpacity) / (1 - dodgeFactor));
      return {
        fillVal: f.color,
        opacity: netDarkAlpha,
        blendMode: "luminosity"
      };
    }
  }
  return {
    fillVal: f.color,
    opacity: rawOpacity,
    blendMode: f.blendMode && f.blendMode !== "normal" ? f.blendMode : undefined
  };
}
