import {
  ComponentElement,
  ComponentSetElement,
  DesignDocument,
  DesignElement,
  Effect,
  InstanceElement,
  Paint,
  PaintStyle,
  PathElement,
  RectElement,
  ShaderDef
} from "../dsl/types";
import { isAnimatedShaderPaint } from "./canvas2d-shader";
import { isNeutralColorFilter } from "../dsl/color-filter";
import { clipsAxes, clipsContent, resolveOverflow } from "../dsl/overflow";
import { childScrollOffset } from "../geometry/scroll-bounds";
import { elementPivot, elementTransformMatrix } from "../geometry/transforms";
import { identityMatrix, invert, Matrix2D, multiply, translation } from "../geometry/matrix";
import { transformBoundsToAABB } from "../geometry/bounds";
import { getShapeLocalPath } from "../geometry/gradient-utils";
import {
  clampRectToClips,
  computeMaskOpaqueRect,
  containerOnlyNeedsDropShadowGroup,
  descendantsFitInsideOpaqueBox,
  hasOpaqueCoverageFill,
  hasOutsideStroke,
  maxLayerBlurMargin
} from "./scene-bounds-helpers";
import { compileBooleanElement } from "../geometry/boolean-compile";
import { resolveInstanceShapePath } from "../geometry/shape-path";
import { visibleVariants } from "../layout/component-set";
import {
  resolveInstanceBox,
  resolveInstanceNumberMode,
  resolveInstanceTheme,
  resolvedPaintStack,
  type InstanceBox
} from "../interactions/instance-inherit";
import { resolveInstanceContent } from "../interactions/instance-resolve";
import { getActiveNumberMode, getActiveTheme } from "../interactions/mode-ops";
import { styleTables } from "../interactions/style-tables";
import { heldMaster } from "../interactions/detached-masters";
import { onPathGuide } from "../geometry/on-path";
import { tiltParamsOf, tiltProjectedAABB } from "../geometry/projection";
import { findElementById } from "../geometry/tree-ops";
import { buildReferenceRegistry, findMasterComponentFast, type ReferenceRegistry } from "../../ui/canvas/reference-registry";
import { objectHash } from "../persistence/hash";
import type { SceneOnPathGuide } from "./canvas2d-on-path";
import {
  buildLocalSpatial,
  getCachedChildSubtree,
  getCachedRootSubtree,
  hashMixNumber,
  hashMixString,
  hashMixValue,
  setCachedChildSubtree,
  setCachedRootSubtree,
  shiftRenderNodes
} from "./scene-cache";
import { CompositeSpatialIndex, SpatialIndex, type SpatialChunk, type SpatialQuery } from "./spatial-index";

