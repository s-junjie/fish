import { getActivePage } from "../dsl/document-ops";
import { interactionTriggerOf } from "../dsl/interactions";
import type { DesignDocument, DesignElement, InteractionTrigger } from "../dsl/types";
import { transformBoundsToAABB, type Rect } from "../geometry/bounds";
import { elementAABB } from "../geometry/element-bounds";
import { childrenOf } from "../geometry/tree-query";
import { worldMatrixOf } from "../interactions/component-swap";
import { overlayFrames } from "../presentation/frames";
import { hostFrameForElement } from "./overlay-layout";

export type FlowEdgeAction = "navigate" | "open-overlay" | "swap-overlay" | "scroll-to" | "back";

export interface FlowEdge {
  key: string;
  sourceId: string;
  action: FlowEdgeAction;
  index: number;
  trigger: InteractionTrigger;
  from: Rect;
  to: Rect | null;
}

export interface FlowRoute {
  x1: number;
  y1: number;
  cx1: number;
  cy1: number;
  cx2: number;
  cy2: number;
  x2: number;
  y2: number;
}

function isFlowAction(action: string): action is FlowEdgeAction {
  return (
    action === "navigate" ||
    action === "open-overlay" ||
    action === "swap-overlay" ||
    action === "scroll-to" ||
    action === "back"
  );
}

export function collectFlowEdges(
  doc: DesignDocument,
  elementIds?: ReadonlySet<string> | null
): FlowEdge[] {
  const page = getActivePage(doc);
  const roots = page.children ?? [];

  const frames = new Map<string, Rect>();
  for (const frame of overlayFrames(roots)) frames.set(frame.id, frame.bounds);

  const elements = new Map<string, DesignElement>();
  const sources: DesignElement[] = [];
  const walk = (list: readonly DesignElement[], inheritedHidden: boolean) => {
    for (const el of list) {
      const hidden = inheritedHidden || el.visible === false;
      elements.set(el.id, el);
      if (!hidden && el.interactions?.length) sources.push(el);
      walk(childrenOf(el), hidden);
    }
  };
  walk(roots, false);

  const edges: FlowEdge[] = [];
  const seen = new Set<string>();

  for (const source of sources) {
    if (elementIds && !elementIds.has(source.id)) continue;
    const from = transformBoundsToAABB(elementAABB(source), worldMatrixOf(doc, source));
    if (!from) continue;

    for (const [index, item] of (source.interactions ?? []).entries()) {
      const action = item.action;
      if (!isFlowAction(action)) continue;

      let targetId = "";
      let to: Rect | null = null;

      if (action === "back") {
        targetId = "";
      } else if (action === "scroll-to") {
        const target = item.target ? elements.get(item.target) : undefined;
        if (!target) continue;
        targetId = target.id;
        to = transformBoundsToAABB(elementAABB(target), worldMatrixOf(doc, target));
      } else {
        targetId = item.frame ?? "";
        const box = frames.get(targetId);
        if (!box) continue;
        to = box;
        if (action === "open-overlay" && item.overlay?.position === "custom") {
          const host = hostFrameForElement(doc, source.id);
          if (host) {
            to = {
              x: host.bounds.x + (typeof item.overlay.x === "number" ? item.overlay.x : 0),
              y: host.bounds.y + (typeof item.overlay.y === "number" ? item.overlay.y : 0),
              width: box.width,
              height: box.height
            };
          }
        }
      }

      if (action !== "back" && !to) continue;
      const key = `${source.id}|${action}|${targetId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ key, sourceId: source.id, action, index, trigger: interactionTriggerOf(item), from, to });
    }
  }

  return edges;
}

export function routeFlow(from: Rect, to: Rect): FlowRoute {
  const fromX = from.x + from.width / 2;
  const fromY = from.y + from.height / 2;
  const toX = to.x + to.width / 2;
  const toY = to.y + to.height / 2;
  const dx = toX - fromX;
  const dy = toY - fromY;

  if (Math.abs(dx) >= Math.abs(dy)) {
    const right = dx >= 0;
    const x1 = right ? from.x + from.width : from.x;
    const y1 = fromY;
    const x2 = right ? to.x : to.x + to.width;
    const y2 = toY;
    const bend = Math.max(40, Math.abs(x2 - x1) * 0.45) * (right ? 1 : -1);
    return { x1, y1, cx1: x1 + bend, cy1: y1, cx2: x2 - bend, cy2: y2, x2, y2 };
  }

  const down = dy >= 0;
  const x1 = fromX;
  const y1 = down ? from.y + from.height : from.y;
  const x2 = toX;
  const y2 = down ? to.y : to.y + to.height;
  const bend = Math.max(40, Math.abs(y2 - y1) * 0.45) * (down ? 1 : -1);
  return { x1, y1, cx1: x1, cy1: y1 + bend, cx2: x2, cy2: y2 - bend, x2, y2 };
}

export function flowPathData(route: FlowRoute): string {
  return `M ${route.x1} ${route.y1} C ${route.cx1} ${route.cy1} ${route.cx2} ${route.cy2} ${route.x2} ${route.y2}`;
}

export function flowPointAt(route: FlowRoute, t: number): { x: number; y: number } {
  const p = 1 - t;
  const a = p * p * p;
  const b = 3 * p * p * t;
  const c = 3 * p * t * t;
  const d = t * t * t;
  return {
    x: a * route.x1 + b * route.cx1 + c * route.cx2 + d * route.x2,
    y: a * route.y1 + b * route.cy1 + c * route.cy2 + d * route.y2
  };
}

const round = (value: number) => Math.round(value * 100) / 100;

export interface FlowArrowGeometry {
  path: string;
  points: string;
}

export function flowArrowGeometry(
  route: FlowRoute,
  length: number,
  halfWidth: number
): FlowArrowGeometry {
  const tx = route.x2 - route.cx2;
  const ty = route.y2 - route.cy2;
  const tlen = Math.hypot(tx, ty);
  if (!(tlen > 0) || !(length > 0)) {
    return { path: flowPathData(route), points: `${route.x2},${route.y2}` };
  }
  const ux = tx / tlen;
  const uy = ty / tlen;
  const span = (route.x2 - route.x1) * ux + (route.y2 - route.y1) * uy;
  const arrowLength = Math.min(length, Math.max(0, span) * 0.8);
  const baseX = route.x2 - ux * arrowLength;
  const baseY = route.y2 - uy * arrowLength;
  const remaining = Math.max(0, span - arrowLength);
  const bend = Math.min(Math.max(40, remaining * 0.45), remaining * 0.5);
  const cx1 = route.x1 + ux * bend;
  const cy1 = route.y1 + uy * bend;
  const cx2 = baseX - ux * bend;
  const cy2 = baseY - uy * bend;
  const path = `M ${round(route.x1)} ${round(route.y1)} C ${round(cx1)} ${round(cy1)} ${round(cx2)} ${round(cy2)} ${round(baseX)} ${round(baseY)}`;
  const half = halfWidth * (arrowLength / length);
  const nx = -uy;
  const ny = ux;
  const points = [
    `${round(route.x2)},${round(route.y2)}`,
    `${round(baseX + nx * half)},${round(baseY + ny * half)}`,
    `${round(baseX - nx * half)},${round(baseY - ny * half)}`
  ].join(" ");
  return { path, points };
}
