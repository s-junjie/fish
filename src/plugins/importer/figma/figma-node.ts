import type { AutoLayout, AssetRef, BooleanElement, BooleanOp, ComponentElement, DesignElement, ElementSizing, LayoutConstraints, Paint, SlideFrameSpec, Stroke } from "../../../core/dsl/types";
import { syncBooleanBounds } from "../../_host";
import { overflowFields } from "../../_host";
import { mapFigmaGridChild, mapFigmaGridLayout } from "./figma-grid";
import { mapFigmaLayoutGuides } from "./figma-guides";
import { EFFECT_BLEND_MODES, figmaBlendMode, mapFigmaCornerRadius, mapFigmaEffects, mapFigmaPaint, mapFigmaStrokeAsFills, mapFigmaStrokes, type PaintPlacement } from "./figma-paint";
import { type FigmaPrototypeContext } from "./figma-prototype";
import { figmaFillIsTurned } from "./figma-image-fill";
import { fillTextElement } from "./figma-text";
import { figmaGeometry, figmaMixedRegionsToNetwork, figmaVectorNetworkToDsl } from "./figma-geometry";
import { mapFigmaSlideTransition } from "./figma-slide";
import type { FigmaAssetStore } from "./figma-assets";
import type { FigmaGap, FigmaNode, FigmaPaint, Rect } from "./figma-types";
import type { FigmaTokens } from "./figma-tokens";
import type { FigmaStyleIndex } from "./figma-styles";
import { flattenLayout, toCssLine } from "../../_host";
import { sanitizeElementId } from "../../_host";
import { parseVariantName } from "../../_host";
import {
  analyzeNodeTransform,
  carryRotation,
  figmaLineRotation,
  normalizeDeg,
  placeNode,
  round2,
  type NodeTransform,
  type ParentContext
} from "./figma-node-transform";

export type { ParentContext };

export interface NodeWalkState {
  measured: Map<string, Rect>;
  gaps: FigmaGap[];
  imageRefs: string[];
  elementCount: number;
  maxElements: number;
  usedIds: Set<string>;
  images?: FigmaAssetStore;
  tokens?: FigmaTokens;
  styles?: FigmaStyleIndex;
  prototype?: FigmaPrototypeContext;
}

function bindFigmaTokens(node: FigmaNode, out: Draft, state: NodeWalkState): void {
  const tokens = state.tokens;
  if (!tokens) return;
  const lookup = tokens.lookup(node);

  const fills = out.fills as Paint[] | undefined;
  if (Array.isArray(fills)) {
    for (let i = 0; i < fills.length; i++) {
      const tokenId = lookup.paint("fills", i);
      if (tokenId) fills[i] = { ...fills[i], tokenId };
    }
  }
  const strokes = out.strokes as Stroke[] | undefined;
  if (Array.isArray(strokes)) {
    for (let i = 0; i < strokes.length; i++) {
      const tokenId = lookup.paint("strokes", i);
      if (tokenId) strokes[i] = { ...strokes[i], tokenId };
    }
  }

  const bindings: Record<string, string> = {};
  for (const { field, tokenId } of lookup.scalars()) {
    if (bindings[field]) continue;
    bindings[field] = tokenId;
  }
  if (Object.keys(bindings).length > 0) {
    out.tokenBindings = { ...(out.tokenBindings as Record<string, string> | undefined), ...bindings };
  }

  const modes = tokens.explicitModes(node);
  if (modes.themeMode) out.themeMode = modes.themeMode;
  if (modes.numberMode) out.numberMode = modes.numberMode;
}

function bindFigmaStyles(node: FigmaNode, out: Draft, state: NodeWalkState): void {
  const index = state.styles;
  const channels = node.styles;
  if (!index || !channels) return;

  const fill = index.link(channels.fill);
  if (fill) out.fillStyleId = fill;
  const stroke = index.link(channels.stroke);
  if (stroke) out.strokeStyleId = stroke;
  const effect = index.link(channels.effect);
  if (effect) out.effectStyleId = effect;
  if (out.type === "text") {
    const text = index.link(channels.text);
    if (text) out.textStyleId = text;
  }
  if (out.type === "frame" || out.type === "component") {
    const grid = index.link(channels.grid);
    if (grid) out.layoutGuideStyleId = grid;
  } else {
    index.link(channels.grid);
  }
}

