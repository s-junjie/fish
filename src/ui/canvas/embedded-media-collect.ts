import type {
  CodeElement,
  DesignDocument,
  DesignElement,
  InstanceElement,
  VideoElement
} from "../../core/dsl/types";
import { clipsAxes, clipsContent, resolveOverflow } from "../../core/dsl/overflow";
import {
  resolveInstanceBox,
  resolveInstanceNumberMode,
  resolveInstanceTheme
} from "../../core/interactions/instance-inherit";
import { resolveInstanceContent } from "../../core/interactions/instance-resolve";
import { getActiveNumberMode, getActiveTheme } from "../../core/interactions/mode-ops";
import { styleTables } from "../../core/interactions/style-tables";
import { isElementInViewport, type ViewportBox } from "../../core/geometry/cull";
import { transformBoundsToAABB } from "../../core/geometry/bounds";
import { getShapeLocalPath } from "../../core/geometry/gradient-utils";
import { formatCssCornerRadius, resolveInstanceShapePath } from "../../core/geometry/shape-path";
import { identityMatrix, multiply, translation, type Matrix2D } from "../../core/geometry/matrix";
import { childScrollOffset } from "../../core/geometry/scroll-bounds";
import { elementPivot, elementTransformMatrix } from "../../core/geometry/transforms";
import { getVideoBlobUrlReady } from "../../core/engine/video-poster-cache";
import { isIframeVideoUrl } from "../../core/interactions/video-loader";
import { findCodeModule } from "../../core/interactions/code-loader";
import { buildReferenceRegistry, findMasterComponentFast, type ReferenceRegistry } from "./reference-registry";

export const MIN_LIVE_HTML_ZOOM = 0.08;
export const MIN_LIVE_HTML_SCREEN_PX = 64;

export interface MediaClip {
  id: string;
  ownerIds: readonly string[];
  worldMatrix: Matrix2D;
  pathD: string;
  width: number;
  height: number;
  borderRadiusCss?: string;
}

export interface MediaItem {
  el: VideoElement | CodeElement;
  worldMatrix: Matrix2D;
  effectiveOpacity: number;
  clips: MediaClip[];
  ancestorIds: readonly string[];
}

export interface MediaLayerSplit {
  aboveMediaIds: Set<string>;
  belowAndMediaIds: Set<string>;
}

export function shouldMountLiveCodeElement(
  el: CodeElement,
  doc: DesignDocument,
  options: { presentMode: boolean; isInteractive: boolean; isSelected?: boolean; zoom: number }
): boolean {
  if (!el.codeId || !findCodeModule(doc, el.codeId)) return false;
  if (options.presentMode) return true;
  const fitsLiveLod =
    options.zoom >= MIN_LIVE_HTML_ZOOM &&
    Math.min(el.width, el.height) * options.zoom >= MIN_LIVE_HTML_SCREEN_PX;
  if (!fitsLiveLod) return false;
  return options.isInteractive || options.isSelected === true || el.alwaysLive !== false;
}

export function shouldAutoPlayVideo(
  el: VideoElement,
  options: {
    presentMode: boolean;
    isSelected?: boolean;
    isInteractive?: boolean;
    isGesturing?: boolean;
  }
): boolean {
  if (el.autoplay !== true) return false;
  if (options.presentMode) return true;
  if (options.isGesturing) return false;
  return options.isSelected === true || options.isInteractive === true;
}

export function shouldMountLiveVideo(
  el: VideoElement,
  options: {
    presentMode: boolean;
    isInteractive: boolean;
    isSelected?: boolean;
    isGesturing?: boolean;
    zoom: number;
    isIframe: boolean;
  }
): boolean {
  if (options.presentMode) return true;
  if (options.isIframe) return true;
  if (options.isGesturing) return false;
  if (!options.isInteractive && options.isSelected !== true) return false;
  if (options.isInteractive) return true;
  return (
    options.zoom >= MIN_LIVE_HTML_ZOOM &&
    Math.min(el.width, el.height) * options.zoom >= MIN_LIVE_HTML_SCREEN_PX
  );
}

