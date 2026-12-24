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

function resolvePageRef(doc: DesignDocument, ref: string) {
  const pages = Array.isArray(doc.pages) && doc.pages.length > 0 ? doc.pages : [getActivePage(doc)];
  const trimmed = ref.trim();
  return (
    pages.find((p) => p.id === trimmed) ??
    pages.find((p) => p.name === trimmed) ??
    pages.find((p) => p.name.toLowerCase() === trimmed.toLowerCase()) ??
    null
  );
}

function resolveDestParent(
  doc: DesignDocument,
  els: DesignElement[],
  op: string,
  rawParentId: string | undefined,
  fail: (detail: string, id?: string) => OpStepResult,
  destPageId?: string
): { ok: true; parentId: string | undefined; parent: DesignElement | null } | { ok: false; res: OpStepResult } {
  const pageId = destPageId ?? getActivePage(doc).id;
  const resolved = rawParentId ? findElementById(els, rawParentId) : null;
  const isRootAlias =
    !resolved && (rawParentId === "root" || rawParentId === "canvas" || rawParentId === pageId);
  const parentId = isRootAlias ? undefined : rawParentId;
  const parent = parentId ? resolved : null;
  if (parentId && !parent) {
    const derived = !destPageId ? resolveInstanceSelection(doc, parentId) : null;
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
  const rawToPage = str(raw.toPage) ?? str(raw.page);
  if (!hasParentProp && moveIndex === undefined && !hasPosition && !rawToPage) {
    return fail("move needs `parentId`, `index`, `position`, or `toPage`", targetId);
  }
  if (hasPosition && !isObj(raw.position)) {
    return fail("move `position` must be an { x, y } object", targetId);
  }

  const activePage = getActivePage(doc);
  let destPage = activePage;
  if (rawToPage) {
    const foundPage = resolvePageRef(doc, rawToPage);
    if (!foundPage) {
      const pages = Array.isArray(doc.pages) && doc.pages.length > 0 ? doc.pages : [activePage];
      const available = pages.map((p) => `${p.name} (${p.id})`).join(", ");
      return fail(`no page matching "${rawToPage}" (available: ${available})`, targetId);
    }
    destPage = foundPage;
  }

  const oldParent = findParentById(els, targetId);
  const oldParentId = oldParent?.id;
  const oldOrigin = oldParentId ? computeParentOrigin(els, targetId) : { x: 0, y: 0 };

  if (destPage.id !== activePage.id) {
    const destEls = destPage.children ?? [];
    let destParentId: string | undefined;
    let destParent: DesignElement | null = null;
    if (hasParentProp) {
      const rawParentId = raw.parentId === null ? "root" : str(raw.parentId);
      const resolved = resolveDestParent(doc, destEls, "move", rawParentId, fail, destPage.id);
      if (!resolved.ok) return resolved.res;
      destParentId = resolved.parentId;
      destParent = resolved.parent;
    }

    const destExistingIds = new Set(flattenElements(destEls).map((e) => e.id));
    const movedIds = flattenElements([target]).map((e) => e.id);
    const collision = movedIds.find((id) => destExistingIds.has(id));
    if (collision) {
      return fail(
        `cannot move "${targetId}" to page "${destPage.name}": id "${collision}" already exists on destination page`,
        targetId
      );
    }

    const [withoutTarget, removed] = removeElementFromTree(els, targetId);
    if (!removed) return fail(`no element with id "${targetId}"`, targetId);

    let moved = removed;
    if (isObj(raw.position)) {
      const placed = placeElement(destEls, removed, raw.position, destParentId);
      if (!placed) return fail(`move: no container with id "${destParentId}"`, destParentId);
      moved = placed;
    } else if (oldParentId || destParentId) {
      const destOrigin = destParentId ? (absoluteOriginOf(destEls, destParentId) ?? { x: 0, y: 0 }) : { x: 0, y: 0 };
      moved = {
        ...removed,
        x: Math.round((removed.x + oldOrigin.x - destOrigin.x) * 100) / 100,
        y: Math.round((removed.y + oldOrigin.y - destOrigin.y) * 100) / 100
      } as DesignElement;
    }

    const nextDestEls = insertElementIntoContainer(destEls, moved, destParentId, moveIndex);
    const pages = (doc.pages ?? [activePage]).map((p) => {
      if (p.id === activePage.id) return { ...p, children: withoutTarget };
      if (p.id === destPage.id) return { ...p, children: nextDestEls };
      return p;
    });
    const where = destParent ? `page "${destPage.name}" into ${destParent.id}` : `page "${destPage.name}"`;
    return {
      doc: { ...doc, pages },
      outcome: { op: "move", ok: true, detail: `moved ${targetId} to ${where}`, id: targetId }
    };
  }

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

  const activePage = getActivePage(doc);
  const rawToPage = str(raw.toPage) ?? str(raw.page);
  let destPage = activePage;
  if (rawToPage) {
    const foundPage = resolvePageRef(doc, rawToPage);
    if (!foundPage) {
      const pages = Array.isArray(doc.pages) && doc.pages.length > 0 ? doc.pages : [activePage];
      const available = pages.map((p) => `${p.name} (${p.id})`).join(", ");
      return fail(`no page matching "${rawToPage}" (available: ${available})`, targetId);
    }
    destPage = foundPage;
  }

  const oldParent = findParentById(els, targetId);
  const hasParentProp = Object.prototype.hasOwnProperty.call(raw, "parentId");
  const isCrossPage = destPage.id !== activePage.id;
  const targetEls = isCrossPage ? (destPage.children ?? []) : els;

  let destParentId = isCrossPage ? undefined : oldParent?.id;
  let destParent: DesignElement | null = isCrossPage ? null : oldParent;
  if (hasParentProp) {
    const rawParentId = raw.parentId === null ? "root" : str(raw.parentId);
    const resolved = resolveDestParent(doc, targetEls, "duplicate", rawParentId, fail, isCrossPage ? destPage.id : undefined);
    if (!resolved.ok) return resolved.res;
    destParentId = resolved.parentId;
    destParent = resolved.parent;
  }

  const rawIndex = num(raw.index);
  let insertBase = rawIndex !== undefined ? Math.max(0, Math.floor(rawIndex)) : undefined;
  if (!isCrossPage && insertBase === undefined && destParentId === oldParent?.id) {
    const siblings = destParentId
      ? ((findElementById(els, destParentId) as ContainerElement | null)?.children ?? [])
      : els;
    const origIdx = siblings.findIndex((s) => s.id === targetId);
    if (origIdx >= 0) insertBase = origIdx + 1;
  }

  const usedIds = new Set([...flattenElements(els).map((e) => e.id), ...flattenElements(targetEls).map((e) => e.id)]);
  const customIds = Array.isArray(raw.ids) ? raw.ids.filter((v): v is string => typeof v === "string" && Boolean(v)) : [];
  const destIsFlow = destParent ? Boolean(layoutOf(destParent)) : false;

  let nextEls = targetEls;
  const createdIds: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const cloned = cloneWithFreshIds(target, usedIds, customIds[i]);
    let placed: DesignElement | null = cloned;
    if (raw.position !== undefined) {
      placed = placeElement(nextEls, cloned, raw.position, destParentId);
    } else if (!isCrossPage && !destIsFlow && destParentId === oldParent?.id) {
      const step = 24 * (i + 1);
      placed = { ...cloned, x: cloned.x + step, y: cloned.y + step } as DesignElement;
    }
    if (!placed) return fail(`duplicate: no container with id "${destParentId}"`, destParentId);
    const at = insertBase !== undefined ? insertBase + i : undefined;
    nextEls = insertElementIntoContainer(nextEls, placed, destParentId, at);
    createdIds.push(placed.id);
  }

  if (isCrossPage) {
    const pages = (doc.pages ?? [activePage]).map((p) => (p.id === destPage.id ? { ...p, children: nextEls } : p));
    return {
      doc: { ...doc, pages },
      outcome: {
        op: "duplicate",
        ok: true,
        detail: `duplicated ${targetId} ×${createdIds.length} to page "${destPage.name}"`,
        id: createdIds[0],
        ...(createdIds.length > 1 ? { ids: createdIds } : {})
      }
    };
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