const JUSTIFY: Record<string, AutoLayout["justify"]> = {
  MIN: "start",
  CENTER: "center",
  MAX: "end",
  SPACE_BETWEEN: "space-between",
  SPACE_AROUND: "space-around",
  SPACE_EVENLY: "space-evenly"
};

const ALIGN: Record<string, AutoLayout["align"]> = {
  MIN: "start",
  CENTER: "center",
  MAX: "end",
  BASELINE: "baseline"
};
const ALIGN_SELF: Record<string, NonNullable<AutoLayout["align"]>> = {
  MIN: "start",
  CENTER: "center",
  MAX: "end",
  STRETCH: "stretch"
};
const GRID_ALIGN: Record<string, NonNullable<AutoLayout["align"]>> = {
  MIN: "start",
  CENTER: "center",
  MAX: "end"
};

function gridChildAlign(node: FigmaNode, state: NodeWalkState): AutoLayout["align"] {
  const h = GRID_ALIGN[node.gridChildHorizontalAlign ?? ""];
  const v = GRID_ALIGN[node.gridChildVerticalAlign ?? ""];
  if (h && v && h !== v) gap(state, node, "grid:childAlign", `the DSL aligns a grid child on one axis; ${h}/${v} cannot both be kept`);
  return h ?? v;
}

export function mapFigmaAutoLayout(node: FigmaNode, state?: NodeWalkState): AutoLayout | undefined {
  if (node.layoutMode === "GRID") {
    return mapFigmaGridLayout(node, state?.gaps);
  }
  if (!node.layoutMode || node.layoutMode === "NONE") return undefined;
  const direction: "row" | "column" = node.layoutMode === "HORIZONTAL" ? "row" : "column";
  const layout: AutoLayout = {
    mode: "flex",
    direction,
    gap: node.itemSpacing ?? 0,
    padding: [node.paddingTop ?? 0, node.paddingRight ?? 0, node.paddingBottom ?? 0, node.paddingLeft ?? 0],
    justify: JUSTIFY[node.primaryAxisAlignItems ?? ""] ?? "start",
    align: ALIGN[node.counterAxisAlignItems ?? ""] ?? "start"
  };
  if (node.layoutWrap === "WRAP") {
    layout.wrap = "wrap";
    if (node.counterAxisAlignContent === "SPACE_BETWEEN") {
      layout.alignContent = "space-between";
    }
  }
  const crossGap = node.counterAxisSpacing;
  if (crossGap !== undefined) {
    if (direction === "row") layout.rowGap = crossGap;
    else layout.columnGap = crossGap;
  }
  return layout;
}

function mapFigmaSizing(node: FigmaNode, state: NodeWalkState, parentLayoutMode?: string): ElementSizing | undefined {
  const sizing: ElementSizing = {};
  let any = false;
  const one = (raw: string | undefined): "fixed" | "fit-content" | "fill" | undefined => {
    if (raw === "FIXED") return "fixed";
    if (raw === "HUG") return "fit-content";
    if (raw === "FILL") return "fill";
    return undefined;
  };
  const w = one(node.layoutSizingHorizontal);
  const h = one(node.layoutSizingVertical);
  if (w) (sizing as { width?: string }).width = w;
  if (h) (sizing as { height?: string }).height = h;
  if (w || h) any = true;

  if (!w && !h && (node.layoutGrow ?? 0) > 0) {
    if (parentLayoutMode === "HORIZONTAL") {
      (sizing as Record<string, string>).width = "fill";
      any = true;
    } else if (parentLayoutMode === "VERTICAL") {
      (sizing as Record<string, string>).height = "fill";
      any = true;
    } else if (parentLayoutMode === "GRID") {
      gap(state, node, "layoutGrow:grid", "a grid child is placed by the grid's tracks; `layoutGrow` has no DSL meaning inside one");
    }
  }

  const bounds: Array<[keyof ElementSizing, number | undefined]> = [
    ["minWidth", node.minWidth],
    ["maxWidth", node.maxWidth],
    ["minHeight", node.minHeight],
    ["maxHeight", node.maxHeight]
  ];
  for (const [key, value] of bounds) {
    if (typeof value !== "number") continue;
    if (key.startsWith("min") && value === 0) continue;
    (sizing as Record<string, number>)[key as string] = value;
    any = true;
  }

  return any ? sizing : undefined;
}