export interface ClipStep {
  worldMatrix: Matrix2D;
  invMatrix: Matrix2D | null;
  pathD: string;
  width: number;
  height: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface MaskBinding {
  maskNodeIndex: number;
  maskPathD: string;
  fillRule: CanvasFillRule;
  worldMatrix: Matrix2D;
  invMatrix: Matrix2D | null;
  width: number;
  height: number;
  invert?: boolean;
  mode?: "alpha" | "luminance";
  isSimpleClip: boolean;
  isZeroAlpha: boolean;
  opaqueRect?: SceneRect | null;
}

export interface SceneRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface RenderNode {
  index: number;
  id: string;
  el: DesignElement;
  type: DesignElement["type"];
  width: number;
  height: number;
  worldMatrix: Matrix2D;
  invMatrix: Matrix2D | null;
  localMatrix: Matrix2D;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  paintMinX: number;
  paintMinY: number;
  paintMaxX: number;
  paintMaxY: number;
  opacity: number;
  localOpacity: number;
  effectiveOpacity: number;
  blendMode: string;
  fills: Paint[];
  strokes: any[];
  effects: Effect[];
  shapePathD: string;
  fillRule: CanvasFillRule;
  clips: ClipStep[];
  masks: MaskBinding[];
  isMask: boolean;
  isDerived: boolean;
  locked: boolean;
  isMissingMaster: boolean;
  needsGroupLayer: boolean;
  hasOpaqueShapeSilhouette?: boolean;
  instanceBox: InstanceBox | null;
  theme: string;
  numberMode: string;
  depth: number;
  parentIndex: number;
  subtreeEndIndex: number;
  contentSig: string;
}

export interface RenderScene {
  revision: number;
  nodes: RenderNode[];
  byId: Map<string, RenderNode>;
  spatial: SpatialQuery;
  assetUriById: Map<string, string>;
  assetRectsByUri: Map<string, SceneRect[]>;
  onPathGuides: Map<string, SceneOnPathGuide>;
  textRects: SceneRect[];
  backdropNodes?: Array<{ index: number; pad: number }>;
  shaders?: readonly ShaderDef[];
  hasAnimatedShaders: boolean;
  hasMediaNodes: boolean;
  totalMinX: number;
  totalMinY: number;
  totalMaxX: number;
  totalMaxY: number;
}

let nextRevision = 1;

export function compileRenderScene(
  doc: DesignDocument,
  elements: DesignElement[],
  options?: {
    theme?: string;
    numberMode?: string;
    booleanPreview?: boolean;
    applyNodeState?: (el: DesignElement) => DesignElement;
  }
): RenderScene {
  const registry = buildReferenceRegistry(doc);
  const tables = styleTables(doc);
  const rootTheme = options?.theme ?? getActiveTheme(doc);
  const rootNumberMode = options?.numberMode ?? getActiveNumberMode(doc);
  const applyNodeState = options?.applyNodeState;

  const assetUriById = new Map<string, string>();
  const assetSigById = new Map<string, string>();
  for (const asset of doc.assets ?? []) {
    if (asset.id && asset.uri) {
      const u = asset.uri;
      assetUriById.set(asset.id, u);
      const sig =
        u.length > 65536
          ? `${u.length}:${hashString(u.slice(0, 1024))}:${hashString(u.slice(u.length >> 1, (u.length >> 1) + 1024))}:${hashString(u.slice(-1024))}`
          : `${u.length}:${objectHash(asset, u)}`;
      assetSigById.set(asset.id, sig);
    }
  }

  const nodes: RenderNode[] = [];
  const byId = new Map<string, RenderNode>();
  const assetRectsByUri = new Map<string, SceneRect[]>();
  const onPathGuides = new Map<string, SceneOnPathGuide>();
  const textRects: SceneRect[] = [];
  collectOnPathGuides(elements, elements, onPathGuides);
  const shadersSig = doc.shaders?.length
    ? doc.shaders.map((s) => `${s.id}:${hashString(s.source)}`).join(",")
    : "";
  const envKey = `${rootTheme}|${rootNumberMode}|${options?.booleanPreview ? 1 : 0}|${shadersSig}`;
  const canUseRootCache = !applyNodeState && onPathGuides.size === 0;
  let activeSubtreeHasInstance = false;
  let activeSubtreeHasStyleRef = false;
  let activeSubtreeMasters: Map<string, ComponentElement | null> | null = null;
  let activeSubtreeAssetIds: Set<string> | null = null;
  let activeSubtreeTextRects: SceneRect[] | null = null;
  let activeSubtreeAssetRects: Array<{ assetId: string; rect: SceneRect }> | null = null;

  const findMaster = (componentId: string): ComponentElement | null =>
    (findMasterComponentFast(doc, componentId, registry) ?? heldMaster(componentId)) as ComponentElement | null;

  const resolveTrackedMaster = (componentId: string): ComponentElement | null => {
    const m = findMaster(componentId);
    if (activeSubtreeMasters && !activeSubtreeMasters.has(componentId)) {
      activeSubtreeMasters.set(componentId, m);
    }
    return m;
  };

  const recordAssetRect = (assetId: string | undefined, rect: SceneRect) => {
    if (!assetId) return;
    activeSubtreeAssetIds?.add(assetId);
    activeSubtreeAssetRects?.push({ assetId, rect });
    const uri = assetUriById.get(assetId);
    if (!uri) return;
    let list = assetRectsByUri.get(uri);
    if (!list) {
      list = [];
      assetRectsByUri.set(uri, list);
    }
    list.push(rect);
  };

  const clipChainKey = (clips: readonly ClipStep[]): string => {
    if (clips.length === 0) return "";
    let out = "";
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i];
      const m = c.worldMatrix;
      out += `${c.width},${c.height},${m.a},${m.b},${m.c},${m.d},${m.e},${m.f},${c.pathD};`;
    }
    return out;
  };

  const visitList = (
    list: DesignElement[],
    parentMatrix: Matrix2D,
    parentOpacity: number,
    parentClips: ClipStep[],
    parentMasks: MaskBinding[],
    parentLocked: boolean,
    inheritedTheme: string,
    inheritedNumberMode: string,
    depth: number,
    parentIndex: number,
    isDerived: boolean,
    parentIsMask = false
  ) => {
    let activeMask: MaskBinding | null = null;
    const canCacheChildDepth =
      canUseRootCache &&
      depth === 1 &&
      !isDerived &&
      !parentIsMask &&
      parentMasks.length === 0;
    const childBaseContextKey = canCacheChildDepth
      ? `${envKey}|${inheritedTheme}|${inheritedNumberMode}|${parentOpacity}|${parentLocked ? 1 : 0}|${parentMatrix.a},${parentMatrix.b},${parentMatrix.c},${parentMatrix.d},${parentMatrix.e},${parentMatrix.f}|${clipChainKey(parentClips)}`
      : "";

    for (let i = 0; i < list.length; i++) {
      const rawEl = list[i];
      if (!rawEl) continue;
      const el = isDerived && applyNodeState ? applyNodeState(rawEl) : rawEl;
      if (el.visible === false && !el.isMask) continue;

      const eligibleChildCache = canCacheChildDepth && !activeMask && !el.isMask;
      if (eligibleChildCache) {
        const cachedChild = getCachedChildSubtree(el, childBaseContextKey, doc.styles, findMaster, assetSigById);
        if (cachedChild) {
          const baseIndex = nodes.length;
          const shifted = shiftRenderNodes(cachedChild.nodes, baseIndex);
          if (shifted.length > 0) {
            shifted[0] = { ...shifted[0], parentIndex };
          }
          for (let k = 0; k < shifted.length; k++) {
            const n = shifted[k];
            nodes.push(n);
            byId.set(n.id, n);
          }
          for (let k = 0; k < cachedChild.textRects.length; k++) {
            const tr = cachedChild.textRects[k];
            textRects.push(tr);
            activeSubtreeTextRects?.push(tr);
          }
          for (let k = 0; k < cachedChild.assetRects.length; k++) {
            const ar = cachedChild.assetRects[k];
            activeSubtreeAssetIds?.add(ar.assetId);
            activeSubtreeAssetRects?.push(ar);
            const uri = assetUriById.get(ar.assetId);
            if (!uri) continue;
            let bucket = assetRectsByUri.get(uri);
            if (!bucket) {
              bucket = [];
              assetRectsByUri.set(uri, bucket);
            }
            bucket.push(ar.rect);
          }
          if (cachedChild.hasInstance) activeSubtreeHasInstance = true;
          if (cachedChild.hasStyleRef) activeSubtreeHasStyleRef = true;
          if (activeSubtreeMasters) {
            for (let k = 0; k < cachedChild.masterDeps.length; k++) {
              const [cid, m] = cachedChild.masterDeps[k];
              if (!activeSubtreeMasters.has(cid)) activeSubtreeMasters.set(cid, m);
            }
          }
          continue;
        }
      }

      const savedHasInst = activeSubtreeHasInstance;
      const savedHasStyle = activeSubtreeHasStyleRef;
      const savedMasters = activeSubtreeMasters;
      const savedAssetIds = activeSubtreeAssetIds;
      const savedTextRects = activeSubtreeTextRects;
      const savedAssetRects = activeSubtreeAssetRects;
      const childStartIdx = nodes.length;
      if (eligibleChildCache) {
        activeSubtreeHasInstance = false;
        activeSubtreeHasStyleRef = false;
        activeSubtreeMasters = new Map<string, ComponentElement | null>();
        activeSubtreeAssetIds = new Set<string>();
        activeSubtreeTextRects = [];
        activeSubtreeAssetRects = [];
      }

      if (el.type === "instance") activeSubtreeHasInstance = true;
      const styleRefEl = el as { fillStyleId?: string; strokeStyleId?: string; textStyleId?: string; effectStyleId?: string; layoutGuideStyleId?: string };
      if (styleRefEl.fillStyleId || styleRefEl.strokeStyleId || styleRefEl.textStyleId || styleRefEl.effectStyleId || styleRefEl.layoutGuideStyleId) {
        activeSubtreeHasStyleRef = true;
      }
      const master = el.type === "instance" ? resolveTrackedMaster((el as InstanceElement).componentId) : null;
      const elTheme =
        el.type === "instance"
          ? resolveInstanceTheme(el as InstanceElement, master, inheritedTheme)
          : el.themeMode || inheritedTheme;
      const elNumberMode =
        el.type === "instance"
          ? resolveInstanceNumberMode(el as InstanceElement, master, inheritedNumberMode)
          : el.numberMode || inheritedNumberMode;

      const resolveOpts = { theme: elTheme, numberMode: elNumberMode, tables };
      const instanceContent =
        el.type === "instance" && master
          ? resolveInstanceContent(el as InstanceElement, master, resolveOpts)
          : null;
      const instanceBox =
        el.type === "instance" && master
          ? resolveInstanceBox(el as InstanceElement, master, instanceContent ?? undefined, resolveOpts)
          : null;
      const isMissingMaster = el.type === "instance" && (!master || !instanceBox);

      const boxW = Number.isFinite(instanceBox ? instanceBox.width : el.width)
        ? (instanceBox ? instanceBox.width : el.width)
        : 0;
      const boxH = Number.isFinite(instanceBox ? instanceBox.height : el.height)
        ? (instanceBox ? instanceBox.height : el.height)
        : 0;
      const safeX = Number.isFinite(el.x) ? el.x : 0;
      const safeY = Number.isFinite(el.y) ? el.y : 0;
      const pivot = elementPivot(el, boxW, boxH);
      const localTransform = elementTransformMatrix(el, pivot.x, pivot.y);
      const localOrigin = multiply(localTransform, translation(safeX, safeY));
      const worldMatrix = multiply(parentMatrix, localOrigin);
      const invMatrix = invert(worldMatrix);

      const rawEffects = (instanceBox ? instanceBox.effects : el.effects) ?? [];
      const effects = rawEffects.filter((ef) => ef && ef.enabled !== false);
      const fills = resolveActiveFills(el, instanceBox, registry, doc);
      const strokes = resolveActiveStrokes(el, instanceBox);

      const shapePathD = resolveShapePath(el, instanceBox, boxW, boxH, Boolean(options?.booleanPreview));
      const fillRule: CanvasFillRule =
        el.type === "boolean" || (el as PathElement).fillRule === "evenodd" ? "evenodd" : "nonzero";

      let localRect = computeLocalGeometryRect(el, boxW, boxH);
      const tilted = tiltParamsOf(el) !== null;
      if (tilted) {
        const proj = tiltProjectedAABB(
          { x: 0, y: 0, width: boxW, height: boxH, rotateX: el.rotateX, rotateY: el.rotateY, perspective: el.perspective },
          localRect
        );
        if (proj) localRect = proj;
      }
      if (el.type === "text" && onPathGuides.has(el.id)) {
        const target = findElementById(elements, el.onPath!.pathId);
        if (target) {
          const fs = el.style?.fontSize || 24;
          localRect = {
            x: (target.x || 0) - safeX - fs,
            y: (target.y || 0) - safeY - fs,
            width: Math.max(1, target.width || 0) + fs * 2,
            height: Math.max(1, target.height || 0) + fs * 2
          };
        }
      }
      const worldAABB = transformBoundsToAABB(localRect, worldMatrix) ?? {
        x: worldMatrix.e,
        y: worldMatrix.f,
        width: Math.max(1, boxW),
        height: Math.max(1, boxH)
      };

      const pad = computePaintOutset(el, strokes, effects);
      const scaleEstimate = Math.max(
        Math.hypot(worldMatrix.a, worldMatrix.b),
        Math.hypot(worldMatrix.c, worldMatrix.d),
        1
      );
      const worldPad = pad * scaleEstimate;

      const opacity = typeof el.opacity === "number" ? el.opacity : 1;
      const blendMode = el.blendMode || "normal";
      const nodeLocked = parentLocked || el.locked === true;

      const isFrameLike = el.type === "frame" || el.type === "component" || el.type === "componentSet";
      const containerChildren =
        el.type === "componentSet"
          ? visibleVariants(el as ComponentSetElement)
          : isFrameLike
            ? el.children ?? []
            : el.type === "instance" && instanceContent
              ? instanceContent.children
              : null;
      const hasChildren = Boolean(containerChildren && containerChildren.length > 0);
      const nodeIsMask = parentIsMask || Boolean(el.isMask);
      const effectiveOpacity = parentOpacity * opacity;
      const nodeMasks = el.isMask
        ? parentMasks
        : activeMask
          ? [...parentMasks, activeMask]
          : parentMasks;
      const hasNewNonClipMask = Boolean(
        !el.isMask && activeMask && !activeMask.isSimpleClip && !activeMask.isZeroAlpha
      );
      const isClippedContainer =
        (isFrameLike && el.type !== "componentSet" && clipsContent(el)) ||
        (el.type === "instance" && clipsAxes(resolveOverflow(el as InstanceElement, instanceBox ?? null)));
      const dropShadowOnlyGroup =
        hasChildren &&
        !tilted &&
        !hasNewNonClipMask &&
        containerOnlyNeedsDropShadowGroup(opacity, blendMode, el.adjust, effects);
      const opaqueSelfFill = dropShadowOnlyGroup && Boolean(shapePathD) && hasOpaqueCoverageFill(fills);
      const canSkipDropShadowGroupUpfront = dropShadowOnlyGroup && opaqueSelfFill && isClippedContainer;
      const hasOpaqueSelfBox = Boolean(shapePathD) && !tilted && hasOpaqueCoverageFill(fills) && !hasOutsideStroke(strokes);
      let hasOpaqueShapeSilhouette = hasOpaqueSelfBox && (!hasChildren || isClippedContainer);
      let needsGroupLayer =
        tilted ||
        (hasChildren &&
          (hasNewNonClipMask ||
            (!canSkipDropShadowGroupUpfront && containerNeedsGroupLayer(opacity, blendMode, el.adjust, effects))));

      const nodeIndex = nodes.length;
      let paintMinX = worldAABB.x - worldPad;
      let paintMinY = worldAABB.y - worldPad;
      let paintMaxX = worldAABB.x + worldAABB.width + worldPad;
      let paintMaxY = worldAABB.y + worldAABB.height + worldPad;
      const groupBlurMargin = needsGroupLayer ? maxLayerBlurMargin(effects, scaleEstimate) : 0;
      if (parentClips.length > 0) {
        const clamped = clampRectToClips(paintMinX, paintMinY, paintMaxX, paintMaxY, parentClips, groupBlurMargin);
        paintMinX = clamped.minX;
        paintMinY = clamped.minY;
        paintMaxX = clamped.maxX;
        paintMaxY = clamped.maxY;
      }

      const node: RenderNode = {
        index: nodeIndex,
        id: el.id,
        el,
        type: el.type,
        width: boxW,
        height: boxH,
        worldMatrix,
        invMatrix,
        localMatrix: localOrigin,
        minX: worldAABB.x,
        minY: worldAABB.y,
        maxX: worldAABB.x + worldAABB.width,
        maxY: worldAABB.y + worldAABB.height,
        paintMinX,
        paintMinY,
        paintMaxX,
        paintMaxY,
        opacity,
        localOpacity: opacity,
        effectiveOpacity,
        blendMode,
        fills,
        strokes,
        effects,
        shapePathD,
        fillRule,
        clips: parentClips,
        masks: nodeMasks,
        isMask: nodeIsMask,
        isDerived: isDerived || Boolean((el as { __instanceId?: string }).__instanceId),
        locked: nodeLocked,
        isMissingMaster,
        needsGroupLayer,
        hasOpaqueShapeSilhouette,
        instanceBox,
        theme: elTheme,
        numberMode: elNumberMode,
        depth,
        parentIndex,
        subtreeEndIndex: nodeIndex,
        contentSig: ""
      };

      nodes.push(node);
      byId.set(el.id, node);

      if (!parentIsMask && el.isMask) {
        activeMask = buildMaskBinding(el, nodeIndex, shapePathD, fillRule, worldMatrix, invMatrix, boxW, boxH, fills, effects, hasChildren);
      }

      const childParentOpacity = needsGroupLayer ? 1 : effectiveOpacity;

      if (isFrameLike && containerChildren && containerChildren.length > 0) {
        const clipped = el.type !== "componentSet" && clipsContent(el);
        const childClips = clipped && shapePathD
          ? [
              ...parentClips,
              {
                worldMatrix,
                invMatrix,
                pathD: shapePathD,
                width: boxW,
                height: boxH,
                minX: worldAABB.x,
                minY: worldAABB.y,
                maxX: worldAABB.x + worldAABB.width,
                maxY: worldAABB.y + worldAABB.height
              }
            ]
          : parentClips;
        const sx = (el as { scrollX?: number }).scrollX || 0;
        const sy = (el as { scrollY?: number }).scrollY || 0;
        const hasScroll = (sx !== 0 || sy !== 0) && clipped;

        if (!hasScroll) {
          visitList(
            containerChildren,
            worldMatrix,
            childParentOpacity,
            childClips,
            nodeMasks,
            nodeLocked,
            elTheme,
            elNumberMode,
            depth + 1,
            nodeIndex,
            node.isDerived,
            nodeIsMask
          );
        } else {
          for (const child of containerChildren) {
            const { offsetX, offsetY } = childScrollOffset(child, el as any, sx, sy);
            const childBase = offsetX !== 0 || offsetY !== 0 ? multiply(worldMatrix, translation(offsetX, offsetY)) : worldMatrix;
            visitList(
              [child],
              childBase,
              childParentOpacity,
              childClips,
              nodeMasks,
              nodeLocked,
              elTheme,
              elNumberMode,
              depth + 1,
              nodeIndex,
              node.isDerived,
              nodeIsMask
            );
          }
        }
      } else if (el.type === "instance" && instanceContent && instanceContent.children.length > 0) {
        const inst = el as InstanceElement;
        const clipped = clipsAxes(resolveOverflow(inst, instanceBox ?? null));
        const childClips = clipped && shapePathD
          ? [
              ...parentClips,
              {
                worldMatrix,
                invMatrix,
                pathD: shapePathD,
                width: boxW,
                height: boxH,
                minX: worldAABB.x,
                minY: worldAABB.y,
                maxX: worldAABB.x + worldAABB.width,
                maxY: worldAABB.y + worldAABB.height
              }
            ]
          : parentClips;
        const sx = (inst.scrollX !== undefined ? inst.scrollX : instanceBox?.scrollX) || 0;
        const sy = (inst.scrollY !== undefined ? inst.scrollY : instanceBox?.scrollY) || 0;
        const hasScroll = (sx !== 0 || sy !== 0) && clipped;

        if (!hasScroll) {
          visitList(
            instanceContent.children,
            worldMatrix,
            childParentOpacity,
            childClips,
            nodeMasks,
            nodeLocked,
            elTheme,
            elNumberMode,
            depth + 1,
            nodeIndex,
            true,
            nodeIsMask
          );
        } else {
          for (const child of instanceContent.children) {
            const { offsetX, offsetY } = childScrollOffset(child, inst as any, sx, sy, master ?? undefined);
            const childBase = offsetX !== 0 || offsetY !== 0 ? multiply(worldMatrix, translation(offsetX, offsetY)) : worldMatrix;
            visitList(
              [child],
              childBase,
              childParentOpacity,
              childClips,
              nodeMasks,
              nodeLocked,
              elTheme,
              elNumberMode,
              depth + 1,
              nodeIndex,
              true,
              nodeIsMask
            );
          }
        }
      }

      node.subtreeEndIndex = nodes.length - 1;

      if (
        hasOpaqueSelfBox &&
        !hasOpaqueShapeSilhouette &&
        node.subtreeEndIndex > nodeIndex &&
        descendantsFitInsideOpaqueBox(node, nodes, el, instanceBox)
      ) {
        hasOpaqueShapeSilhouette = true;
        node.hasOpaqueShapeSilhouette = true;
      }

      if (
        needsGroupLayer &&
        dropShadowOnlyGroup &&
        opaqueSelfFill &&
        !isClippedContainer &&
        node.subtreeEndIndex > nodeIndex &&
        descendantsFitInsideOpaqueBox(node, nodes, el, instanceBox)
      ) {
        needsGroupLayer = false;
        node.needsGroupLayer = false;
      }

      if (needsGroupLayer && node.subtreeEndIndex > nodeIndex) {
        let gMinX = node.paintMinX;
        let gMinY = node.paintMinY;
        let gMaxX = node.paintMaxX;
        let gMaxY = node.paintMaxY;
        for (let k = nodeIndex + 1; k <= node.subtreeEndIndex; k++) {
          const desc = nodes[k];
          if (desc.paintMinX < gMinX) gMinX = desc.paintMinX;
          if (desc.paintMinY < gMinY) gMinY = desc.paintMinY;
          if (desc.paintMaxX > gMaxX) gMaxX = desc.paintMaxX;
          if (desc.paintMaxY > gMaxY) gMaxY = desc.paintMaxY;
        }
        let nextMinX = gMinX - worldPad;
        let nextMinY = gMinY - worldPad;
        let nextMaxX = gMaxX + worldPad;
        let nextMaxY = gMaxY + worldPad;
        if (parentClips.length > 0) {
          const clamped = clampRectToClips(nextMinX, nextMinY, nextMaxX, nextMaxY, parentClips, groupBlurMargin);
          nextMinX = clamped.minX;
          nextMinY = clamped.minY;
          nextMaxX = clamped.maxX;
          nextMaxY = clamped.maxY;
        }
        node.paintMinX = nextMinX;
        node.paintMinY = nextMinY;
        node.paintMaxX = nextMaxX;
        node.paintMaxY = nextMaxY;
      }

      const paintRect: SceneRect = {
        minX: node.paintMinX,
        minY: node.paintMinY,
        maxX: node.paintMaxX,
        maxY: node.paintMaxY
      };
      if (el.type === "text") {
        textRects.push(paintRect);
        activeSubtreeTextRects?.push(paintRect);
      }
      for (const fill of fills) {
        if (fill.type === "image") recordAssetRect(fill.assetId, paintRect);
      }
      const posterAssetId = (el as { posterAssetId?: string }).posterAssetId;
      if (posterAssetId) recordAssetRect(posterAssetId, paintRect);
      if (el.type === "video" && el.assetId) recordAssetRect(el.assetId, paintRect);

      node.contentSig = computeContentSig(node, nodes, assetSigById);

      if (eligibleChildCache) {
        const childHasInst = activeSubtreeHasInstance;
        const childHasStyle = activeSubtreeHasStyleRef;
        const childMasters = activeSubtreeMasters;
        const childAssetIds = activeSubtreeAssetIds;
        const childTextRects = activeSubtreeTextRects ?? [];
        const childAssetRects = activeSubtreeAssetRects ?? [];

        activeSubtreeHasInstance = savedHasInst || childHasInst;
        activeSubtreeHasStyleRef = savedHasStyle || childHasStyle;
        activeSubtreeMasters = savedMasters;
        activeSubtreeAssetIds = savedAssetIds;
        activeSubtreeTextRects = savedTextRects;
        activeSubtreeAssetRects = savedAssetRects;

        if (savedMasters && childMasters) {
          for (const [cid, m] of childMasters) {
            if (!savedMasters.has(cid)) savedMasters.set(cid, m);
          }
        }
        if (savedAssetIds && childAssetIds) {
          for (const aid of childAssetIds) savedAssetIds.add(aid);
        }
        if (savedTextRects) {
          for (let k = 0; k < childTextRects.length; k++) savedTextRects.push(childTextRects[k]);
        }
        if (savedAssetRects) {
          for (let k = 0; k < childAssetRects.length; k++) savedAssetRects.push(childAssetRects[k]);
        }

        const childEndIdx = nodes.length;
        if (childEndIdx - childStartIdx >= 8) {
          const subNodes = shiftRenderNodes(nodes.slice(childStartIdx, childEndIdx), -childStartIdx);
          if (subNodes.length > 0) {
            subNodes[0] = { ...subNodes[0], parentIndex: -1 };
          }
          const assetDeps: Array<[string, string]> = [];
          if (childAssetIds) {
            for (const aid of childAssetIds) assetDeps.push([aid, assetSigById.get(aid) ?? ""]);
          }
          setCachedChildSubtree(el, {
            contextKey: childBaseContextKey,
            hasInstance: childHasInst,
            hasStyleRef: childHasStyle,
            stylesRef: doc.styles,
            masterDeps: childMasters ? Array.from(childMasters.entries()) : [],
            assetDeps,
            nodes: subNodes,
            textRects: childTextRects,
            assetRects: childAssetRects
          });
        }
      }
    }
  };

  const chunks: SpatialChunk[] = [];
  let totalMinX = Infinity;
  let totalMinY = Infinity;
  let totalMaxX = -Infinity;
  let totalMaxY = -Infinity;
  let rootHasPriorMask = false;

  for (let r = 0; r < elements.length; r++) {
    const rootEl = elements[r];
    if (!rootEl) continue;
    if (rootEl.isMask) {
      rootHasPriorMask = true;
    }
    if (rootHasPriorMask) {
      const restStart = nodes.length;
      activeSubtreeAssetIds = null;
      activeSubtreeTextRects = null;
      activeSubtreeAssetRects = null;
      visitList(elements.slice(r), identityMatrix(), 1, [], [], false, rootTheme, rootNumberMode, 0, -1, false);
      if (nodes.length > restStart) {
        const built = buildLocalSpatial(nodes, restStart, nodes.length);
        chunks.push({
          baseIndex: restStart,
          minX: built.minX,
          minY: built.minY,
          maxX: built.maxX,
          maxY: built.maxY,
          index: built.spatial
        });
        if (built.minX < totalMinX) totalMinX = built.minX;
        if (built.minY < totalMinY) totalMinY = built.minY;
        if (built.maxX > totalMaxX) totalMaxX = built.maxX;
        if (built.maxY > totalMaxY) totalMaxY = built.maxY;
      }
      break;
    }

    if (canUseRootCache) {
      const cached = getCachedRootSubtree(rootEl, envKey, doc.styles, findMaster, assetSigById);
      if (cached) {
        const baseIndex = nodes.length;
        const shifted = shiftRenderNodes(cached.nodes, baseIndex);
        for (let k = 0; k < shifted.length; k++) {
          const n = shifted[k];
          nodes.push(n);
          byId.set(n.id, n);
        }
        for (let k = 0; k < cached.textRects.length; k++) {
          textRects.push(cached.textRects[k]);
        }
        for (let k = 0; k < cached.assetRects.length; k++) {
          const ar = cached.assetRects[k];
          const uri = assetUriById.get(ar.assetId);
          if (!uri) continue;
          let list = assetRectsByUri.get(uri);
          if (!list) {
            list = [];
            assetRectsByUri.set(uri, list);
          }
          list.push(ar.rect);
        }
        if (shifted.length > 0) {
          chunks.push({
            baseIndex,
            minX: cached.minX,
            minY: cached.minY,
            maxX: cached.maxX,
            maxY: cached.maxY,
            index: cached.localSpatial
          });
          if (cached.minX < totalMinX) totalMinX = cached.minX;
          if (cached.minY < totalMinY) totalMinY = cached.minY;
          if (cached.maxX > totalMaxX) totalMaxX = cached.maxX;
          if (cached.maxY > totalMaxY) totalMaxY = cached.maxY;
        }
        continue;
      }
    }

    const startIdx = nodes.length;
    activeSubtreeHasInstance = false;
    activeSubtreeHasStyleRef = false;
    activeSubtreeMasters = canUseRootCache ? new Map<string, ComponentElement | null>() : null;
    activeSubtreeAssetIds = canUseRootCache ? new Set<string>() : null;
    activeSubtreeTextRects = canUseRootCache ? [] : null;
    activeSubtreeAssetRects = canUseRootCache ? [] : null;

    visitList([rootEl], identityMatrix(), 1, [], [], false, rootTheme, rootNumberMode, 0, -1, false);

    const endIdx = nodes.length;
    if (endIdx > startIdx) {
      const built = buildLocalSpatial(nodes, startIdx, endIdx);
      chunks.push({
        baseIndex: startIdx,
        minX: built.minX,
        minY: built.minY,
        maxX: built.maxX,
        maxY: built.maxY,
        index: built.spatial
      });
      if (built.minX < totalMinX) totalMinX = built.minX;
      if (built.minY < totalMinY) totalMinY = built.minY;
      if (built.maxX > totalMaxX) totalMaxX = built.maxX;
      if (built.maxY > totalMaxY) totalMaxY = built.maxY;

      if (canUseRootCache) {
        const subNodes = startIdx === 0 ? nodes.slice(0, endIdx) : shiftRenderNodes(nodes.slice(startIdx, endIdx), -startIdx);
        const assetDeps: Array<[string, string]> = [];
        if (activeSubtreeAssetIds) {
          for (const id of activeSubtreeAssetIds) {
            assetDeps.push([id, assetSigById.get(id) ?? ""]);
          }
        }
        const masterDeps: Array<[string, ComponentElement | null]> = activeSubtreeMasters
          ? Array.from(activeSubtreeMasters.entries())
          : [];
        setCachedRootSubtree(rootEl, {
          envKey,
          hasInstance: activeSubtreeHasInstance,
          hasStyleRef: activeSubtreeHasStyleRef,
          stylesRef: doc.styles,
          masterDeps,
          assetDeps,
          nodes: subNodes,
          localSpatial: built.spatial,
          textRects: activeSubtreeTextRects ?? [],
          assetRects: activeSubtreeAssetRects ?? [],
          minX: built.minX,
          minY: built.minY,
          maxX: built.maxX,
          maxY: built.maxY
        });
      }
    }
  }

  const count = nodes.length;
  if (count === 0) {
    totalMinX = 0;
    totalMinY = 0;
    totalMaxX = 0;
    totalMaxY = 0;
  }

  const spatial: SpatialQuery =
    chunks.length === 0
      ? new SpatialIndex(0, new Float64Array(0), new Float64Array(0), new Float64Array(0), new Float64Array(0))
      : chunks.length === 1 && chunks[0].baseIndex === 0
        ? chunks[0].index
        : new CompositeSpatialIndex(chunks, count);

  let hasAnimatedShaders = false;
  for (let i = 0; i < nodes.length && !hasAnimatedShaders; i++) {
    const n = nodes[i];
    for (let j = 0; j < n.fills.length; j++) {
      if (isAnimatedShaderPaint(n.fills[j])) {
        hasAnimatedShaders = true;
        break;
      }
    }
    if (!hasAnimatedShaders) {
      for (let j = 0; j < n.strokes.length; j++) {
        if (isAnimatedShaderPaint(n.strokes[j]?.paint)) {
          hasAnimatedShaders = true;
          break;
        }
      }
    }
  }

  const backdropNodes: Array<{ index: number; pad: number }> = [];
  let hasMediaNodes = false;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.type === "video" || node.type === "code") hasMediaNodes = true;
    if (!node.effects || node.effects.length === 0) continue;
    let blur = 0;
    for (let j = 0; j < node.effects.length; j++) {
      const ef = node.effects[j];
      if (!ef || ef.enabled === false) continue;
      if (ef.type === "backdrop-blur") {
        const b = Number((ef as { blur?: number }).blur) || 0;
        if (b > blur) blur = b;
      } else if (ef.type === "liquid-glass") {
        const b = Math.max(16, Number((ef as { frost?: number }).frost) || 0);
        if (b > blur) blur = b;
      }
    }
    if (blur > 0) backdropNodes.push({ index: i, pad: blur * 1.5 + 4 });
  }

  return {
    revision: nextRevision++,
    nodes,
    byId,
    spatial,
    assetUriById,
    assetRectsByUri,
    onPathGuides,
    textRects,
    backdropNodes,
    shaders: doc.shaders,
    hasAnimatedShaders,
    hasMediaNodes,
    totalMinX,
    totalMinY,
    totalMaxX,
    totalMaxY
  };
}

