import { Stroke, StrokeSide } from "../dsl/types";
import { DEFAULT_DASH } from "../dsl/constants";

export interface ResolvedStrokeWeights {
  top: number;
  right: number;
  bottom: number;
  left: number;
  isUniform: boolean;
}

export function resolveStrokeWeights(stroke: Stroke): ResolvedStrokeWeights {
  const w = Math.max(0, stroke.width ?? 1);
  const side: StrokeSide = stroke.side ?? "all";

  if (side === "top") {
    return { top: w, right: 0, bottom: 0, left: 0, isUniform: false };
  }
  if (side === "right") {
    return { top: 0, right: w, bottom: 0, left: 0, isUniform: false };
  }
  if (side === "bottom") {
    return { top: 0, right: 0, bottom: w, left: 0, isUniform: false };
  }
  if (side === "left") {
    return { top: 0, right: 0, bottom: 0, left: w, isUniform: false };
  }
  if (side === "custom") {
    const s = stroke.sides;
    const top = Math.max(0, s?.top ?? 0);
    const right = Math.max(0, s?.right ?? 0);
    const bottom = Math.max(0, s?.bottom ?? 0);
    const left = Math.max(0, s?.left ?? 0);
    const isUniform = top === right && right === bottom && bottom === left && left === w;
    return { top, right, bottom, left, isUniform };
  }

  return { top: w, right: w, bottom: w, left: w, isUniform: true };
}

export interface StrokeDashAttrs {
  strokeDasharray?: string;
  strokeDashoffset?: string;
  strokeMiterlimit?: number;
  strokeLinecap?: Stroke["cap"];
  strokeLinejoin?: Stroke["join"];
}

export function dottedDashPattern(width: number, cap?: Stroke["cap"]): [number, number] {
  const w = Math.round(Math.max(0.5, width) * 100) / 100;
  return cap === "butt" ? [w, w] : [0, Math.round(w * 2 * 100) / 100];
}

export function strokeDashAttrs(s: Stroke): StrokeDashAttrs {
  const hasAnyDashArray = Boolean(s.dashArray && s.dashArray.length > 0);
  const hasPositiveDash = hasAnyDashArray && s.dashArray!.some((v) => v > 0);
  const effectiveWidth =
    s.width > 0
      ? s.width
      : (() => {
          const rw = resolveStrokeWeights(s);
          return Math.max(rw.top, rw.right, rw.bottom, rw.left);
        })();
  const implicitDotted = !hasAnyDashArray && s.style === "dotted";
  const linecap = s.cap ?? (implicitDotted ? "round" : undefined);
  const pattern = hasPositiveDash
    ? s.dashArray!
    : !hasAnyDashArray && s.style === "dashed"
      ? [...DEFAULT_DASH]
      : implicitDotted
        ? dottedDashPattern(effectiveWidth, linecap)
        : null;
  return {
    ...(pattern ? { strokeDasharray: pattern.join(" ") } : {}),
    ...(pattern && s.dashOffset ? { strokeDashoffset: String(s.dashOffset) } : {}),
    ...(s.miterLimit !== undefined ? { strokeMiterlimit: s.miterLimit } : {}),
    ...(linecap ? { strokeLinecap: linecap } : {}),
    ...(s.join ? { strokeLinejoin: s.join } : {})
  };
}
