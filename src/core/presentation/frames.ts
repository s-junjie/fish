import { DesignDocument, DesignElement, InstanceElement, Interaction, Page } from "../dsl/types";
import { getActivePage } from "../dsl/document-ops";
import { Rect } from "../geometry/bounds";
import { contentBounds, elementRotatedAABB } from "../geometry/element-bounds";
import { readingOrder } from "../geometry/reading-order";
import { findElementById, flattenElements } from "../geometry/tree-ops";
import { isSlideHost, isSlideHostType, type SlideHostElement } from "../dsl/slide";
import { findMasterComponent } from "../interactions/component-inventory";
import { resolveInstanceSelection } from "../interactions/instance-resolve";

function isPlayableHost(el: DesignElement): el is SlideHostElement {
  return (
    isSlideHostType(el.type) &&
    !(el.type === "frame" && el.section === true) &&
    el.visible !== false &&
    (el.width ?? 0) > 0 &&
    (el.height ?? 0) > 0
  );
}

function collectPlayableHosts(
  elements: readonly DesignElement[],
  originX = 0,
  originY = 0,
  out: DesignElement[] = [],
  inheritedSkip = false
): DesignElement[] {
  for (const el of elements) {
    if (el.type === "frame" && el.section === true) {
      if (el.visible === false || !Array.isArray(el.children)) continue;
      collectPlayableHosts(
        el.children,
        originX + el.x,
        originY + el.y,
        out,
        inheritedSkip || el.slide?.skip === true
      );
      continue;
    }
    if (!isPlayableHost(el)) continue;
    const needsOffset = originX !== 0 || originY !== 0;
    const needsSkip = inheritedSkip && el.slide?.skip !== true;
    if (!needsOffset && !needsSkip) {
      out.push(el);
    } else {
      out.push({
        ...el,
        ...(needsOffset ? { x: el.x + originX, y: el.y + originY } : {}),
        ...(needsSkip ? { slide: { ...el.slide, skip: true } } : {})
      } as DesignElement);
    }
  }
  return out;
}

function isDirectOrSectionChild(elements: readonly DesignElement[], id: string): boolean {
  for (const el of elements) {
    if (el.id === id) return true;
    if (el.type === "frame" && el.section === true && Array.isArray(el.children)) {
      if (isDirectOrSectionChild(el.children, id)) return true;
    }
  }
  return false;
}

export function isTopLevelSlideHost(elements: readonly DesignElement[], target: DesignElement): target is SlideHostElement {
  return isSlideHost(target) && isDirectOrSectionChild(elements, target.id);
}

export function isTopLevelSection(elements: readonly DesignElement[], target: DesignElement): boolean {
  return target.type === "frame" && target.section === true && isDirectOrSectionChild(elements, target.id);
}

export function mergeStageAllElements(
  pageElements: readonly DesignElement[],
  stageElements: readonly DesignElement[]
): DesignElement[] {
  const flatStage = flattenElements(stageElements as DesignElement[]);
  if (flatStage.length === 0) return pageElements as DesignElement[];
  const stageMap = new Map(flatStage.map((el) => [el.id, el]));
  const result = pageElements.map((el) => stageMap.get(el.id) ?? el);
  for (const el of flatStage) {
    if (!pageElements.some((e) => e.id === el.id)) {
      result.push(el);
    }
  }
  return result;
}

export function overlayOnlyFrameIds(
  elements: readonly DesignElement[],
  startFrameId?: string,
  doc?: DesignDocument
): Set<string> {
  const overlayTargets = new Set<string>();
  const navTargets = new Set<string>();
  const collect = (interactions?: readonly Interaction[]) => {
    for (const it of interactions ?? []) {
      if (!it.frame) continue;
      if (it.action === "open-overlay" || it.action === "swap-overlay") {
        overlayTargets.add(it.frame);
      } else if (it.action === "navigate") {
        navTargets.add(it.frame);
      }
    }
  };
  for (const el of flattenElements(elements as DesignElement[])) {
    collect(el.interactions);
    if (doc && el.type === "instance") {
      const master = findMasterComponent(doc, (el as InstanceElement).componentId);
      if (master) {
        for (const node of flattenElements([master])) collect(node.interactions);
      }
    }
  }
  const out = new Set<string>();
  for (const id of overlayTargets) {
    if (!navTargets.has(id) && id !== startFrameId) out.add(id);
  }
  return out;
}

