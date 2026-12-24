import type {
  ComponentElement,
  DesignDocument,
  DesignElement,
  FrameElement,
  InstanceElement
} from "../../../../core/dsl/types";
import {
  createId,
  findElementById,
  findMasterComponent,
  findPage,
  flattenElements,
  getActivePage,
  isContainer,
  mapElements,
  resolveInstanceSelection,
  updateActivePageElements
} from "../../../_host";
import { refuseDerived, type OpStepResult } from "./core-ops";
import { str } from "./op-primitives";

const INHERITED_PLACEMENT_KEYS = [
  "position",
  "align-self",
  "flex-grow",
  "grid-column",
  "grid-row",
  "margin"
] as const;

function allDocElementIds(doc: DesignDocument): Set<string> {
  const ids = new Set<string>();
  for (const page of doc.pages ?? []) {
    for (const el of flattenElements(page.children ?? [])) ids.add(el.id);
  }
  return ids;
}

function insideAnyComponent(els: readonly DesignElement[], targetId: string): boolean {
  const walk = (list: readonly DesignElement[], inComp: boolean): boolean => {
    for (const el of list) {
      if (el.id === targetId) return inComp;
      const kids = (el as { children?: DesignElement[] }).children;
      if (Array.isArray(kids) && kids.length > 0) {
        if (walk(kids, inComp || el.type === "component" || el.type === "componentSet")) return true;
      }
    }
    return false;
  };
  return walk(els, false);
}

function cloneSubtreeWithFreshIds(el: DesignElement, usedIds: Set<string>, forcedId?: string): DesignElement {
  let id = forcedId;
  if (!id) {
    id = createId(el.type || "el");
    while (usedIds.has(id)) id = createId(el.type || "el");
  }
  usedIds.add(id);
  const copy: Record<string, unknown> = { ...(structuredClone(el) as unknown as Record<string, unknown>), id };
  if (isContainer(el) && Array.isArray((el as { children?: DesignElement[] }).children)) {
    copy.children = ((el as { children?: DesignElement[] }).children ?? []).map((child) =>
      cloneSubtreeWithFreshIds(child, usedIds)
    );
  }
  return copy as unknown as DesignElement;
}

function buildReplacementInstance(
  source: DesignElement,
  master: ComponentElement,
  instanceId: string
): InstanceElement {
  const srcRec = source as unknown as Record<string, unknown>;
  const width = source.width ?? master.width;
  const height = source.height ?? master.height;
  const srcSizing = source.sizing;
  const fixedW = !srcSizing?.width || srcSizing.width === "fixed";
  const fixedH = !srcSizing?.height || srcSizing.height === "fixed";
  const sizeDiffers =
    (fixedW && Math.abs((width ?? 0) - (master.width ?? 0)) > 0.5) ||
    (fixedH && Math.abs((height ?? 0) - (master.height ?? 0)) > 0.5);

  const inst: Record<string, unknown> = {
    id: instanceId,
    type: "instance",
    name: source.name || master.name,
    componentId: master.id,
    x: source.x,
    y: source.y,
    width,
    height,
    ...(srcSizing ? { sizing: structuredClone(srcSizing) } : master.sizing ? { sizing: structuredClone(master.sizing) } : {}),
    ...(sizeDiffers ? { sizeOverride: true } : {}),
    rotation: source.rotation ?? 0,
    opacity: source.opacity ?? 1,
    visible: source.visible ?? true,
    overrides: []
  };
  for (const key of INHERITED_PLACEMENT_KEYS) {
    if (srcRec[key] !== undefined) inst[key] = structuredClone(srcRec[key]);
  }
  return inst as unknown as InstanceElement;
}

function sideBySideOrigin(els: readonly DesignElement[]): { x: number; y: number } {
  if (els.length === 0) return { x: 40, y: 40 };
  const right = Math.max(...els.map((s) => (s.x ?? 0) + (s.width ?? 0)));
  const top = Math.min(...els.map((s) => s.y ?? 0));
  return { x: right + 40, y: top };
}

