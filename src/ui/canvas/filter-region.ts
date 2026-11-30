import { Effect, DropShadowEffect, InnerShadowEffect, LayerBlurEffect } from "../../core/dsl/types";

export interface FilterRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function computeFilterRegion(
  width: number,
  height: number,
  activeEffects: Effect[],
  minPadFloor?: number
): FilterRegion {
  const w = Math.max(1, width || 100);
  const h = Math.max(1, height || 100);

  let padLeft = 0;
  let padRight = 0;
  let padTop = 0;
  let padBottom = 0;

  for (const ef of activeEffects) {
    if (ef.type === "drop-shadow") {
      const shadow = ef as DropShadowEffect;
      const dx = shadow.offset?.x ?? 0;
      const dy = shadow.offset?.y ?? 4;
      const blur = Math.max(0, shadow.blur ?? 4);
      const spread = (shadow as any).spread ?? 0;
      const radius = Math.max(0, spread) + blur * 3;
      padLeft = Math.max(padLeft, -dx + radius);
      padRight = Math.max(padRight, dx + radius);
      padTop = Math.max(padTop, -dy + radius);
      padBottom = Math.max(padBottom, dy + radius);
    } else if (ef.type === "inner-shadow") {
      const inner = ef as InnerShadowEffect;
      const dx = inner.offset?.x ?? 0;
      const dy = inner.offset?.y ?? 4;
      const radius = Math.abs(inner.spread ?? 0) + Math.max(0, inner.blur ?? 4) * 3;
      padLeft = Math.max(padLeft, -dx + radius);
      padRight = Math.max(padRight, dx + radius);
      padTop = Math.max(padTop, -dy + radius);
      padBottom = Math.max(padBottom, dy + radius);
    } else if (ef.type === "layer-blur") {
      const layer = ef as LayerBlurEffect;
      const blur = Math.max(0, layer.blur ?? 4);
      const radius = blur * 3;
      padLeft = Math.max(padLeft, radius);
      padRight = Math.max(padRight, radius);
      padTop = Math.max(padTop, radius);
      padBottom = Math.max(padBottom, radius);
    }
  }

  const floorX = minPadFloor !== undefined ? minPadFloor : w;
  const floorY = minPadFloor !== undefined ? minPadFloor : h;
  const left = Math.ceil(Math.max(padLeft, floorX));
  const right = Math.ceil(Math.max(padRight, floorX));
  const top = Math.ceil(Math.max(padTop, floorY));
  const bottom = Math.ceil(Math.max(padBottom, floorY));

  return { x: -left, y: -top, width: w + left + right, height: h + top + bottom };
}

export const PAINT_ADJUST_PAD_BOX = 0;
export const PAINT_ADJUST_PAD_PX = 1;

export interface RegionFractions {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function paintAdjustRegion(width: number, height: number): RegionFractions {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const padX = w * PAINT_ADJUST_PAD_BOX + PAINT_ADJUST_PAD_PX;
  const padY = h * PAINT_ADJUST_PAD_BOX + PAINT_ADJUST_PAD_PX;
  return {
    x: -padX / w,
    y: -padY / h,
    width: (w + padX * 2) / w,
    height: (h + padY * 2) / h
  };
}
