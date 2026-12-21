import type { ContainerElement, DesignDocument, DesignElement } from "../../../../core/dsl/types";
import {
  computeParentOrigin,
  findElementById,
  findParentById,
  flattenElements,
  getActivePage,
  insertElementIntoContainer,
  isContainer,
  layoutOf,
  removeElementFromTree,
  resolveInstanceSelection
} from "../../../_host";
import { isObj, mintId, num, str } from "./op-primitives";
import { refuseDerived, type OpStepResult } from "./core-ops";
import { absoluteOriginOf, placeElement } from "./placement";

function resolveDestParent(
  doc: DesignDocument,
  els: DesignElement[],
  op: string,
  rawParentId: string | undefined,
  fail: (detail: string, id?: string) => OpStepResult
): { ok: true; parentId: string | undefined; parent: DesignElement | null } | { ok: false; res: OpStepResult } {
  const activePageId = getActivePage(doc).id;
  const resolved = rawParentId ? findElementById(els, rawParentId) : null;
  const isRootAlias =
    !resolved && (rawParentId === "root" || rawParentId === "canvas" || rawParentId === activePageId);
  const parentId = isRootAlias ? undefined : rawParentId;
  const parent = parentId ? resolved : null;
  if (parentId && !parent) {
    const derived = resolveInstanceSelection(doc, parentId);
    return {
      ok: false,
      res: derived ? refuseDerived(doc, op, derived) : fail(`no element with id "${parentId}"`, parentId)
    };
  }
  if (parent && !isContainer(parent)) {
    return {
      ok: false,
      res: fail(`"${parentId}" is a ${parent.type}; only a frame / component can take children`, parentId)
    };
  }
  return { ok: true, parentId, parent };
}

function cloneWithFreshIds(el: DesignElement, usedIds: Set<string>, customId?: string): DesignElement {
  let id = customId && !usedIds.has(customId) ? customId : mintId(el.type || "el");
  while (usedIds.has(id)) id = mintId(el.type || "el");
  usedIds.add(id);
  const clone: Record<string, unknown> = { ...(el as unknown as Record<string, unknown>), id };
  if (isContainer(el) && Array.isArray(el.children)) {
    clone.children = el.children.map((child) => cloneWithFreshIds(child, usedIds));
  }
  return clone as unknown as DesignElement;
}

export function applyMoveOp(ctx: {
  doc: DesignDocument;
  els: DesignElement[];
  targetId: string | undefined;
  target: DesignElement | null;
  derived: ReturnType<typeof resolveInstanceSelection>;
  raw: Record<string, unknown>;
  commit: (next: DesignElement[]) => DesignDocument;
  fail: (detail: string, id?: string) => OpStepResult;
}): OpStepResult {
  const { doc, els, targetId, target, derived, raw, commit, fail } = ctx;
  if (!targetId) return fail("move needs `targetId`");
  if (derived) return refuseDerived(doc, "move", derived);
  if (!target) return fail(`no element with id "${targetId}"`, targetId);

  const hasParentProp = Object.prototype.hasOwnProperty.call(raw, "parentId");
  const rawIndex = num(raw.index);
  const moveIndex = rawIndex !== undefined ? Math.max(0, Math.floor(rawIndex)) : undefined;
  const hasPosition = raw.position !== undefined;
  if (!hasParentProp && moveIndex === undefined && !hasPosition) {
    return fail("move needs `parentId`, `index`, or `position`", targetId);
  }
  if (hasPosition && !isObj(raw.position)) {
    return fail("move `position` must be an { x, y } object", targetId);
  }

  const oldParent = findParentById(els, targetId);
  const oldParentId = oldParent?.id;

  let destParentId = oldParentId;
  let destParent: DesignElement | null = oldParent;
  if (hasParentProp) {
    const rawParentId = raw.parentId === null ? "root" : str(raw.parentId);
    const resolved = resolveDestParent(doc, els, "move", rawParentId, fail);
    if (!resolved.ok) return resolved.res;
    destParentId = resolved.parentId;
    destParent = resolved.parent;
  }

  if (destParentId) {
    if (destParentId === targetId) return fail("cannot move an element into itself", targetId);
    if (isContainer(target) && target.children && findElementById(target.children, destParentId)) {
      return fail("cannot move an element into its own descendant", targetId);
    }
  }

  const oldOrigin = oldParentId ? computeParentOrigin(els, targetId) : { x: 0, y: 0 };
  const [withoutTarget, removed] = removeElementFromTree(els, targetId);
  if (!removed) return fail(`no element with id "${targetId}"`, targetId);

  let moved = removed;
  if (isObj(raw.position)) {
    const placed = placeElement(withoutTarget, removed, raw.position, destParentId);
    if (!placed) return fail(`move: no container with id "${destParentId}"`, destParentId);
    moved = placed;
  } else if (destParentId !== oldParentId) {
    const destOrigin = destParentId ? (absoluteOriginOf(withoutTarget, destParentId) ?? { x: 0, y: 0 }) : { x: 0, y: 0 };
    moved = {
      ...removed,
      x: Math.round((removed.x + oldOrigin.x - destOrigin.x) * 100) / 100,
      y: Math.round((removed.y + oldOrigin.y - destOrigin.y) * 100) / 100
    } as DesignElement;
  }

  const nextEls = insertElementIntoContainer(withoutTarget, moved, destParentId, moveIndex);
  const where = destParent ? `into ${destParent.id}` : "to canvas level";
  return {
    doc: commit(nextEls),
    outcome: { op: "move", ok: true, detail: `moved ${targetId} ${where}`, id: targetId }
  };
}

