import type { AutoLayout, ElementSizing } from "../types";
import { pxLength, type NormalizationRepair } from "./shared";

export interface EdgeLength {
  px?: number;
  pct?: number;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function parseEdgeLength(raw: unknown): EdgeLength | undefined {
  const px = pxLength(raw);
  if (px !== undefined) return { px };
  if (typeof raw !== "string") return undefined;
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+))%$/.exec(raw.trim());
  if (!m) return undefined;
  const pct = Number(m[1]) / 100;
  return Number.isFinite(pct) ? { pct } : undefined;
}

function parseInsetEdges(
  rawVal: unknown
): [EdgeLength | undefined, EdgeLength | undefined, EdgeLength | undefined, EdgeLength | undefined] {
  if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
    const e: EdgeLength = { px: rawVal };
    return [e, e, e, e];
  }
  if (typeof rawVal !== "string") return [undefined, undefined, undefined, undefined];
  const parts = rawVal.trim().split(/\s+/).map((p) => parseEdgeLength(p));
  if (parts.some((p) => p === undefined)) return [undefined, undefined, undefined, undefined];
  if (parts.length === 1) return [parts[0], parts[0], parts[0], parts[0]];
  if (parts.length === 2) return [parts[0], parts[1], parts[0], parts[1]];
  if (parts.length === 3) return [parts[0], parts[1], parts[2], parts[1]];
  if (parts.length === 4) return [parts[0], parts[1], parts[2], parts[3]];
  return [undefined, undefined, undefined, undefined];
}

function resolveEdgePx(edge: EdgeLength | undefined, ref: number | undefined): number | undefined {
  if (!edge) return undefined;
  if (edge.px !== undefined) return edge.px;
  if (edge.pct !== undefined && ref !== undefined) return round2(edge.pct * ref);
  return undefined;
}

function buildStretchExpr(start: EdgeLength, end: EdgeLength): string {
  const pctTotal = 100 - ((start.pct ?? 0) + (end.pct ?? 0)) * 100;
  const pxTotal = (start.px ?? 0) + (end.px ?? 0);
  const pctStr = `${round2(pctTotal)}%`;
  if (Math.abs(pxTotal) < 1e-6) return pctStr;
  const sign = pxTotal > 0 ? "-" : "+";
  return `calc(${pctStr} ${sign} ${round2(Math.abs(pxTotal))}px)`;
}

export interface EdgeAnchorContext {
  raw: Record<string, unknown>;
  elRecord: Record<string, unknown>;
  base: Record<string, unknown>;
  sizing: ElementSizing;
  width: number;
  height: number;
  authoredWidthRaw: unknown;
  authoredHeightRaw: unknown;
  isAbsolute: boolean;
  parentLayout: AutoLayout | null;
  parentBox?: { width: number; height: number; contentWidth?: number; contentHeight?: number };
  translateXPct?: number;
  translateYPct?: number;
  path: string;
  repairs: NormalizationRepair[];
}

export function applyEdgeAnchors(ctx: EdgeAnchorContext): void {
  const {
    raw,
    elRecord,
    base,
    sizing,
    width,
    height,
    authoredWidthRaw,
    authoredHeightRaw,
    isAbsolute,
    parentLayout,
    parentBox,
    translateXPct,
    translateYPct,
    path,
    repairs
  } = ctx;

  const insetRaw = elRecord.inset;
  const rightRaw = elRecord.right;
  const bottomRaw = elRecord.bottom;
  const hasAnchorProp = insetRaw !== undefined || rightRaw !== undefined || bottomRaw !== undefined;

  if (parentLayout && !isAbsolute) {
    if (hasAnchorProp) {
      const key = insetRaw !== undefined ? "inset" : rightRaw !== undefined ? "right" : "bottom";
      repairs.push({
        kind: "layout",
        path: `${path}/${key}`,
        message: `"${key}" only applies to position: "absolute" (or free-canvas) elements; add position: "absolute" or remove "${key}"`
      });
    }
    return;
  }

  const [inTop, inRight, inBottom, inLeft] = parseInsetEdges(insetRaw);
  const rawLeft = raw.left ?? raw.x;
  const rawTop = raw.top ?? raw.y;
  const leftEdge = rawLeft !== undefined ? parseEdgeLength(rawLeft) : inLeft;
  const topEdge = rawTop !== undefined ? parseEdgeLength(rawTop) : inTop;
  const rightEdge = rightRaw !== undefined ? parseEdgeLength(rightRaw) : inRight;
  const bottomEdge = bottomRaw !== undefined ? parseEdgeLength(bottomRaw) : inBottom;

  const hasPctLeftTop = leftEdge?.pct !== undefined || topEdge?.pct !== undefined;
  const hasTranslatePct = translateXPct !== undefined || translateYPct !== undefined;
  if (!hasAnchorProp && !hasPctLeftTop && !hasTranslatePct) return;

  const nextConstraints: Record<string, unknown> = {
    ...((base.constraints as Record<string, unknown> | undefined) ?? {})
  };

  const leftPx = resolveEdgePx(leftEdge, parentBox?.width);
  const topPx = resolveEdgePx(topEdge, parentBox?.height);
  const rightPx = resolveEdgePx(rightEdge, parentBox?.width);
  const bottomPx = resolveEdgePx(bottomEdge, parentBox?.height);

  if (leftPx !== undefined) base.x = round2(leftPx);
  if (topPx !== undefined) base.y = round2(topPx);

  if (leftEdge && rightEdge) {
    if (authoredWidthRaw === undefined) {
      sizing.width = "fixed";
      sizing.widthExpr = buildStretchExpr(leftEdge, rightEdge);
      if (parentBox && leftPx !== undefined && rightPx !== undefined) {
        base.width = round2(Math.max(0, parentBox.width - leftPx - rightPx));
      }
      base.sizing = sizing;
    }
    nextConstraints.horizontal = "stretch";
  } else if (rightEdge) {
    if (parentBox && rightPx !== undefined) {
      base.x = round2(parentBox.width - rightPx - Number(base.width ?? width));
    }
    nextConstraints.horizontal = "right";
  }

  if (topEdge && bottomEdge) {
    if (authoredHeightRaw === undefined) {
      sizing.height = "fixed";
      sizing.heightExpr = buildStretchExpr(topEdge, bottomEdge);
      if (parentBox && topPx !== undefined && bottomPx !== undefined) {
        base.height = round2(Math.max(0, parentBox.height - topPx - bottomPx));
      }
      base.sizing = sizing;
    }
    nextConstraints.vertical = "stretch";
  } else if (bottomEdge) {
    if (parentBox && bottomPx !== undefined) {
      base.y = round2(parentBox.height - bottomPx - Number(base.height ?? height));
    }
    nextConstraints.vertical = "bottom";
  }

  if (translateXPct !== undefined) {
    const curW = Number(base.width ?? width);
    base.x = round2(Number(base.x ?? 0) + translateXPct * curW);
    if (Math.abs(translateXPct + 0.5) < 1e-4 && leftEdge?.pct === 0.5 && !rightEdge) {
      nextConstraints.horizontal = "center";
    }
  }
  if (translateYPct !== undefined) {
    const curH = Number(base.height ?? height);
    base.y = round2(Number(base.y ?? 0) + translateYPct * curH);
    if (Math.abs(translateYPct + 0.5) < 1e-4 && topEdge?.pct === 0.5 && !bottomEdge) {
      nextConstraints.vertical = "center";
    }
  }

  if (Object.keys(nextConstraints).length > 0) base.constraints = nextConstraints;
}
