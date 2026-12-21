import {
  ComponentElement,
  ContainerElement,
  DesignDocument,
  DesignElement,
  Effect,
  InstanceElement,
  Paint,
  PaintStyle,
  PathElement,
  RectElement
} from "../dsl/types";
import { clipsAxes, clipsContent, resolveOverflow } from "../dsl/overflow";
import { isContainer } from "../geometry/tree-ops";
import { childScrollOffset } from "../geometry/scroll-bounds";
import { elementPivot, elementTransformMatrix } from "../geometry/transforms";
import { identityMatrix, invert, Matrix2D, multiply, translation } from "../geometry/matrix";
import { transformBoundsToAABB } from "../geometry/bounds";
import { getShapeLocalPath } from "../geometry/gradient-utils";
import { compileBooleanElement } from "../geometry/boolean-compile";
import { rectToPathData } from "../compile";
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
import { buildReferenceRegistry, findMasterComponentFast, type ReferenceRegistry } from "../../ui/canvas/reference-registry";
import { SpatialIndex } from "./spatial-index";

export interface ClipStep {
  worldMatrix: Matrix2D;
  invMatrix: Matrix2D | null;
  pathD: string;
  width: number;
  height: number;
}

export interface MaskBinding {
  maskNodeIndex: number;
  maskPathD: string;
  worldMatrix: Matrix2D;
  invMatrix: Matrix2D | null;
  width: number;
  height: number;
  invert?: boolean;
  mode?: "alpha" | "luminance";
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
  effectiveOpacity: number;
  blendMode: string;
  fills: Paint[];
  strokes: any[];
  effects: Effect[];
  shapePathD: string;
  fillRule: CanvasFillRule;
  clips: ClipStep[];
  mask: MaskBinding | null;
  isMask: boolean;
  isDerived: boolean;
  instanceBox: InstanceBox | null;
  theme: string;
  numberMode: string;
  depth: number;
  parentIndex: number;
  subtreeEndIndex: number;
}

export interface RenderScene {
  revision: number;
  nodes: RenderNode[];
  byId: Map<string, RenderNode>;
  spatial: SpatialIndex;
  assetUriById: Map<string, string>;
  totalMinX: number;
  totalMinY: number;
  totalMaxX: number;
  totalMaxY: number;
}

let nextRevision = 1;