export function applyDuplicateOp(ctx: {
  doc: DesignDocument;
  els: DesignElement[];
  targetId: string | undefined;
  target: DesignElement | null;
  derived: ReturnType<typeof resolveInstanceSelection>;
  raw: Record<string, unknown>;
  commit: (next: DesignElement[]) => DesignDocument;
  fail: (detail: string, id?: string) => OpStepResult;
}): OpStepResult {
  const { doc, els, targetId, target, derived, raw, commit, fail } = ctx;
  if (!targetId) return fail("duplicate needs `targetId`");
  if (derived) return refuseDerived(doc, "duplicate", derived);
  if (!target) return fail(`no element with id "${targetId}"`, targetId);

  const rawCount = raw.count === undefined ? 1 : num(raw.count);
  if (rawCount === undefined || !Number.isInteger(rawCount) || rawCount < 1 || rawCount > 50) {
    return fail("duplicate `count` must be an integer between 1 and 50", targetId);
  }
  const count = rawCount;

  const oldParent = findParentById(els, targetId);
  const hasParentProp = Object.prototype.hasOwnProperty.call(raw, "parentId");
  let destParentId = oldParent?.id;
  let destParent: DesignElement | null = oldParent;
  if (hasParentProp) {
    const rawParentId = raw.parentId === null ? "root" : str(raw.parentId);
    const resolved = resolveDestParent(doc, els, "duplicate", rawParentId, fail);
    if (!resolved.ok) return resolved.res;
    destParentId = resolved.parentId;
    destParent = resolved.parent;
  }

  const rawIndex = num(raw.index);
  let insertBase = rawIndex !== undefined ? Math.max(0, Math.floor(rawIndex)) : undefined;
  if (insertBase === undefined && destParentId === oldParent?.id) {
    const siblings = destParentId
      ? ((findElementById(els, destParentId) as ContainerElement | null)?.children ?? [])
      : els;
    const origIdx = siblings.findIndex((s) => s.id === targetId);
    if (origIdx >= 0) insertBase = origIdx + 1;
  }

  const usedIds = new Set(flattenElements(els).map((e) => e.id));
  const customIds = Array.isArray(raw.ids) ? raw.ids.filter((v): v is string => typeof v === "string" && Boolean(v)) : [];
  const destIsFlow = destParent ? Boolean(layoutOf(destParent)) : false;

  let nextEls = els;
  const createdIds: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const cloned = cloneWithFreshIds(target, usedIds, customIds[i]);
    let placed: DesignElement | null = cloned;
    if (raw.position !== undefined) {
      placed = placeElement(nextEls, cloned, raw.position, destParentId);
    } else if (!destIsFlow && destParentId === oldParent?.id) {
      const step = 24 * (i + 1);
      placed = { ...cloned, x: cloned.x + step, y: cloned.y + step } as DesignElement;
    }
    if (!placed) return fail(`duplicate: no container with id "${destParentId}"`, destParentId);
    const at = insertBase !== undefined ? insertBase + i : undefined;
    nextEls = insertElementIntoContainer(nextEls, placed, destParentId, at);
    createdIds.push(placed.id);
  }

  return {
    doc: commit(nextEls),
    outcome: {
      op: "duplicate",
      ok: true,
      detail: `duplicated ${targetId} ×${createdIds.length}`,
      id: createdIds[0],
      ...(createdIds.length > 1 ? { ids: createdIds } : {})
    }
  };
}