function huggingAxes(node: FigmaNode): Partial<ElementSizing> | undefined {
  const out: Partial<ElementSizing> = {};
  if (node.primaryAxisSizingMode === "AUTO") {
    out[isRowLayout(node) ? "width" : "height"] = "fit-content";
  }
  if (node.counterAxisSizingMode === "AUTO") {
    out[isRowLayout(node) ? "height" : "width"] = "fit-content";
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

const isRowLayout = (node: FigmaNode): boolean => node.layoutMode === "HORIZONTAL";

function mapConstraints(node: FigmaNode): DesignElement["constraints"] {
  const horizontal = CONSTRAINT_H[node.constraints?.horizontal ?? ""];
  const vertical = CONSTRAINT_V[node.constraints?.vertical ?? ""];
  if (!horizontal && !vertical && !node.preserveRatio) return undefined;
  return {
    ...(horizontal ? { horizontal } : {}),
    ...(vertical ? { vertical } : {}),
    ...(node.preserveRatio ? { preserveAspectRatio: true } : {})
  };
}

const CONSTRAINT_H: Record<string, NonNullable<LayoutConstraints["horizontal"]>> = {
  MIN: "left",
  LEFT: "left",
  MAX: "right",
  RIGHT: "right",
  CENTER: "center",
  STRETCH: "stretch",
  LEFT_RIGHT: "stretch",
  SCALE: "scale"
};

const CONSTRAINT_V: Record<string, NonNullable<LayoutConstraints["vertical"]>> = {
  MIN: "top",
  TOP: "top",
  MAX: "bottom",
  BOTTOM: "bottom",
  CENTER: "center",
  STRETCH: "stretch",
  TOP_BOTTOM: "stretch",
  SCALE: "scale"
};

function gap(state: NodeWalkState, node: FigmaNode, property: string, value?: string): void {
  state.gaps.push({ id: node.id, name: node.name || node.type, property, value });
}

type Draft = Record<string, unknown> & { id: string; x: number; y: number; width: number; height: number };

function base(node: FigmaNode, rect: Rect, parentX: number, parentY: number, xform: NodeTransform): Draft {
  const out: Draft = {
    id: sanitizeElementId(node.id),
    name: node.name || node.type,
    x: round2(rect.x - parentX),
    y: round2(rect.y - parentY),
    width: round2(rect.width),
    height: round2(rect.height)
  };
  if (node.opacity !== undefined && node.opacity !== 1) out.opacity = node.opacity;
  if (node.visible === false) out.visible = false;
  if (node.blendMode) {
    const blend = figmaBlendMode(node.blendMode);
    if (blend && blend !== "normal") out.blendMode = blend;
  }
  if (node.type !== "LINE") {
    if (xform.flipY) out.flipY = true;
    const fields = xform.fields;
    if (fields && (fields.skewX !== undefined || fields.skewY !== undefined)) {
      if (fields.skewX !== undefined) out.skewX = fields.skewX;
      if (fields.skewY !== undefined) out.skewY = fields.skewY;
      if (Math.abs(fields.rotation) > 0.01) out.rotation = round2(fields.rotation);
    }
  }
  if (node.isMask) out.isMask = true;
  const maskMode = MASK_MODES[node.maskType ?? ""];
  if (maskMode) out.maskMode = maskMode;
  if (node.scrollBehavior === "FIXED" || node.isFixed === true) out.scrollBehavior = "fixed";
  else if (node.scrollBehavior === "STICKY_SCROLLS") out.scrollBehavior = "sticky";
  return out;
}

const MASK_MODES: Record<string, DesignElement["maskMode"]> = {
  ALPHA: "alpha",
  LUMINANCE: "luminance"
};

function unmappedPaintReason(fill: FigmaPaint, state: NodeWalkState): string | undefined {
  if (fill.type === "IMAGE") return state.images?.reason(fill.imageRef ?? "");
  return UNMAPPED_PAINT_NOTES[fill.type ?? ""];
}

const UNMAPPED_PAINT_NOTES: Record<string, string> = {
  VIDEO:
    "Figma's plugin API cannot read a video fill's bytes, and this export carries no poster frame for it either, so this layer keeps its box and loses its picture",
  PATTERN:
    "a pattern fill names a source node rather than a motif, and the source's own pixels do not travel with the export, so this layer keeps its box and loses its pattern"
};

const assetLookupCache = new WeakMap<readonly AssetRef[], { byId: Map<string, AssetRef>; length: number }>();

function findAssetById(assets: readonly AssetRef[] | undefined, id: string): AssetRef | undefined {
  if (!assets || assets.length === 0) return undefined;
  let cached = assetLookupCache.get(assets);
  if (!cached || cached.length !== assets.length) {
    cached = { byId: new Map(assets.map((a) => [a.id, a])), length: assets.length };
    assetLookupCache.set(assets, cached);
  }
  return cached.byId.get(id);
}

function paintOf(node: FigmaNode, out: Draft, state: NodeWalkState): void {
  const resolve = (ref: string) => state.images?.idFor(ref);
  const placement: PaintPlacement = {
    box: { width: out.width, height: out.height },
    naturalOf: (assetId) => {
      const asset = findAssetById(state.images?.assets, assetId);
      return asset?.width && asset?.height ? { width: asset.width, height: asset.height } : null;
    }
  };
  const fills: Paint[] = [];
  const mappedByFill: Array<Paint | null> = [];
  for (const fill of node.fills ?? []) {
    const mapped = mapFigmaPaint(fill, resolve, placement);
    mappedByFill.push(mapped);
    if (mapped) fills.push(mapped);
  }
  if (fills.length > 0) out.fills = fills;
  const stroke = mapFigmaStrokes(node, placement.box);
  if (stroke) Object.assign(out, stroke);
  const activeEffects = hasVisiblePaint(node.fills)
    ? node.effects
    : node.effects?.filter((e) => e.type !== "BACKGROUND_BLUR");
  const effects = mapFigmaEffects(activeEffects);
  if (effects) out.effects = effects;

  const rawFills = node.fills ?? [];
  for (let i = 0; i < rawFills.length; i++) {
    const fill = rawFills[i];
    if (fill.visible === false || !fill.type) continue;
    const mapped = mappedByFill[i];
    const carried = mapped !== null;
    if (
      mapped?.type === "image" &&
      fill.type === "IMAGE" &&
      mapped.fit !== "crop" &&
      (fill.scaleMode === "TILE" || fill.scaleMode === "CROP")
    ) {
      gap(
        state,
        node,
        `image:scaleMode:${fill.scaleMode}`,
        fill.scaleMode === "TILE"
          ? "tiled image fills have no DSL paint, so the bitmap is drawn as one flat cover"
          : "this crop's framing cannot be written as a DSL crop — the image is scaled unevenly, mirrored, or its size was never recorded — so the bitmap is drawn as a cover"
      );
      continue;
    }
    if (mapped?.type === "image" && mapped.fit !== "crop" && figmaFillIsTurned(fill)) {
      gap(
        state,
        node,
        "image:fillRotation",
        "the bitmap is turned inside its layer, which needs the box and the image's recorded size, so the bitmap is drawn square to the box"
      );
    }
    const expressible = carried || ["SOLID", "GRADIENT_LINEAR", "GRADIENT_RADIAL", "GRADIENT_ANGULAR", "GRADIENT_DIAMOND"].includes(fill.type);
    if (!expressible) gap(state, node, `fills:${fill.type}`, unmappedPaintReason(fill, state));
  }
  for (const effect of node.effects ?? []) {
    if (effect.visible === false) continue;
    if (!MAPPED_EFFECTS.has(effect.type)) {
      gap(state, node, `effects:${effect.type}`);
      continue;
    }
    if (typeof effect.blendMode === "string" && !EFFECT_BLEND_MODES.has(effect.blendMode)) {
      gap(
        state,
        node,
        `effects:blendMode:${effect.blendMode}`,
        "this effect's blend mode has no DSL spelling, so the effect is not painted"
      );
    }
  }
}

const MAPPED_EFFECTS = new Set(["DROP_SHADOW", "INNER_SHADOW", "LAYER_BLUR", "BACKGROUND_BLUR", "GLASS"]);

function mapLine(node: FigmaNode, rect: Rect, parentX: number, parentY: number, state: NodeWalkState, ownSpace: boolean, xform: NodeTransform): Draft {
  const out = base(node, rect, parentX, parentY, xform);
  out.type = "line";
  out.dx = round2(rect.width);
  out.dy = round2(rect.height);
  if (!ownSpace && rect.width !== 0 && rect.height !== 0) {
    gap(state, node, "line:direction", "the line is rotated and the response carries no `size`, so its direction is assumed top-left to bottom-right");
  }
  const rotation = figmaLineRotation(node, xform);
  if (typeof rotation === "number" && Math.abs(rotation) > 0.01) out.rotation = round2(rotation);
  const strokes = mapFigmaStrokes(node);
  if (strokes) Object.assign(out, strokes);
  else out.strokes = [{ color: "#000000", width: 1, enabled: true }];
  return out;
}

const FIGMA_BOOLEAN_OPS: Record<string, BooleanOp> = {
  UNION: "union",
  SUBTRACT: "subtract",
  INTERSECT: "intersect",
  EXCLUDE: "exclude"
};

function isBooleanCompatibleOperand(el: DesignElement): boolean {
  if (el.type === "rect" || el.type === "ellipse" || el.type === "polygon" || el.type === "star" || el.type === "path" || el.type === "boolean") {
    return true;
  }
  return el.type === "text" && typeof el.outline?.d === "string" && el.outline.d.length > 0;
}

function rewindWalkState(
  state: NodeWalkState,
  prevCount: number,
  prevGaps: number,
  prevImageRefs: number,
  prevPending: number,
  usedBefore: Set<string>,
  measuredBefore: Set<string>,
  protoBefore: Set<string>
): void {
  state.elementCount = prevCount;
  state.gaps.length = prevGaps;
  state.imageRefs.length = prevImageRefs;
  if (state.prototype) state.prototype.pending.length = prevPending;
  for (const id of [...state.usedIds]) {
    if (!usedBefore.has(id)) state.usedIds.delete(id);
  }
  for (const id of [...state.measured.keys()]) {
    if (!measuredBefore.has(id)) state.measured.delete(id);
  }
  if (state.prototype) {
    for (const k of [...state.prototype.figmaIdToFishId.keys()]) {
      if (!protoBefore.has(k)) state.prototype.figmaIdToFishId.delete(k);
    }
  }
}

function mapBooleanOperation(
  node: FigmaNode,
  rect: Rect,
  originX: number,
  originY: number,
  state: NodeWalkState,
  xform: NodeTransform,
  ownSpace: boolean
): Draft {
  const mappedOp = typeof node.booleanOperation === "string" ? FIGMA_BOOLEAN_OPS[node.booleanOperation.toUpperCase()] : undefined;
  if (!mappedOp || !Array.isArray(node.children) || node.children.length < 2) {
    return mapVector(node, rect, originX, originY, state, xform);
  }

  const prevCount = state.elementCount;
  const prevGaps = state.gaps.length;
  const prevImageRefs = state.imageRefs.length;
  const prevPending = state.prototype?.pending.length ?? 0;
  const usedBefore = new Set(state.usedIds);
  const measuredBefore = new Set(state.measured.keys());
  const protoBefore = new Set(state.prototype ? state.prototype.figmaIdToFishId.keys() : []);

  const parentId = sanitizeElementId(node.id);
  const addedPlaceholder = !state.usedIds.has(parentId);
  state.usedIds.add(parentId);

  const childParent: ParentContext = { rotated: ownSpace };
  const children: DesignElement[] = [];
  for (let i = 0; i < node.children.length; i++) {
    const mapped = mapFigmaNode(node.children[i], rect.x, rect.y, state, childParent);
    if (mapped !== null) children.push(mapped);
  }

  if (addedPlaceholder) state.usedIds.delete(parentId);

  if (children.length < 2 || !children.every(isBooleanCompatibleOperand)) {
    rewindWalkState(state, prevCount, prevGaps, prevImageRefs, prevPending, usedBefore, measuredBefore, protoBefore);
    return mapVector(node, rect, originX, originY, state, xform);
  }

  const out = base(node, rect, originX, originY, xform);
  out.type = "boolean";
  out.booleanOp = mappedOp;
  out.children = children;
  if (typeof node.cornerRadius === "number" && node.cornerRadius > 0) {
    out.borderRadius = round2(node.cornerRadius);
  }
  paintOf(node, out, state);
  return out;
}

function mapVector(node: FigmaNode, rect: Rect, parentX: number, parentY: number, state: NodeWalkState, xform: NodeTransform): Draft {
  const out = base(node, rect, parentX, parentY, xform);
  out.type = "path";
  const strokeOnly = !hasVisiblePaint(node.fills) && hasVisiblePaint(node.strokes);
  const hasVectorNetwork = Boolean(node.vectorNetwork && node.vectorNetwork.vertices?.length > 0);
  if (hasVectorNetwork) {
    out.network = figmaVectorNetworkToDsl(node.vectorNetwork!);
  } else {
    const geometryPaths =
      (strokeOnly ? node.strokeGeometry : node.fillGeometry) ?? node.strokeGeometry ?? node.fillGeometry;
    const geometry = figmaGeometry(geometryPaths);
    if (geometry) {
      const mixedNetwork =
        !strokeOnly && geometry.mixedWinding && geometryPaths
          ? figmaMixedRegionsToNetwork(geometryPaths)
          : undefined;
      if (mixedNetwork) {
        out.network = mixedNetwork;
      } else {
        out.d = geometry.d;
        if (geometry.fillRule) out.fillRule = geometry.fillRule;
        if (geometry.mixedWinding) {
          gap(
            state,
            node,
            "path:geometry:mixedWinding",
            "this vector's regions carry different winding rules and an element has one, so `evenodd` is used for all of them — regions that overlap will punch each other out"
          );
        }
      }
    } else {
      gap(state, node, "path:geometry", "the export carries no vector geometry for this layer");
      out.d = "";
    }
  }
  paintOf(node, out, state);
  if (strokeOnly && !hasVectorNetwork) {
    delete out.strokes;
    const asFills = mapFigmaStrokeAsFills(node, { width: rect.width, height: rect.height });
    if (asFills) out.fills = asFills;
  }
  return out;
}

function hasVisiblePaint(paints: FigmaPaint[] | undefined): boolean {
  return Array.isArray(paints) && paints.some((p) => !!p && p.visible !== false && !!p.type);
}

function mapContainer(node: FigmaNode, rect: Rect, parentX: number, parentY: number, state: NodeWalkState, kind: "frame" | "component" | "componentSet", xform: NodeTransform): Draft {
  const out = base(node, rect, parentX, parentY, xform);
  out.type = kind;
  out.children = [];
  if (kind !== "componentSet") {
    if (node.overflowDirection === "BOTH") {
      out.overflow = "auto";
    } else if (node.overflowDirection === "HORIZONTAL") {
      Object.assign(out, overflowFields({ x: "auto", y: node.clipsContent ? "hidden" : "visible" }));
    } else if (node.overflowDirection === "VERTICAL") {
      Object.assign(out, overflowFields({ x: node.clipsContent ? "hidden" : "visible", y: "auto" }));
    } else if (node.clipsContent) {
      out.overflow = "hidden";
    }
  } else if (node.clipsContent) {
    out.overflow = "hidden";
  }
  const radius = mapFigmaCornerRadius(node);
  if (radius !== undefined) out.borderRadius = radius;
  if (typeof node.cornerSmoothing === "number" && node.cornerSmoothing > 0) out.cornerSmoothing = node.cornerSmoothing;
  if (kind !== "componentSet") {
    const guides = mapFigmaLayoutGuides(node.layoutGrids, (prop, val) => gap(state, node, prop, val));
    if (guides.length > 0) out.layoutGuides = guides;
  }
  paintOf(node, out, state);
  const layout = mapFigmaAutoLayout(node, state);
  if (layout) Object.assign(out, flattenLayout(layout));

  if (node.type === "INSTANCE") {
    out.metadata = { figmaComponentId: sanitizeElementId(node.componentId ?? "") };
  }
  return out;
}

function mapRectNode(node: FigmaNode, rect: Rect, parentX: number, parentY: number, state: NodeWalkState, xform: NodeTransform, includeSmoothing: boolean): Draft {
  const out = base(node, rect, parentX, parentY, xform);
  out.type = "rect";
  const radius = mapFigmaCornerRadius(node);
  if (radius !== undefined) out.borderRadius = radius;
  if (includeSmoothing && typeof node.cornerSmoothing === "number" && node.cornerSmoothing > 0) {
    out.cornerSmoothing = node.cornerSmoothing;
  }
  paintOf(node, out, state);
  return out;
}

export function mapFigmaNode(
  node: FigmaNode,
  parentX: number,
  parentY: number,
  state: NodeWalkState,
  parent?: ParentContext
): DesignElement | null {
  if (node.visible === false) return null;
  if (state.elementCount >= state.maxElements) {
    gap(state, node, "document:maxElements", String(state.maxElements));
    return null;
  }

  const rawXform = analyzeNodeTransform(node);
  const xform: NodeTransform =
    node.type === "GROUP"
      ? { flipY: false, fields: undefined, rotation: undefined, rotated: false, matrix: rawXform.matrix }
      : rawXform;
  const placed = placeNode(node, parent, xform, (n, prop, val) => gap(state, n, prop, val));
  if (!placed) {
    const isAllHiddenContainer =
      Array.isArray(node.children) &&
      node.children.length > 0 &&
      node.children.every((c) => c.visible === false);
    const isEmptyZeroSize =
      node.size &&
      node.size.x === 0 &&
      node.size.y === 0 &&
      (!Array.isArray(node.children) || node.children.every((c) => c.visible === false)) &&
      (!Array.isArray(node.fillGeometry) || node.fillGeometry.length === 0) &&
      (!Array.isArray(node.strokeGeometry) || node.strokeGeometry.length === 0);
    if (node.type !== "DOCUMENT" && node.type !== "CANVAS" && !isAllHiddenContainer && !isEmptyZeroSize) {
      gap(state, node, "node:noBounds", node.type);
    }
    return null;
  }
  const rect = placed.rect;
  const originX = placed.local ? 0 : parentX;
  const originY = placed.local ? 0 : parentY;

  let out: Draft | null = null;

  switch (node.type) {
    case "SECTION":
      out = mapContainer(node, rect, originX, originY, state, "frame", xform);
      if (out) out.section = true;
      break;
    case "FRAME":
    case "GROUP":
    case "INSTANCE":
    case "SLOT":
    case "BRUSH":
    case "SLICE":
      out = mapContainer(node, rect, originX, originY, state, "frame", xform);
      break;
    case "SLIDE": {
      out = mapContainer(node, rect, originX, originY, state, "frame", xform);
      const slide = mapFigmaSlideTransition(node.slideTransition);
      if (slide.spec) out.slide = slide.spec;
      if (node.isSkippedSlide === true) {
        out.slide = { ...((out.slide as SlideFrameSpec | undefined) ?? {}), skip: true };
      }
      for (const note of slide.gaps) gap(state, node, note.property, note.value);
      break;
    }
    case "COMPONENT":
      out = mapContainer(node, rect, originX, originY, state, "component", xform);
      if (parent?.componentSetId) {
        out.setId = parent.componentSetId;
        const vp =
          node.variantProperties && Object.keys(node.variantProperties).length > 0
            ? { ...node.variantProperties }
            : parseVariantName(node.name ?? "");
        if (Object.keys(vp).length > 0) out.variantProperties = vp;
      }
      break;
    case "COMPONENT_SET":
      out = mapContainer(node, rect, originX, originY, state, "componentSet", xform);
      break;
    case "TEXT":
      out = fillTextElement(base(node, rect, originX, originY, xform), node, state);
      paintOf(node, out, state);
      if (out.fills === undefined) out.fills = [];
      break;
    case "RECTANGLE":
      out = mapRectNode(node, rect, originX, originY, state, xform, true);
      break;
    case "ELLIPSE": {
      const ellipse = base(node, rect, originX, originY, xform);
      ellipse.type = "ellipse";
      if (node.arcData && typeof node.arcData === "object") {
        const arc = node.arcData;
        const sa = typeof arc.startingAngle === "number" && Number.isFinite(arc.startingAngle) ? arc.startingAngle : 0;
        const ea = typeof arc.endingAngle === "number" && Number.isFinite(arc.endingAngle) ? arc.endingAngle : Math.PI * 2;
        const ir = typeof arc.innerRadius === "number" && Number.isFinite(arc.innerRadius) ? arc.innerRadius : 0;
        const delta = ea - sa;
        const startRad = delta < 0 ? ea : sa;
        const rawSweep = (Math.abs(delta) * 180) / Math.PI;
        const inner = Math.min(0.99, Math.max(0, ir));
        if (inner > 0) ellipse.innerRadius = round2(inner);
        if (rawSweep > 0.01 && rawSweep < 359.99) {
          ellipse.sweep = round2(Math.min(360, rawSweep));
          ellipse.startAngle = round2(normalizeDeg((startRad * 180) / Math.PI + 90));
        }
      }
      paintOf(node, ellipse, state);
      out = ellipse;
      break;
    }
    case "LINE":
      out = mapLine(node, rect, originX, originY, state, placed.ownSpace, xform);
      break;
    case "BOOLEAN_OPERATION":
      out = mapBooleanOperation(node, rect, originX, originY, state, xform, placed.ownSpace);
      break;
    case "VECTOR":
    case "STAR":
    case "REGULAR_POLYGON":
    case "STAR_POLYGON":
    case "POLYGON":
      out = mapVector(node, rect, originX, originY, state, xform);
      break;
    case "IMAGE":
      out = mapRectNode(node, rect, originX, originY, state, xform, false);
      break;
    default:
      if (node.children?.length) {
        out = mapContainer(node, rect, originX, originY, state, "frame", xform);
        gap(state, node, `node:type:${node.type}`);
      } else {
        gap(state, node, `node:type:${node.type}`);
        return null;
      }
  }

  if (!out) return null;

  if (
    node.isMask &&
    (node.maskType === "ALPHA" || node.maskType === "LUMINANCE") &&
    !node.children?.length &&
    out.fills === undefined &&
    !hasVisiblePaint(node.fills) &&
    !hasVisiblePaint(node.strokes)
  ) {
    out.fills = [{ type: "solid", color: "#000000", opacity: 0 }];
  }

  bindFigmaTokens(node, out, state);
  bindFigmaStyles(node, out, state);

  const hug = huggingAxes(node);
  const sizing = mapFigmaSizing(node, state, parent?.layoutMode);
  if (sizing || hug) out.sizing = { ...(out.sizing ?? {}), ...hug, ...sizing };
  carryRotation(out, placed.rotation);
  const constraints = mapConstraints(node);
  if (constraints) out.constraints = constraints;
  if (node.layoutPositioning === "ABSOLUTE") out.position = "absolute";
  const alignSelf = node.layoutAlign ? ALIGN_SELF[node.layoutAlign] : undefined;
  if (alignSelf) out["align-self"] = toCssLine(alignSelf);
  const cell = mapFigmaGridChild(node);
  if (cell?.layoutCell) out["grid-area"] = cell.layoutCell;
  const gridAlign = gridChildAlign(node, state);
  if (gridAlign && !alignSelf) out["align-self"] = toCssLine(gridAlign);

  if (state.usedIds.has(out.id)) {
    const baseId = out.id;
    let n = 2;
    while (state.usedIds.has(`${baseId}_${n}`)) n += 1;
    out.id = `${baseId}_${n}`;
  }
  state.elementCount += 1;
  state.measured.set(out.id, rect);
  state.usedIds.add(out.id);
  state.prototype?.figmaIdToFishId.set(node.id, out.id);
  if ((Array.isArray(node.reactions) && node.reactions.length > 0) || node.hyperlink || node.style?.hyperlink) {
    state.prototype?.pending.push({ element: out as unknown as DesignElement, node });
  }

  if (node.type !== "BOOLEAN_OPERATION" && node.children && node.children.length > 0) {
    const isPassThroughGroup = node.type === "GROUP";
    const childParent: ParentContext = {
      rotated: isPassThroughGroup ? Boolean(parent?.rotated) : placed.ownSpace,
      ...(isPassThroughGroup && parent?.rotated
        ? {
            localOrigin: {
              x: (parent.localOrigin?.x ?? 0) + rect.x,
              y: (parent.localOrigin?.y ?? 0) + rect.y
            }
          }
        : {}),
      layoutMode: node.layoutMode,
      ...(node.type === "COMPONENT_SET" ? { componentSetId: out.id } : {})
    };
    const children: DesignElement[] = [];
    for (let i = 0; i < node.children.length; i++) {
      const mapped = mapFigmaNode(node.children[i], rect.x, rect.y, state, childParent);
      if (mapped !== null) children.push(mapped);
    }
    if (children.length > 0) {
      if (out.type === "frame" || out.type === "component" || out.type === "componentSet") {
        out.children = children;
        if (node.type === "COMPONENT_SET") {
          const groupProps = collectVariantGroupProperties(node, children);
          if (groupProps) out.variantGroupProperties = groupProps;
        }
      } else {
        gap(state, node, "node:mixedContent", node.type);
      }
    }
  }
  if (out.type === "boolean") {
    const synced = syncBooleanBounds(out as unknown as BooleanElement);
    return synced;
  }
  return out as unknown as DesignElement;
}

function collectVariantGroupProperties(
  node: FigmaNode,
  children: readonly DesignElement[]
): Record<string, string[]> | undefined {
  const result: Record<string, string[]> = {};
  for (const [key, def] of Object.entries(node.componentPropertyDefinitions ?? {})) {
    if (def?.type === "VARIANT" && Array.isArray(def.variantOptions) && def.variantOptions.length > 0) {
      result[key] = [...def.variantOptions];
    }
  }
  for (const child of children) {
    if (child.type !== "component") continue;
    for (const [k, v] of Object.entries((child as ComponentElement).variantProperties ?? {})) {
      const list = result[k] ?? (result[k] = []);
      if (!list.includes(v)) list.push(v);
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

export type { Draft };