export function compileRenderScene(
  doc: DesignDocument,
  elements: DesignElement[],
  options?: { theme?: string; numberMode?: string; booleanPreview?: boolean }
): RenderScene {
  const registry = buildReferenceRegistry(doc);
  const tables = styleTables(doc);
  const rootTheme = options?.theme ?? getActiveTheme(doc);
  const rootNumberMode = options?.numberMode ?? getActiveNumberMode(doc);

  const assetUriById = new Map<string, string>();
  for (const asset of doc.assets ?? []) {
    if (asset.id && asset.uri) assetUriById.set(asset.id, asset.uri);
  }

  const nodes: RenderNode[] = [];
  const byId = new Map<string, RenderNode>();

  const findMaster = (componentId: string): ComponentElement | null =>
    (findMasterComponentFast(doc, componentId, registry) ?? heldMaster(componentId)) as ComponentElement | null;

  const visitList = (
    list: DesignElement[],
    parentMatrix: Matrix2D,
    parentOpacity: number,
    parentClips: ClipStep[],
    inheritedTheme: string,
    inheritedNumberMode: string,
    depth: number,
    parentIndex: number,
    isDerived: boolean
  ) => {
    let activeMask: MaskBinding | null = null;

    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      if (!el) continue;
      if (el.visible === false && !el.isMask) continue;

      const master = el.type === "instance" ? findMaster((el as InstanceElement).componentId) : null;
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

      const localRect = computeLocalGeometryRect(el, boxW, boxH);
      const worldAABB = transformBoundsToAABB(localRect, worldMatrix) ?? {
        x: worldMatrix.e,
        y: worldMatrix.f,
        width: Math.max(1, boxW),
        height: Math.max(1, boxH)
      };

      const pad = computePaintOutset(strokes, effects);
      const scaleEstimate = Math.max(
        Math.hypot(worldMatrix.a, worldMatrix.b),
        Math.hypot(worldMatrix.c, worldMatrix.d),
        1
      );
      const worldPad = pad * scaleEstimate;

      const opacity = typeof el.opacity === "number" ? el.opacity : 1;
      const effectiveOpacity = parentOpacity * opacity;
      const blendMode = el.blendMode || "normal";

      const nodeIndex = nodes.length;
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
        paintMinX: worldAABB.x - worldPad,
        paintMinY: worldAABB.y - worldPad,
        paintMaxX: worldAABB.x + worldAABB.width + worldPad,
        paintMaxY: worldAABB.y + worldAABB.height + worldPad,
        opacity,
        effectiveOpacity,
        blendMode,
        fills,
        strokes,
        effects,
        shapePathD,
        fillRule,
        clips: parentClips,
        mask: el.isMask ? null : activeMask,
        isMask: Boolean(el.isMask),
        isDerived: isDerived || Boolean((el as { __instanceId?: string }).__instanceId),
        instanceBox,
        theme: elTheme,
        numberMode: elNumberMode,
        depth,
        parentIndex,
        subtreeEndIndex: nodeIndex
      };

      nodes.push(node);
      byId.set(el.id, node);

      if (el.isMask) {
        activeMask = {
          maskNodeIndex: nodeIndex,
          maskPathD: shapePathD,
          worldMatrix,
          invMatrix,
          width: boxW,
          height: boxH,
          invert: Boolean(el.maskInvert),
          mode: el.maskMode ?? "alpha"
        };
      }

      if ((el.type === "frame" || el.type === "component" || el.type === "componentSet") && el.children?.length) {
        const clipped = el.type !== "componentSet" && clipsContent(el);
        const childClips = clipped && shapePathD
          ? [...parentClips, { worldMatrix, invMatrix, pathD: shapePathD, width: boxW, height: boxH }]
          : parentClips;
        const sx = (el as { scrollX?: number }).scrollX || 0;
        const sy = (el as { scrollY?: number }).scrollY || 0;
        const hasScroll = (sx !== 0 || sy !== 0) && clipped;

        if (!hasScroll) {
          visitList(
            el.children,
            worldMatrix,
            effectiveOpacity,
            childClips,
            elTheme,
            elNumberMode,
            depth + 1,
            nodeIndex,
            node.isDerived
          );
        } else {
          for (const child of el.children) {
            const { offsetX, offsetY } = childScrollOffset(child, el as any, sx, sy);
            const childBase = offsetX !== 0 || offsetY !== 0 ? multiply(worldMatrix, translation(offsetX, offsetY)) : worldMatrix;
            visitList(
              [child],
              childBase,
              effectiveOpacity,
              childClips,
              elTheme,
              elNumberMode,
              depth + 1,
              nodeIndex,
              node.isDerived
            );
          }
        }
      } else if (el.type === "instance" && instanceContent && instanceContent.children.length > 0) {
        const clipped = clipsAxes(resolveOverflow(el, instanceBox ?? null));
        const childClips = clipped && shapePathD
          ? [...parentClips, { worldMatrix, invMatrix, pathD: shapePathD, width: boxW, height: boxH }]
          : parentClips;
        visitList(
          instanceContent.children,
          worldMatrix,
          effectiveOpacity,
          childClips,
          elTheme,
          elNumberMode,
          depth + 1,
          nodeIndex,
          true
        );
      }

      node.subtreeEndIndex = nodes.length - 1;
    }
  };

  visitList(elements, identityMatrix(), 1, [], rootTheme, rootNumberMode, 0, -1, false);

  const count = nodes.length;
  const minXs = new Float64Array(count);
  const minYs = new Float64Array(count);
  const maxXs = new Float64Array(count);
  const maxYs = new Float64Array(count);
  let totalMinX = Infinity;
  let totalMinY = Infinity;
  let totalMaxX = -Infinity;
  let totalMaxY = -Infinity;

  for (let i = 0; i < count; i++) {
    const n = nodes[i];
    const x0 = Number.isFinite(n.paintMinX) ? n.paintMinX : 0;
    const y0 = Number.isFinite(n.paintMinY) ? n.paintMinY : 0;
    const x1 = Number.isFinite(n.paintMaxX) ? n.paintMaxX : x0;
    const y1 = Number.isFinite(n.paintMaxY) ? n.paintMaxY : y0;
    minXs[i] = x0;
    minYs[i] = y0;
    maxXs[i] = x1;
    maxYs[i] = y1;
    if (x0 < totalMinX) totalMinX = x0;
    if (y0 < totalMinY) totalMinY = y0;
    if (x1 > totalMaxX) totalMaxX = x1;
    if (y1 > totalMaxY) totalMaxY = y1;
  }

  if (count === 0) {
    totalMinX = 0;
    totalMinY = 0;
    totalMaxX = 0;
    totalMaxY = 0;
  }

  return {
    revision: nextRevision++,
    nodes,
    byId,
    spatial: new SpatialIndex(count, minXs, minYs, maxXs, maxYs),
    assetUriById,
    totalMinX,
    totalMinY,
    totalMaxX,
    totalMaxY
  };
}