export function diffSceneDirtyRects(
  prev: RenderScene | null,
  next: RenderScene,
  ignoreIds?: ReadonlySet<string> | null
): SceneRect[] | null {
  if (!prev) return null;
  const dirty: SceneRect[] = [];
  const surviving: Array<{ node: RenderNode; old: RenderNode }> = [];
  const dirtyIds = new Set<string>();

  const pushNodeDirty = (node: RenderNode, old: RenderNode | null) => {
    if (dirtyIds.has(node.id)) return;
    dirtyIds.add(node.id);
    if (old) {
      dirty.push({ minX: old.paintMinX, minY: old.paintMinY, maxX: old.paintMaxX, maxY: old.paintMaxY });
    }
    dirty.push({ minX: node.paintMinX, minY: node.paintMinY, maxX: node.paintMaxX, maxY: node.paintMaxY });
  };

  for (const node of next.nodes) {
    const ignored = Boolean(ignoreIds && ignoreIds.has(node.id));
    const old = prev.byId.get(node.id);
    if (old) surviving.push({ node, old });
    if (old === node) continue;
    if (!old) {
      if (!ignored) {
        dirtyIds.add(node.id);
        dirty.push({ minX: node.paintMinX, minY: node.paintMinY, maxX: node.paintMaxX, maxY: node.paintMaxY });
      }
      continue;
    }
    const groupOrMaskMutated =
      !node.isDerived &&
      !old.isDerived &&
      old.el !== node.el &&
      (node.needsGroupLayer || old.needsGroupLayer || node.isMask || old.isMask);
    if (
      groupOrMaskMutated ||
      old.paintMinX !== node.paintMinX ||
      old.paintMinY !== node.paintMinY ||
      old.paintMaxX !== node.paintMaxX ||
      old.paintMaxY !== node.paintMaxY ||
      old.effectiveOpacity !== node.effectiveOpacity ||
      old.contentSig !== node.contentSig
    ) {
      if (!ignored) {
        pushNodeDirty(node, old);
      }
    }
  }

  let maxOldIndex = -1;
  for (let i = 0; i < surviving.length; i++) {
    const { node, old } = surviving[i];
    if (old.index < maxOldIndex) {
      if (!ignoreIds || !ignoreIds.has(node.id)) {
        pushNodeDirty(node, old);
      }
    } else {
      maxOldIndex = old.index;
    }
  }
  let minOldIndex = Infinity;
  for (let i = surviving.length - 1; i >= 0; i--) {
    const { node, old } = surviving[i];
    if (old.index > minOldIndex) {
      if (!ignoreIds || !ignoreIds.has(node.id)) {
        pushNodeDirty(node, old);
      }
    } else {
      minOldIndex = old.index;
    }
  }

  for (const old of prev.nodes) {
    if (!next.byId.has(old.id)) {
      if (ignoreIds && ignoreIds.has(old.id)) continue;
      dirty.push({ minX: old.paintMinX, minY: old.paintMinY, maxX: old.paintMaxX, maxY: old.paintMaxY });
    }
  }

  if (dirty.length > 0) {
    expandBackdropBlurDirtyRects(dirty, next);
    expandBackdropBlurDirtyRects(dirty, prev);
  }

  return dirty;
}

