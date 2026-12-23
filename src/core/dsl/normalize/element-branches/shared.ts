import type { AutoLayout, DesignElement, ElementSizing, ElementType } from "../../types";
import type { NormalizationRepair } from "../shared";
import { asNumber } from "../shared";
import type { AuthoredNormalizeHooks } from "../authored-hooks";
import { normalizeFillStack } from "../paint";
import { normalizeStrokes } from "../stroke";

export interface ElementBranchContext {
  el: Record<string, unknown>;
  base: Record<string, unknown>;
  path: string;
  repairs: NormalizationRepair[];
  type: ElementType;

  box: { x: number; y: number; width: number; height: number };
  sizing: ElementSizing;
  ownLayout: AutoLayout | undefined;
  normalizeChild: (child: unknown, path: string, index: number) => DesignElement | null;
  authoredHooks?: AuthoredNormalizeHooks;
}

export type ElementBranch = (ctx: ElementBranchContext) => void;

export function normalizeCornerControls(
  el: Record<string, unknown>,
  base: Record<string, unknown>,
  skipRadius: boolean
): void {
  if (!skipRadius) {
    const radius = asNumber(el.borderRadius ?? el["border-radius"]);
    if (radius !== undefined) base.borderRadius = Math.max(0, radius);
  }
  const smoothing = asNumber(el.cornerSmoothing);
  if (smoothing !== undefined) base.cornerSmoothing = Math.min(1, Math.max(0, smoothing));
}

export function paintClosedShape(
  el: Record<string, unknown>,
  base: Record<string, unknown>,
  path: string,
  repairs: NormalizationRepair[],
  type: string,
  authoredHooks?: AuthoredNormalizeHooks,
  box?: { width: number; height: number }
): void {
  const fills = normalizeFillStack(el, path, repairs, authoredHooks, box);
  if (fills !== undefined) {
    base.fills = fills;
  } else {
    base.fills = [{ type: "solid", color: "transparent" }];
    repairs.push({
      kind: "paint",
      path: `${path}/fills`,
      severity: "info",
      message: `${type} without fills backfilled to transparent`
    });
  }
  const strokes = normalizeStrokes(el, path, repairs);
  if (strokes) base.strokes = strokes;
}
