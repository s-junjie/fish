import { DesignElement, Stroke } from "../../core/dsl/types";
import { InstanceBox } from "../../core/interactions/instance-inherit";

export function rawBoxSize(el: DesignElement, box: InstanceBox | null): { w: number; h: number } {
  if (box) return { w: box.width, h: box.height };
  if (el.type === "line" || el.type === "arrow") {
    return { w: Math.abs(el.dx ?? 0), h: Math.abs(el.dy ?? 0) };
  }
  return { w: el.width ?? 0, h: el.height ?? 0 };
}

export function boxSize(el: DesignElement, box: InstanceBox | null): { w: number; h: number } {
  const raw = rawBoxSize(el, box);
  return {
    w: Math.max(1, raw.w || 1),
    h: Math.max(1, raw.h || 1)
  };
}

export function elementStrokes(el: DesignElement, box: InstanceBox | null): Stroke[] {
  return box ? box.strokes : ((el as any).strokes || []) as Stroke[];
}