function expandBackdropBlurDirtyRects(dirty: SceneRect[], scene: RenderScene): void {
  const baseCount = dirty.length;
  if (baseCount === 0) return;
  const list = scene.backdropNodes;
  if (!list || list.length === 0) return;
  let uMinX = Infinity;
  let uMinY = Infinity;
  let uMaxX = -Infinity;
  let uMaxY = -Infinity;
  const merged: SceneRect[] = [];
  for (let k = 0; k < baseCount; k++) {
    const r = dirty[k];
    if (r.minX < uMinX) uMinX = r.minX;
    if (r.minY < uMinY) uMinY = r.minY;
    if (r.maxX > uMaxX) uMaxX = r.maxX;
    if (r.maxY > uMaxY) uMaxY = r.maxY;
    let absorbed = false;
    for (let m = 0; m < merged.length; m++) {
      const g = merged[m];
      if (r.maxX >= g.minX && r.minX <= g.maxX && r.maxY >= g.minY && r.minY <= g.maxY) {
        if (r.minX < g.minX) g.minX = r.minX;
        if (r.minY < g.minY) g.minY = r.minY;
        if (r.maxX > g.maxX) g.maxX = r.maxX;
        if (r.maxY > g.maxY) g.maxY = r.maxY;
        absorbed = true;
        break;
      }
    }
    if (!absorbed) {
      if (merged.length < 32) {
        merged.push({ minX: r.minX, minY: r.minY, maxX: r.maxX, maxY: r.maxY });
      } else {
        const g = merged[0];
        if (r.minX < g.minX) g.minX = r.minX;
        if (r.minY < g.minY) g.minY = r.minY;
        if (r.maxX > g.maxX) g.maxX = r.maxX;
        if (r.maxY > g.maxY) g.maxY = r.maxY;
      }
    }
  }
  const mCount = merged.length;
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const node = scene.nodes[item.index];
    if (!node) continue;
    const pad = item.pad;
    const nMinX = node.paintMinX - pad;
    const nMinY = node.paintMinY - pad;
    const nMaxX = node.paintMaxX + pad;
    const nMaxY = node.paintMaxY + pad;
    if (uMaxX < nMinX || uMinX > nMaxX || uMaxY < nMinY || uMinY > nMaxY) continue;
    for (let k = 0; k < mCount; k++) {
      const r = merged[k];
      if (r.maxX >= nMinX && r.minX <= nMaxX && r.maxY >= nMinY && r.minY <= nMaxY) {
        dirty.push({ minX: nMinX, minY: nMinY, maxX: nMaxX, maxY: nMaxY });
        break;
      }
    }
  }
}