export function collectMountedMediaIds(
  elements: DesignElement[],
  doc: DesignDocument,
  options: {
    presentMode: boolean;
    zoom: number;
    selectedIds?: ReadonlySet<string>;
    interactiveMediaId?: string | null;
    isGesturing?: boolean;
    viewportBox?: ViewportBox | null;
  }
): Set<string> | null {
  if (!docHasAnyMedia(doc) || !hasMediaOrInstance(elements)) return null;
  const registry = buildReferenceRegistry(doc);
  const items: MediaItem[] = [];
  collectMediaItems(elements, identityMatrix(), 1, [], items, doc, registry);
  if (items.length === 0) return null;

  const mounted = new Set<string>();
  const selectedIds = options.selectedIds;
  const viewportBox = options.viewportBox;
  for (let i = 0; i < items.length; i++) {
    const { el, worldMatrix } = items[i];
    if (viewportBox && !(selectedIds && selectedIds.has(el.id))) {
      const box = transformBoundsToAABB(
        { x: 0, y: 0, width: Math.max(1, el.width), height: Math.max(1, el.height) },
        worldMatrix
      );
      if (box && !isElementInViewport(box, viewportBox)) continue;
    }
    const isInteractive = options.presentMode || options.interactiveMediaId === el.id;
    if (el.type === "code") {
      if (
        shouldMountLiveCodeElement(el, doc, {
          presentMode: options.presentMode,
          isInteractive,
          isSelected: !options.presentMode && Boolean(selectedIds?.has(el.id)),
          zoom: options.zoom
        })
      ) {
        mounted.add(el.id);
      }
    } else {
      const uri = registry.getAsset(el.assetId)?.uri;
      if (!uri) continue;
      const isIframe = isIframeVideoUrl(uri);
      if (
        shouldMountLiveVideo(el, {
          presentMode: options.presentMode,
          isInteractive,
          isSelected: !options.presentMode && Boolean(selectedIds?.has(el.id)),
          isGesturing: options.isGesturing,
          zoom: options.zoom,
          isIframe
        }) &&
        (isIframe || Boolean(getVideoBlobUrlReady(uri)))
      ) {
        mounted.add(el.id);
      }
    }
  }
  return mounted.size > 0 ? mounted : null;
}

export function computeMediaLayerSplit(
  scene: import("../../core/engine/scene-graph").RenderScene | null | undefined,
  mountedMediaIds: ReadonlySet<string> | null | undefined
): MediaLayerSplit | null {
  if (!scene || !mountedMediaIds || mountedMediaIds.size === 0) return null;
  let minMediaIndex = Infinity;
  for (const id of mountedMediaIds) {
    const node = scene.byId.get(id);
    if (node && node.index < minMediaIndex) {
      minMediaIndex = node.index;
    }
  }
  if (!Number.isFinite(minMediaIndex)) return null;

  const aboveMediaIds = new Set<string>();
  for (let i = minMediaIndex + 1; i < scene.nodes.length; i++) {
    const node = scene.nodes[i];
    if (!mountedMediaIds.has(node.id)) {
      aboveMediaIds.add(node.id);
    }
  }
  if (aboveMediaIds.size === 0) return null;

  const belowAndMediaIds = new Set<string>();
  for (let i = 0; i <= minMediaIndex; i++) {
    belowAndMediaIds.add(scene.nodes[i].id);
  }
  for (const id of mountedMediaIds) {
    belowAndMediaIds.add(id);
  }
  return { aboveMediaIds, belowAndMediaIds };
}