export function diffSceneDirtyRects(
  prev: RenderScene | null,
  next: RenderScene
): Array<{ minX: number; minY: number; maxX: number; maxY: number }> | null {
  if (!prev) return null;
  const dirty: Array<{ minX: number; minY: number; maxX: number; maxY: number }> = [];

  for (const node of next.nodes) {
    const old = prev.byId.get(node.id);
    if (!old) {
      dirty.push({ minX: node.paintMinX, minY: node.paintMinY, maxX: node.paintMaxX, maxY: node.paintMaxY });
      continue;
    }
    if (
      old.el !== node.el ||
      old.index !== node.index ||
      old.paintMinX !== node.paintMinX ||
      old.paintMinY !== node.paintMinY ||
      old.paintMaxX !== node.paintMaxX ||
      old.paintMaxY !== node.paintMaxY ||
      old.effectiveOpacity !== node.effectiveOpacity
    ) {
      dirty.push({ minX: old.paintMinX, minY: old.paintMinY, maxX: old.paintMaxX, maxY: old.paintMaxY });
      dirty.push({ minX: node.paintMinX, minY: node.paintMinY, maxX: node.paintMaxX, maxY: node.paintMaxY });
    }
  }

  for (const old of prev.nodes) {
    if (!next.byId.has(old.id)) {
      dirty.push({ minX: old.paintMinX, minY: old.paintMinY, maxX: old.paintMaxX, maxY: old.paintMaxY });
    }
  }

  return dirty;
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
    return rectToPathData({
      width: w,
      height: h,
      borderRadius: instanceBox ? instanceBox.borderRadius : (el as any).borderRadius,
      cornerSmoothing: instanceBox?.cornerSmoothing ?? (el as any).cornerSmoothing,
      borderRadiusY: instanceBox?.borderRadiusY
    } as RectElement);
  }
  if (el.type === "componentSet") {
    return rectToPathData({ width: w, height: h, borderRadius: 5 } as RectElement);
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

function computePaintOutset(strokes: any[], effects: Effect[]): number {
  let pad = 2;
  for (const s of strokes) {
    const sw = typeof s.width === "number" ? s.width : 0;
    const align = s.align || "center";
    const strokeOut = align === "outside" ? sw : align === "center" ? sw * 0.5 : 0;
    if (strokeOut + 2 > pad) pad = strokeOut + 2;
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
      if (blur * 2 + 4 > pad) pad = blur * 2 + 4;
    }
  }
  return pad;
}
