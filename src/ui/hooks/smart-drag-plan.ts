import { DesignElement } from "../../core/dsl/types";
import { SmartSelectionInfo } from "../../core/geometry/smart-selection";
import { applyAutoLayout } from "../../core/compile";
import { placeChildAt } from "../../core/geometry/element-bounds";
import { isContainer, mapElements } from "../../core/geometry/tree-ops";
import { relayoutDocumentTree } from "../../core/layout/auto-layout";

export function placeAt(el: DesignElement, x: number, y: number): DesignElement {
  return placeChildAt(el, x, y, el.width, el.height);
}

export function reorderChildrenList(
  children: readonly DesignElement[],
  sourceId: string,
  targetIndex: number
): DesignElement[] | null {
  const from = children.findIndex((c) => c.id === sourceId);
  if (from === -1 || targetIndex < 0 || targetIndex >= children.length || from === targetIndex) {
    return null;
  }
  const next = [...children];
  const [moved] = next.splice(from, 1);
  next.splice(targetIndex, 0, moved);
  return next;
}

export function applyAutoLayoutReorder(
  elements: DesignElement[],
  frameId: string,
  sourceId: string,
  targetIndex: number
): DesignElement[] | null {
  let changed = false;
  const reordered = mapElements(elements, (el) => {
    if (el.id !== frameId || !isContainer(el)) return el;
    const nextChildren = reorderChildrenList(el.children ?? [], sourceId, targetIndex);
    if (!nextChildren) return el;
    changed = true;
    return { ...el, children: nextChildren } as DesignElement;
  });
  return changed ? relayoutDocumentTree(reordered) : null;
}

export function landingPlan(
  info: SmartSelectionInfo,
  sorted: DesignElement[],
  origins: Map<string, { x: number; y: number }>,
  source: DesignElement,
  targetIndex: number | null,
  targetPos: { x: number; y: number } | undefined
): Map<string, { x: number; y: number }> | null {
  if (!targetPos) return null;

  if (info.parentFrame) {
    if (targetIndex === null) return null;
    const frame = info.parentFrame;
    const children = reorderChildrenList(frame.children ?? [], source.id, targetIndex);
    if (!children) return null;
    const laid = applyAutoLayout({ ...frame, children });
    const plan = new Map<string, { x: number; y: number }>();
    for (const child of laid.children ?? []) plan.set(child.id, { x: child.x, y: child.y });
    return plan;
  }

  if (info.axis === "grid") {
    const here = origins.get(source.id);
    if (!here) return null;
    return new Map([
      [source.id, { x: targetPos.x, y: targetPos.y }],
      [targetPos === here ? source.id : findIdAt(origins, targetPos), { x: here.x, y: here.y }]
    ]);
  }

  if (targetIndex === null) return null;
  const order = [...sorted];
  const from = order.findIndex((el) => el.id === source.id);
  if (from === -1 || from === targetIndex) return null;
  const [moved] = order.splice(from, 1);
  order.splice(targetIndex, 0, moved);
  return reflowRow(order, sorted, origins, info.axis);
}

function findIdAt(origins: Map<string, { x: number; y: number }>, pos: { x: number; y: number }): string {
  for (const [id, p] of origins) if (p.x === pos.x && p.y === pos.y) return id;
  return "";
}

function reflowRow(
  order: DesignElement[],
  sorted: DesignElement[],
  origins: Map<string, { x: number; y: number }>,
  axis: "x" | "y"
): Map<string, { x: number; y: number }> {
  const sizeOf = (el: DesignElement) => (axis === "x" ? el.width : el.height);
  const leadOf = (p: { x: number; y: number }) => (axis === "x" ? p.x : p.y);
  const at = (el: DesignElement) => {
    const p = origins.get(el.id);
    return p ? leadOf(p) : (axis === "x" ? el.x : el.y);
  };

  const gaps: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    gaps.push(at(sorted[i]) - (at(sorted[i - 1]) + sizeOf(sorted[i - 1])));
  }

  const placed = new Map<string, { x: number; y: number }>();
  let cursor = at(sorted[0]);
  for (let i = 0; i < order.length; i++) {
    if (i > 0) cursor += sizeOf(order[i - 1]) + (gaps[i - 1] ?? 0);
    const base = origins.get(order[i].id) ?? { x: order[i].x, y: order[i].y };
    placed.set(
      order[i].id,
      axis === "x" ? { x: Math.round(cursor), y: base.y } : { x: base.x, y: Math.round(cursor) }
    );
  }
  return placed;
}