function containerNeedsGroupLayer(
  opacity: number,
  blendMode: string,
  adjust: DesignElement["adjust"],
  effects: readonly Effect[]
): boolean {
  if (opacity < 1) return true;
  if (blendMode && blendMode !== "normal" && blendMode !== "pass-through") return true;
  if (adjust && !isNeutralColorFilter(adjust)) return true;
  for (let i = 0; i < effects.length; i++) {
    const t = effects[i]?.type;
    if (t === "layer-blur" || t === "drop-shadow" || t === "inner-shadow" || t === "tear" || t === "liquid-glass") {
      return true;
    }
  }
  return false;
}

function buildMaskBinding(
  el: DesignElement,
  maskNodeIndex: number,
  shapePathD: string,
  fillRule: CanvasFillRule,
  worldMatrix: Matrix2D,
  invMatrix: Matrix2D | null,
  boxW: number,
  boxH: number,
  fills: readonly Paint[],
  effects: readonly Effect[],
  hasChildren: boolean
): MaskBinding {
  const opacity = typeof el.opacity === "number" ? el.opacity : 1;
  const mode: "alpha" | "luminance" = el.maskMode ?? "alpha";
  const invertFlag = Boolean(el.maskInvert) && mode === "luminance";
  const isZeroAlpha =
    opacity <= 0 ||
    (fills.length > 0 && fills.every((f) => typeof f.opacity === "number" && f.opacity <= 0));
  const hasBlur = effects.some((ef) => ef.type === "layer-blur" && (Number((ef as { blur?: number }).blur) || 0) > 0);
  const maskPathD = el.type === "text" ? ((el as { outline?: { d?: string } }).outline?.d ?? "") : shapePathD;
  const effectiveFillRule: CanvasFillRule =
    el.type === "text" && (el as { outline?: { fillRule?: string } }).outline?.fillRule === "evenodd"
      ? "evenodd"
      : fillRule;
  const allOpaqueSolid =
    fills.length === 0 ||
    fills.every((f) => f.type === "solid" && (f.opacity ?? 1) === 1);
  const luminanceWhiteOk =
    mode !== "luminance" ||
    fills.every((f) => f.type === "solid" && f.color.trim().toUpperCase() === "#FFFFFF");
  const isSimpleClip =
    !isZeroAlpha &&
    !invertFlag &&
    el.type !== "text" &&
    opacity === 1 &&
    !hasBlur &&
    allOpaqueSolid &&
    luminanceWhiteOk &&
    Boolean(maskPathD) &&
    !(hasChildren && fills.length === 0);

  const opaqueRect = isSimpleClip || isZeroAlpha
    ? null
    : computeMaskOpaqueRect(el, worldMatrix, boxW, boxH, fills, opacity, mode, invertFlag, hasBlur, hasChildren);

  return {
    maskNodeIndex,
    maskPathD,
    fillRule: effectiveFillRule,
    worldMatrix,
    invMatrix,
    width: boxW,
    height: boxH,
    invert: invertFlag,
    mode,
    isSimpleClip,
    isZeroAlpha,
    opaqueRect
  };
}

