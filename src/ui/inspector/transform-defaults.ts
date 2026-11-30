import type { DesignElement } from "../../core/dsl/types";
import { roundFieldNumber } from "../field-number";
import { MIXED_LABEL, type Resolved } from "./mixed";

export const TRANSFORM_DEFAULTS = {
  rotateX: 0,
  rotateY: 0,
  perspective: 800,
  skewX: 0,
  skewY: 0,
  offsetX: 0,
  offsetY: 0,
  scaleX: 1,
  scaleY: 1
} as const;

export function hasVisualOffset(el: DesignElement): boolean {
  return (
    (el.offsetX ?? TRANSFORM_DEFAULTS.offsetX) !== TRANSFORM_DEFAULTS.offsetX ||
    (el.offsetY ?? TRANSFORM_DEFAULTS.offsetY) !== TRANSFORM_DEFAULTS.offsetY
  );
}

export function hasVisualScale(el: DesignElement): boolean {
  return (
    (el.scaleX ?? TRANSFORM_DEFAULTS.scaleX) !== TRANSFORM_DEFAULTS.scaleX ||
    (el.scaleY ?? TRANSFORM_DEFAULTS.scaleY) !== TRANSFORM_DEFAULTS.scaleY
  );
}

export function resetVisualOffset<T extends DesignElement>(el: T): T {
  if (el.offsetX === undefined && el.offsetY === undefined) return el;
  const next = { ...el };
  delete next.offsetX;
  delete next.offsetY;
  return next;
}

export function resetVisualScale<T extends DesignElement>(el: T): T {
  if (el.scaleX === undefined && el.scaleY === undefined) return el;
  const next = { ...el };
  delete next.scaleX;
  delete next.scaleY;
  return next;
}

export function formatOffsetReadout(offsetX: Resolved<number>, offsetY: Resolved<number>): string {
  if (offsetX.mixed || offsetY.mixed) return MIXED_LABEL;
  const fmt = (n: number) => {
    const r = roundFieldNumber(n) || 0;
    return r > 0 ? `+${r}` : String(r);
  };
  return `${fmt(offsetX.value)}, ${fmt(offsetY.value)}`;
}

export function formatScaleReadout(scaleX: Resolved<number>, scaleY: Resolved<number>): string {
  if (scaleX.mixed || scaleY.mixed) return MIXED_LABEL;
  const round3 = (n: number) => Math.round(n * 1000) / 1000 || 0;
  const sx = round3(scaleX.value);
  const sy = round3(scaleY.value);
  return sx === sy ? `×${sx}` : `×${sx}, ×${sy}`;
}

export function transformDiffersFromDefault(el: DesignElement): boolean {
  return (
    (el.rotateX ?? TRANSFORM_DEFAULTS.rotateX) !== TRANSFORM_DEFAULTS.rotateX ||
    (el.rotateY ?? TRANSFORM_DEFAULTS.rotateY) !== TRANSFORM_DEFAULTS.rotateY ||
    (el.perspective ?? TRANSFORM_DEFAULTS.perspective) !== TRANSFORM_DEFAULTS.perspective ||
    (el.skewX ?? TRANSFORM_DEFAULTS.skewX) !== TRANSFORM_DEFAULTS.skewX ||
    (el.skewY ?? TRANSFORM_DEFAULTS.skewY) !== TRANSFORM_DEFAULTS.skewY ||
    hasVisualOffset(el) ||
    hasVisualScale(el)
  );
}