export function collectMediaItems(
  list: DesignElement[],
  parentMatrix: Matrix2D,
  parentOpacity: number,
  parentClips: MediaClip[],
  out: MediaItem[],
  doc?: DesignDocument,
  registry?: ReferenceRegistry,
  parentAncestors: readonly string[] = []
): void {
  for (let i = 0; i < list.length; i++) {
    const el = list[i];
    if (!el || el.visible === false) continue;

    const w = Number.isFinite(el.width) ? el.width : 0;
    const h = Number.isFinite(el.height) ? el.height : 0;
    const x = Number.isFinite(el.x) ? el.x : 0;
    const y = Number.isFinite(el.y) ? el.y : 0;
    const pivot = elementPivot(el, w, h);
    const localTransform = elementTransformMatrix(el, pivot.x, pivot.y);
    const localOrigin = multiply(localTransform, translation(x, y));
    const worldMatrix = multiply(parentMatrix, localOrigin);
    const opacity = typeof el.opacity === "number" ? el.opacity : 1;
    const effectiveOpacity = parentOpacity * opacity;
    const ancestorIds = [...parentAncestors, el.id];

    if (el.type === "video" || el.type === "code") {
      if (effectiveOpacity > 0.001) {
        out.push({ el, worldMatrix, effectiveOpacity, clips: parentClips, ancestorIds });
      }
      continue;
    }

    if (el.type === "instance" && doc && registry) {
      const inst = el as InstanceElement;
      const master = findMasterComponentFast(doc, inst.componentId, registry);
      if (master) {
        const opts = {
          theme: resolveInstanceTheme(inst, master, getActiveTheme(doc)),
          numberMode: resolveInstanceNumberMode(inst, master, getActiveNumberMode(doc)),
          tables: styleTables(doc)
        };
        const content = resolveInstanceContent(inst, master, opts);
        const box = resolveInstanceBox(inst, master, content, opts);
        if (content.children.length > 0) {
          const clipped = clipsAxes(resolveOverflow(inst, box));
          const shapeD = clipped ? resolveInstanceShapePath(inst, box, w, h) : "";
          const borderRadiusCss = clipped
            ? formatCssCornerRadius(box.borderRadius, box.borderRadiusY, w, h)
            : undefined;
          const childClips =
            clipped && shapeD
              ? [
                  ...parentClips,
                  {
                    id: `em_clip_${el.id}`,
                    ownerIds: ancestorIds,
                    worldMatrix,
                    pathD: shapeD,
                    width: w,
                    height: h,
                    borderRadiusCss
                  }
                ]
              : parentClips;
          const sx = (inst.scrollX !== undefined ? inst.scrollX : box.scrollX) || 0;
          const sy = (inst.scrollY !== undefined ? inst.scrollY : box.scrollY) || 0;
          if ((sx !== 0 || sy !== 0) && clipped) {
            for (const child of content.children) {
              const { offsetX, offsetY } = childScrollOffset(child, inst as any, sx, sy, master);
              const childBase =
                offsetX !== 0 || offsetY !== 0
                  ? multiply(worldMatrix, translation(offsetX, offsetY))
                  : worldMatrix;
              collectMediaItems([child], childBase, effectiveOpacity, childClips, out, doc, registry, ancestorIds);
            }
          } else {
            collectMediaItems(content.children, worldMatrix, effectiveOpacity, childClips, out, doc, registry, ancestorIds);
          }
        }
      }
      continue;
    }

    if (
      (el.type === "frame" || el.type === "component" || el.type === "componentSet") &&
      el.children &&
      el.children.length > 0
    ) {
      const clipped = el.type !== "componentSet" && clipsContent(el);
      const shapeD = clipped ? getShapeLocalPath(el) : "";
      const borderRadiusCss = clipped
        ? formatCssCornerRadius(el.borderRadius, el.borderRadiusY, w, h)
        : undefined;
      const childClips =
        clipped && shapeD
          ? [
              ...parentClips,
              {
                id: `em_clip_${el.id}`,
                ownerIds: ancestorIds,
                worldMatrix,
                pathD: shapeD,
                width: w,
                height: h,
                borderRadiusCss
              }
            ]
          : parentClips;

      const sx = (el as { scrollX?: number }).scrollX || 0;
      const sy = (el as { scrollY?: number }).scrollY || 0;
      const hasScroll = (sx !== 0 || sy !== 0) && clipped;

      if (!hasScroll) {
        collectMediaItems(el.children, worldMatrix, effectiveOpacity, childClips, out, doc, registry, ancestorIds);
      } else {
        for (const child of el.children) {
          const { offsetX, offsetY } = childScrollOffset(child, el as any, sx, sy);
          const childBase =
            offsetX !== 0 || offsetY !== 0
              ? multiply(worldMatrix, translation(offsetX, offsetY))
              : worldMatrix;
          collectMediaItems([child], childBase, effectiveOpacity, childClips, out, doc, registry, ancestorIds);
        }
      }
    }
  }
}

const pageHasMediaCache = new WeakMap<readonly DesignElement[], boolean>();
const docHasMediaCache = new WeakMap<DesignDocument, boolean>();

function listHasRawMedia(list: readonly DesignElement[] | undefined): boolean {
  if (!list || list.length === 0) return false;
  for (let i = 0; i < list.length; i++) {
    const el = list[i];
    if (!el) continue;
    if (el.type === "video" || el.type === "code") return true;
    if (
      (el.type === "frame" || el.type === "component" || el.type === "componentSet") &&
      el.children &&
      el.children.length > 0 &&
      listHasRawMedia(el.children)
    ) {
      return true;
    }
  }
  return false;
}

function cachedListHasRawMedia(list: readonly DesignElement[] | undefined): boolean {
  if (!list || list.length === 0) return false;
  const hit = pageHasMediaCache.get(list);
  if (hit !== undefined) return hit;
  const res = listHasRawMedia(list);
  pageHasMediaCache.set(list, res);
  return res;
}

export function docHasAnyMedia(doc: DesignDocument): boolean {
  const hit = docHasMediaCache.get(doc);
  if (hit !== undefined) return hit;
  let found = false;
  const pages = doc.pages;
  if (pages) {
    for (let i = 0; i < pages.length; i++) {
      if (cachedListHasRawMedia(pages[i]?.children)) {
        found = true;
        break;
      }
    }
  }
  if (!found && doc.components) {
    const comps = Array.isArray(doc.components) ? doc.components : Object.values(doc.components);
    if (listHasRawMedia(comps as readonly DesignElement[])) {
      found = true;
    }
  }
  docHasMediaCache.set(doc, found);
  return found;
}

export function hasMediaOrInstance(list: readonly DesignElement[]): boolean {
  for (let i = 0; i < list.length; i++) {
    const el = list[i];
    if (!el || el.visible === false) continue;
    if (el.type === "video" || el.type === "instance" || el.type === "code") return true;
    if (
      (el.type === "frame" || el.type === "component" || el.type === "componentSet") &&
      el.children &&
      el.children.length > 0 &&
      hasMediaOrInstance(el.children)
    ) {
      return true;
    }
  }
  return false;
}