export function applyExtractComponentOp(ctx: {
  doc: DesignDocument;
  els: DesignElement[];
  targetId: string | undefined;
  target: DesignElement | null;
  raw: Record<string, unknown>;
  fail: (detail: string, id?: string) => OpStepResult;
}): OpStepResult {
  const { doc, els, targetId, target, raw, fail } = ctx;
  if (!targetId) return fail("extract-component needs `targetId`");
  const derived = !target ? resolveInstanceSelection(doc, targetId) : null;
  if (derived) return refuseDerived(doc, "extract-component", derived);
  if (!target) return fail(`no element with id "${targetId}"`, targetId);
  if (insideAnyComponent(els, targetId)) {
    return fail(`"${targetId}" is already inside a component; extract a layer outside masters`, targetId);
  }
  if (target.type === "component" || target.type === "componentSet" || target.type === "instance") {
    return fail(`"${targetId}" is a ${target.type} and cannot be extracted as a new component`, targetId);
  }

  const masterId = str(raw.componentId);
  if (!masterId) return fail("extract-component needs `componentId` (the new master id)", targetId);
  const usedIds = allDocElementIds(doc);
  if (usedIds.has(masterId)) {
    return fail(`component id "${masterId}" is already used in this document`, masterId);
  }

  const requestedPage = str(raw.page)?.trim();
  const activePage = getActivePage(doc);
  let targetPage = requestedPage ? findPage(doc, requestedPage) : activePage;
  let nextPages = [...(doc.pages ?? [activePage])];
  let createdPage = false;

  if (requestedPage && !targetPage) {
    const newPageId = createId("page");
    const bg = activePage.background ?? activePage.canvas?.background ?? doc.canvas?.background;
    const boundedCanvas =
      activePage.canvas && (activePage.canvas.width !== undefined || activePage.canvas.height !== undefined)
        ? {
            ...(activePage.canvas.width !== undefined ? { width: activePage.canvas.width } : {}),
            ...(activePage.canvas.height !== undefined ? { height: activePage.canvas.height } : {})
          }
        : undefined;
    targetPage = {
      id: newPageId,
      name: requestedPage,
      ...(bg ? { background: structuredClone(bg) } : {}),
      ...(boundedCanvas ? { canvas: boundedCanvas } : {}),
      children: []
    } as (typeof nextPages)[number];
    nextPages.push(targetPage);
    createdPage = true;
  }
  const destPage = targetPage ?? activePage;
  const masterOrigin = sideBySideOrigin(destPage.children ?? []);
  const masterName = str(raw.name)?.trim() || target.name || `Component ${masterId}`;

  let master: ComponentElement;
  if (target.type === "frame") {
    const cloned = cloneSubtreeWithFreshIds(target, usedIds, masterId) as FrameElement;
    master = {
      ...cloned,
      id: masterId,
      type: "component",
      name: masterName,
      x: masterOrigin.x,
      y: masterOrigin.y
    };
  } else {
    const clonedChild = cloneSubtreeWithFreshIds(target, usedIds);
    clonedChild.x = 0;
    clonedChild.y = 0;
    master = {
      id: masterId,
      type: "component",
      name: masterName,
      x: masterOrigin.x,
      y: masterOrigin.y,
      width: target.width,
      height: target.height,
      children: [clonedChild]
    } as ComponentElement;
  }

  const instanceId = str(raw.instanceId)?.trim() || target.id;
  if (instanceId !== target.id && usedIds.has(instanceId)) {
    return fail(`instance id "${instanceId}" is already used in this document`, instanceId);
  }
  const replacement = buildReplacementInstance(target, master, instanceId);

  const replacedActive = mapElements(els, (el) => (el.id === target.id ? replacement : el));
  let nextDoc = updateActivePageElements({ ...doc, pages: nextPages }, replacedActive);

  if (destPage.id === activePage.id) {
    const curActive = getActivePage(nextDoc);
    nextDoc = updateActivePageElements(nextDoc, [...curActive.children, master]);
  } else {
    nextDoc = {
      ...nextDoc,
      pages: (nextDoc.pages ?? []).map((p) =>
        p.id === destPage.id ? { ...p, children: [...(p.children ?? []), master] } : p
      )
    };
  }

  const where = destPage.id === activePage.id ? "" : ` on page "${destPage.name}"${createdPage ? " (created)" : ""}`;
  const slotPreviews: string[] = [];
  const collectSlots = (nodes: readonly DesignElement[] | undefined) => {
    for (const node of nodes ?? []) {
      if (slotPreviews.length >= 8) return;
      if (node.type === "text" || node.type === "instance" || node.type === "rect" || node.type === "path") {
        slotPreviews.push(`#${node.id}${node.name ? ` (${node.name})` : ""}`);
      }
      const kids = (node as { children?: DesignElement[] }).children;
      if (Array.isArray(kids) && kids.length > 0) collectSlots(kids);
    }
  };
  collectSlots(master.children);
  const notes = slotPreviews.length > 0 ? [`master #${master.id} slots: ${slotPreviews.join(", ")}`] : undefined;
  return {
    doc: { ...nextDoc, activePageId: doc.activePageId, updatedAt: new Date().toISOString() },
    outcome: {
      op: "extract-component",
      ok: true,
      id: master.id,
      ids: [master.id, replacement.id],
      detail: `extracted #${target.id} as #${master.id}${where} and replaced in place`,
      ...(notes ? { notes } : {})
    }
  };
}

export function applySwapInstanceOp(ctx: {
  doc: DesignDocument;
  els: DesignElement[];
  targetId: string | undefined;
  target: DesignElement | null;
  raw: Record<string, unknown>;
  commit: (next: DesignElement[]) => DesignDocument;
  fail: (detail: string, id?: string) => OpStepResult;
}): OpStepResult {
  const { doc, els, targetId, target, raw, commit, fail } = ctx;
  if (!targetId) return fail("swap-instance needs `targetId`");
  const derived = !target ? resolveInstanceSelection(doc, targetId) : null;
  if (derived) return refuseDerived(doc, "swap-instance", derived);
  if (!target) return fail(`no element with id "${targetId}"`, targetId);
  if (insideAnyComponent(els, targetId)) {
    return fail(`"${targetId}" is inside a component; edit the master instead`, targetId);
  }

  const componentId = str(raw.componentId);
  if (!componentId) return fail("swap-instance needs `componentId`", targetId);
  const master = findMasterComponent(doc, componentId) as ComponentElement | null;
  if (!master) {
    return fail(`no component with id "${componentId}" (a master is a node with type:"component")`, componentId);
  }

  const desiredId = str(raw.id)?.trim() || targetId;
  if (desiredId !== targetId && allDocElementIds(doc).has(desiredId)) {
    return fail(`id "${desiredId}" is already used in this document`, desiredId);
  }

  const replacement = buildReplacementInstance(target, master, desiredId);
  const nextEls = mapElements(els, (el) => (el.id === targetId ? replacement : el));
  const check = findElementById(nextEls, replacement.id);
  if (!check) return fail(`swap-instance failed to replace "${targetId}"`, targetId);
  return {
    doc: { ...commit(nextEls), updatedAt: new Date().toISOString() },
    outcome: {
      op: "swap-instance",
      ok: true,
      id: replacement.id,
      detail: `swapped #${targetId} with instance #${replacement.id} of #${master.id}`
    }
  };
}