function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function collectOnPathGuides(
  list: readonly DesignElement[],
  roots: DesignElement[],
  out: Map<string, SceneOnPathGuide>
): void {
  for (let i = 0; i < list.length; i++) {
    const el = list[i];
    if (!el) continue;
    if (el.type === "text" && el.onPath?.pathId) {
      const guide = onPathGuide(roots, el);
      if (guide) {
        const target = findElementById(roots, el.onPath.pathId);
        if (target) {
          out.set(el.id, { ...guide, targetX: target.x || 0, targetY: target.y || 0 });
        }
      }
    }
    const children = (el as { children?: DesignElement[] }).children;
    if (children && children.length > 0) {
      collectOnPathGuides(children, roots, out);
    }
  }
}

function hashMatrix(h: number, m: Matrix2D): number {
  h = hashMixNumber(h, m.a);
  h = hashMixNumber(h, m.b);
  h = hashMixNumber(h, m.c);
  h = hashMixNumber(h, m.d);
  h = hashMixNumber(h, m.e);
  return hashMixNumber(h, m.f);
}

function computeContentSig(
  node: RenderNode,
  nodes: readonly RenderNode[],
  assetSigById: ReadonlyMap<string, string>
): string {
  let h1 = 0x811c9dc5;
  h1 = hashMixString(h1, node.theme);
  h1 = hashMixString(h1, node.numberMode);
  h1 = hashMixString(h1, node.blendMode);
  h1 = hashMixNumber(h1, node.localOpacity);
  h1 = hashMixNumber(
    h1,
    (node.isMask ? 1 : 0) | (node.isMissingMaster ? 2 : 0) | (node.needsGroupLayer ? 4 : 0) | (node.fillRule === "evenodd" ? 8 : 0)
  );
  h1 = hashMatrix(h1, node.worldMatrix);
  h1 = hashMixNumber(h1, node.shapePathD.length);
  if (node.shapePathD.length > 0) {
    h1 = hashMixString(h1, objectHash(node.el, node.shapePathD));
  }
  if (node.el.rotateX) h1 = hashMixNumber(h1, node.el.rotateX);
  if (node.el.rotateY) h1 = hashMixNumber(h1, node.el.rotateY);
  if (node.el.perspective) h1 = hashMixNumber(h1, node.el.perspective);
  if (node.type === "text") {
    const t = node.el as { content?: string; style?: unknown; spans?: unknown; runs?: unknown; onPath?: unknown };
    h1 = hashMixString(h1, "T");
    if (t.content) h1 = hashMixString(h1, t.content);
    if (t.style) h1 = hashMixValue(h1, t.style);
    if (t.spans) h1 = hashMixValue(h1, t.spans);
    if (t.runs) h1 = hashMixValue(h1, t.runs);
    if (t.onPath) h1 = hashMixValue(h1, t.onPath);
  } else if (node.type === "line" || node.type === "arrow") {
    const l = node.el as { dx?: number; dy?: number };
    h1 = hashMixNumber(h1, l.dx ?? node.width);
    h1 = hashMixNumber(h1, l.dy ?? node.height);
  } else if (node.type === "path") {
    const p = node.el as PathElement;
    if (p.network) h1 = hashMixValue(h1, p.network);
    if (p.fillEnabled === false) h1 = hashMixNumber(h1, 0);
  } else if (node.type === "video") {
    const vid = (node.el as { assetId?: string }).assetId;
    if (vid) h1 = hashMixString(h1, assetSigById.get(vid) ?? vid);
  }
  let h2 = 0x9e3779b1;
  if (node.fills.length > 0) {
    h2 = hashMixValue(h2, node.fills);
    for (let i = 0; i < node.fills.length; i++) {
      const f = node.fills[i];
      if (f.type === "image") h2 = hashMixString(h2, assetSigById.get(f.assetId) ?? "");
    }
  }
  if (node.strokes.length > 0) h2 = hashMixValue(h2, node.strokes);
  if (node.effects.length > 0) h2 = hashMixValue(h2, node.effects);
  if (node.el.adjust) h2 = hashMixValue(h2, node.el.adjust);
  if (node.clips.length > 0) {
    for (let i = 0; i < node.clips.length; i++) {
      const c = node.clips[i];
      h2 = hashMatrix(h2, c.worldMatrix);
      h2 = hashMixString(h2, c.pathD);
    }
  }
  if (node.masks.length > 0) {
    for (let i = 0; i < node.masks.length; i++) {
      const m = node.masks[i];
      const maskNode = nodes[m.maskNodeIndex];
      if (maskNode) {
        h2 = hashMixString(h2, maskNode.id);
        h2 = hashMixString(h2, maskNode.contentSig);
        for (let k = maskNode.index + 1; k <= maskNode.subtreeEndIndex; k++) {
          const child = nodes[k];
          if (child) h2 = hashMixString(h2, child.contentSig);
        }
      } else {
        h2 = hashMixNumber(h2, m.maskNodeIndex);
      }
      h2 = hashMatrix(h2, m.worldMatrix);
      h2 = hashMixNumber(h2, (m.invert ? 1 : 0) | (m.isSimpleClip ? 2 : 0) | (m.isZeroAlpha ? 4 : 0));
      h2 = hashMixString(h2, m.mode ?? "alpha");
      h2 = hashMixString(h2, m.fillRule);
      h2 = hashMixString(h2, m.maskPathD);
    }
  }
  const poster = (node.el as { posterAssetId?: string }).posterAssetId;
  if (poster) h2 = hashMixString(h2, assetSigById.get(poster) ?? "");
  return `${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}

function resolveActiveFills(
  el: DesignElement,
  instanceBox: InstanceBox | null,
  registry: ReferenceRegistry,
  doc: DesignDocument
): Paint[] {
  if (el.type === "instance") {
    const stack = resolvedPaintStack(el, instanceBox);
    return stack.filter((f) => f && f.enabled !== false);
  }
  if (el.fillEnabled === false) return [];
  let active = (el.fills ?? []).filter((f) => f && f.enabled !== false);
  if (
    el.fillStyleId &&
    (active.length === 0 || (active.length === 1 && active[0].type === "solid" && active[0].color === "#000000"))
  ) {
    const bound = (registry.getStyle(el.fillStyleId) ??
      doc.styles?.find((s) => s.id === el.fillStyleId)) as PaintStyle | undefined;
    if (bound && bound.styleType === "paint" && bound.paints?.length) {
      active = bound.paints.filter((f) => f && f.enabled !== false);
    }
  }
  return active;
}

function resolveActiveStrokes(el: DesignElement, instanceBox: InstanceBox | null): any[] {
  const raw = instanceBox ? instanceBox.strokes : ((el as any).strokes ?? []);
  if (!Array.isArray(raw) || raw.length === 0) return [];
  return raw.filter((s: any) => {
    if (!s || s.enabled === false) return false;
    if (s.width > 0) return true;
    if (s.side === "custom" && s.sides) {
      return Object.values(s.sides).some((v: any) => typeof v === "number" && v > 0);
    }
    return false;
  });
}

function resolveShapePath(
  el: DesignElement,
  instanceBox: InstanceBox | null,
  w: number,
  h: number,
  booleanPreview = false
): string {
  if (el.type === "text" || el.type === "line" || el.type === "arrow") return "";
  if (el.type === "boolean") {
    return compileBooleanElement(el, booleanPreview ? { preview: true } : undefined).d;
  }
  if (el.type === "instance") {
    return resolveInstanceShapePath(el as InstanceElement, instanceBox, w, h);
  }
  if (el.type === "componentSet") {
    return `M 5 0 H ${w - 5} A 5 5 0 0 1 ${w} 5 V ${h - 5} A 5 5 0 0 1 ${w - 5} ${h} H 5 A 5 5 0 0 1 0 ${h - 5} V 5 A 5 5 0 0 1 5 0 Z`;
  }
  return getShapeLocalPath(el);
}

function computeLocalGeometryRect(el: DesignElement, w: number, h: number): { x: number; y: number; width: number; height: number } {
  if (el.type === "line" || el.type === "arrow") {
    const dx = (el as any).dx ?? w;
    const dy = (el as any).dy ?? h;
    const minX = Math.min(0, dx);
    const minY = Math.min(0, dy);
    return {
      x: minX,
      y: minY,
      width: Math.max(1, Math.abs(dx)),
      height: Math.max(1, Math.abs(dy))
    };
  }
  return { x: 0, y: 0, width: Math.max(1, w), height: Math.max(1, h) };
}

function computePaintOutset(el: DesignElement, strokes: any[], effects: Effect[]): number {
  let pad = 2;
  let maxStroke = 0;
  for (const s of strokes) {
    let sw = typeof s.width === "number" ? s.width : 0;
    if (s.side === "custom" && s.sides) {
      for (const v of Object.values(s.sides)) {
        if (typeof v === "number" && v > sw) sw = v;
      }
    }
    if (sw > maxStroke) maxStroke = sw;
    const align = s.align || "center";
    const strokeOut = align === "outside" ? sw : align === "center" ? sw * 0.5 : 0;
    if (strokeOut + 2 > pad) pad = strokeOut + 2;
  }
  if (el.type === "arrow") {
    const arrowOverhang = Math.max(12, maxStroke * 5);
    if (arrowOverhang > pad) pad = arrowOverhang;
  }
  for (const ef of effects) {
    if (ef.type === "drop-shadow") {
      const blur = Number((ef as any).blur) || 0;
      const spread = Number((ef as any).spread) || 0;
      const ox = Math.abs(Number((ef as any).offset?.x) || 0);
      const oy = Math.abs(Number((ef as any).offset?.y) || 0);
      const reach = Math.max(ox, oy) + blur * 2 + Math.max(0, spread) + 4;
      if (reach > pad) pad = reach;
    } else if (ef.type === "layer-blur") {
      const blur = Number((ef as any).blur) || 0;
      if (blur * 2.5 + 4 > pad) pad = blur * 2.5 + 4;
    } else if (ef.type === "tear") {
      const scale = Number((ef as { scale?: number }).scale) || 12;
      const reach = Math.max(16, scale * 2);
      if (reach > pad) pad = reach;
    }
  }
  return pad;
}