export interface PresentationFrame {
  id: string;
  elements: DesignElement[];
  bounds: Rect;
}

export const PAGE_FRAME_ID = "__page__";

export function overlayFrames(elements: readonly DesignElement[]): PresentationFrame[] {
  const candidates = collectPlayableHosts(elements).map((el) => ({
    el,
    bounds: elementRotatedAABB(el)
  }));
  return readingOrder(candidates, (c) => c.bounds).map((c) => ({
    id: c.el.id,
    elements: [c.el],
    bounds: c.bounds
  }));
}

export function overlayFrameById(elements: readonly DesignElement[], id: string): PresentationFrame | null {
  const el = collectPlayableHosts(elements).find((item) => item.id === id);
  if (!el) return null;
  return { id: el.id, elements: [el], bounds: elementRotatedAABB(el) };
}

export function presentationFrames(doc: DesignDocument, page?: Page): PresentationFrame[] {
  const targetPage = page ?? getActivePage(doc);
  const elements = targetPage.children || [];
  const overlayOnly = overlayOnlyFrameIds(elements, targetPage.startFrameId, doc);
  const slides = slideOrder(elements, overlayOnly);
  if (slides.length > 0) {
    return slides.map((el) => ({ id: el.id, elements: [el], bounds: elementRotatedAABB(el) }));
  }

  const stageElements = elements.filter((el) => !overlayOnly.has(el.id));
  const bounds = contentBounds(stageElements);
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return [];
  return [{ id: PAGE_FRAME_ID, elements: stageElements, bounds }];
}

export function presentablePages(doc: DesignDocument): Page[] {
  const pages = doc.pages && doc.pages.length > 0 ? doc.pages : [getActivePage(doc)];
  return pages.filter((page) => presentationFrames(doc, page).length > 0);
}

export function slideOrder(
  elements: readonly DesignElement[],
  excludedIds: ReadonlySet<string> = overlayOnlyFrameIds(elements)
): DesignElement[] {
  const candidates = collectPlayableHosts(elements)
    .filter((el) => !excludedIds.has(el.id))
    .map((el) => ({ el, bounds: elementRotatedAABB(el) }));
  return readingOrder(candidates, (c) => c.bounds).map((c) => c.el);
}

export function nextSlideOf(frames: readonly PresentationFrame[], id: string): DesignElement | null {
  const at = frames.findIndex((f) => f.elements.length === 1 && f.elements[0].id === id);
  if (at < 0) return null;
  const next = deckStepIndex(frames, at, 1);
  return next >= 0 ? frames[next].elements[0] ?? null : null;
}

export function isSkippedSlide(frame: PresentationFrame): boolean {
  const el = frame.elements.length === 1 ? frame.elements[0] : null;
  return Boolean(el && isSlideHost(el) && el.slide?.skip === true);
}

export function deckStepIndex(
  frames: readonly PresentationFrame[],
  from: number,
  direction: 1 | -1
): number {
  for (let at = from + direction; at >= 0 && at < frames.length; at += direction) {
    if (!isSkippedSlide(frames[at])) return at;
  }
  return -1;
}

export function deckEdgeIndex(frames: readonly PresentationFrame[], direction: 1 | -1): number {
  return direction === 1 ? deckStepIndex(frames, -1, 1) : deckStepIndex(frames, frames.length, -1);
}

export function presentationFrameIdOf(
  frames: PresentationFrame[],
  doc: DesignDocument,
  elementId: string | null
): string | null {
  if (!elementId) return null;
  const ownerInstanceId = resolveInstanceSelection(doc, elementId)?.instanceId;
  const hit = frames.find((f) =>
    f.elements.some(
      (root) =>
        findElementById([root], elementId) !== null ||
        (Boolean(ownerInstanceId) && findElementById([root], ownerInstanceId!) !== null)
    )
  );
  return hit?.id ?? null;
}

export function findPresentationSlideIndex(
  frames: PresentationFrame[],
  doc: DesignDocument,
  primarySelectedId: string | null,
  page?: Page
): number {
  const id = presentationFrameIdOf(frames, doc, primarySelectedId);
  const at = id ? frames.findIndex((f) => f.id === id) : -1;
  if (at >= 0) return at;
  const startId = (page ?? getActivePage(doc)).startFrameId;
  if (startId) {
    const startIndex = frames.findIndex((f) => f.id === startId);
    if (startIndex >= 0) return startIndex;
  }
  return 0;
}
