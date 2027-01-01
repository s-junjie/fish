import { ColorToken, DesignDocument, DesignElement, InstanceElement, Paint, PaintStyle, Stroke } from "../dsl/types";
import { getActivePage } from "../dsl/document-ops";
import { effectiveStrokes, stackRows, topLayer, topPaint } from "../dsl/paint-stack";
import { parseColorAlpha } from "../geometry/color-utils";
import { buildCssGradient, isGradientPaint } from "../geometry/gradient-utils";
import { patternCssBackground } from "../geometry/pattern-tile";
import { shaderFallbackColor } from "../shader/fallback";
import { childrenOf, flattenElements, mapElements } from "../geometry/tree-ops";
import { InstanceBox, resolveInstanceBox } from "./instance-inherit";
import { findMasterComponent } from "./component-inventory";
import { InstanceSelection, instanceOverridePatch, resolveInstanceChildren, resolveInstanceSelection } from "./instance-resolve";


export interface SelectedColor {
  hex: string;
  alpha: number;
  count: number;
  elementIds: string[];
  channel?: PaintChannel;
  kind: "solid" | "gradient" | "pattern" | "shader";
  paint: Paint;
  tokenId?: string;
  paintIndex?: number;
}

const norm = (hex: string) => hex.toLowerCase();

export type PaintChannel = "fill" | "stroke";

function inheritedBox(doc: DesignDocument, el: DesignElement): InstanceBox | null {
  if (el.type !== "instance") return null;
  const inst = el as InstanceElement;
  const master = findMasterComponent(doc, inst.componentId);
  if (!master) return null;
  return resolveInstanceBox(inst, master);
}

function fillsOf(doc: DesignDocument, el: DesignElement): Paint[] | undefined {
  const box = inheritedBox(doc, el);
  return box ? box.fills : el.fills;
}

function strokesOf(el: DesignElement): Stroke[] | undefined {
  return effectiveStrokes(el);
}

function strokePaintOf(stroke: Stroke): Paint {
  if (stroke.paint) return stroke.paint;
  return { type: "solid", color: stroke.color || "#000000", tokenId: stroke.tokenId };
}

function colorEntryForPaint(
  doc: DesignDocument,
  paint: Paint,
  channel: PaintChannel
): { key: string; seed: SelectedColor } | null {
  if (paint.type === "solid") {
    const { hex6, alphaPct } = parseColorAlpha(paint.color);
    const tokenId = paint.tokenId;
    return {
      key: tokenId ? `token:${tokenId}` : `solid:${norm(hex6)}`,
      seed: { hex: norm(hex6), alpha: alphaPct, count: 1, elementIds: [], channel, kind: "solid", paint, tokenId }
    };
  }
  if (isGradientPaint(paint)) {
    const css = buildCssGradient(paint);
    return {
      key: `gradient:${css}`,
      seed: { hex: css, alpha: 100, count: 1, elementIds: [], channel, kind: "gradient", paint }
    };
  }
  if (paint.type === "pattern") {
    const css = patternCssBackground(paint);
    return {
      key: `pattern:${paint.alignment ?? "start"}|${paint.tileType ?? "rectangular"}|${css}`,
      seed: { hex: css, alpha: 100, count: 1, elementIds: [], channel, kind: "pattern", paint }
    };
  }
  if (paint.type === "shader") {
    const sig = `${paint.shader}|${paint.seed ?? 0}|${JSON.stringify(paint.params ?? {})}`;
    return {
      key: `shader:${sig}`,
      seed: { hex: shaderFallbackColor(paint, doc.shaders), alpha: 100, count: 1, elementIds: [], channel, kind: "shader", paint }
    };
  }
  return null;
}

export function collectSelectedColors(
  doc: DesignDocument,
  elements: DesignElement[]
): SelectedColor[] {
  const byKey = new Map<string, SelectedColor>();

  const record = (key: string, seed: SelectedColor, elementId: string) => {
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...seed, elementIds: [elementId] });
      return;
    }
    if (!existing.elementIds.includes(elementId)) {
      existing.elementIds.push(elementId);
      existing.count = existing.elementIds.length;
    }
  };

  const visit = (el: DesignElement) => {
    if (el.visible !== false) {
      for (const channel of ["fill", "stroke"] as const) {
        const paint =
          channel === "fill" ? topPaint(fillsOf(doc, el)) : topPaint(strokesOf(el)?.map(strokePaintOf));
        if (!paint) continue;
        const entry = colorEntryForPaint(doc, paint, channel);
        if (entry) record(entry.key, entry.seed, el.id);
      }
    }
    for (const child of childrenOf(el)) visit(child);
    if (el.type === "instance") {
      const inst = el as InstanceElement;
      const master = findMasterComponent(doc, inst.componentId);
      if (master) for (const child of resolveInstanceChildren(inst, master)) visit(child);
    }
  };

  for (const el of elements) visit(el);

  return [...byKey.values()].sort((a, b) => b.count - a.count || a.hex.localeCompare(b.hex));
}

export function collectFillLayers(doc: DesignDocument, el: DesignElement): SelectedColor[] {
  if (el.visible === false) return [];
  const rows = stackRows(fillsOf(doc, el));
  const out: SelectedColor[] = [];
  for (const { item, index } of rows) {
    if (item.type === "image") continue;
    const entry = colorEntryForPaint(doc, item, "fill");
    if (entry) out.push({ ...entry.seed, elementIds: [el.id], paintIndex: index });
  }
  return out;
}

export function collectStrokeLayers(doc: DesignDocument, el: DesignElement): SelectedColor[] {
  if (el.visible === false) return [];
  const rows = stackRows(strokesOf(el));
  const out: SelectedColor[] = [];
  for (const { item, index } of rows) {
    const paint = strokePaintOf(item);
    if (paint.type === "image") continue;
    const entry = colorEntryForPaint(doc, paint, "stroke");
    if (entry) out.push({ ...entry.seed, elementIds: [el.id], paintIndex: index });
  }
  return out;
}

const LAYER_FLAGS = ["blendMode", "opacity", "enabled"] as const;

function withLayerFlags(paint: Paint, layer: Paint): Paint {
  const next = { ...paint } as Record<string, unknown>;
  for (const flag of LAYER_FLAGS) {
    if (layer[flag] === undefined) delete next[flag];
    else next[flag] = layer[flag];
  }
  return next as unknown as Paint;
}

export function paintMatchesTarget(paint: Paint | undefined, target: SelectedColor): boolean {
  if (!paint) return false;
  if (target.tokenId) {
    return paint.tokenId === target.tokenId;
  }
  if (paint.tokenId) return false;

  if (target.kind === "solid") {
    if (paint.type !== "solid") return false;
    const { hex6 } = parseColorAlpha(paint.color);
    return norm(hex6) === target.hex;
  }
  if (target.kind === "gradient") {
    if (!isGradientPaint(paint)) return false;
    return buildCssGradient(paint) === target.hex;
  }
  if (target.kind === "pattern") {
    if (paint.type !== "pattern") return false;
    return patternCssBackground(paint) === target.hex;
  }
  if (target.kind === "shader") {
    if (paint.type !== "shader" || target.paint.type !== "shader") return false;
    return (
      paint.shader === target.paint.shader &&
      (paint.seed ?? 0) === (target.paint.seed ?? 0) &&
      JSON.stringify(paint.params ?? {}) === JSON.stringify(target.paint.params ?? {})
    );
  }
  return false;
}

export function applyPaintToSelection(
  doc: DesignDocument,
  elements: DesignElement[],
  target: SelectedColor,
  nextPaint: Paint,
  opts?: { allowKindChange?: boolean }
): DesignElement[] {
  if (nextPaint.type === "image") return elements;
  const ids = new Set(target.elementIds);
  if (!ids.size) return elements;

  const edit = (el: DesignElement): DesignElement => {
    let res = el;
    const currentFill = topPaint(fillsOf(doc, res));
    if (paintMatchesTarget(currentFill, target)) {
      res = replaceTopFill(doc, res, nextPaint, opts?.allowKindChange === true);
    }
    const strokes = strokesOf(res);
    const topStrokeLayer = strokes && strokes.length > 0 ? topLayer(strokes) : null;
    const currentStroke = topStrokeLayer ? strokePaintOf(topStrokeLayer) : undefined;
    if (paintMatchesTarget(currentStroke, target)) {
      res = replaceTopStroke(res, nextPaint, opts?.allowKindChange === true);
    }
    return res;
  };

  const stored = new Set(flattenElements(getActivePage(doc).children).map((el) => el.id));
  const selections = target.elementIds
    .filter((id) => !stored.has(id))
    .map((id) => resolveInstanceSelection(doc, id))
    .filter((sel): sel is InstanceSelection => sel !== null);
  const patch = instanceOverridePatch(selections, edit);

  return mapElements(elements, (el) => {
    const patched = patch(el);
    return ids.has(el.id) ? edit(patched) : patched;
  });
}

function replaceTopFill(
  doc: DesignDocument,
  el: DesignElement,
  nextPaint: Paint,
  allowKindChange = false
): DesignElement {
  const fills = fillsOf(doc, el);
  const current = topPaint(fills);
  if (!fills || !current || current.type === "image") return el;
  if (current.type !== nextPaint.type && !allowKindChange) return el;
  const index = fills.indexOf(current);
  if (index === -1) return el;
  const nextFills = fills.slice();
  nextFills[index] = withLayerFlags(nextPaint, current);
  return { ...el, fills: nextFills };
}

export function applyPaintToFillIndex(
  doc: DesignDocument,
  elements: DesignElement[],
  target: SelectedColor,
  nextPaint: Paint,
  opts?: { allowKindChange?: boolean }
): DesignElement[] {
  if (nextPaint.type === "image" || target.paintIndex === undefined) return elements;
  const id = target.elementIds[0];
  const index = target.paintIndex;
  if (!id) return elements;
  return mapElements(elements, (el) => {
    if (el.id !== id) return el;
    const fills = fillsOf(doc, el);
    const current = fills?.[index];
    if (!fills || !current || current.type === "image") return el;
    if (current.type !== nextPaint.type && !opts?.allowKindChange) return el;
    const nextFills = fills.slice();
    nextFills[index] = withLayerFlags(nextPaint, current);
    return { ...el, fills: nextFills };
  });
}

export function applyColorToSelection(
  doc: DesignDocument,
  elements: DesignElement[],
  target: SelectedColor,
  nextHex: string
): DesignElement[] {
  if (target.kind !== "solid") return elements;
  const { hex6, alphaPct } = parseColorAlpha(nextHex);
  return applyPaintToSelection(doc, elements, target, {
    type: "solid",
    color: alphaPct === 100 ? hex6 : nextHex
  });
}

function replaceStrokeLayer(layer: Stroke, nextPaint: Paint, allowKindChange: boolean): Stroke | null {
  const current = strokePaintOf(layer);
  if (current.type === "image") return null;
  if (current.type !== nextPaint.type && !allowKindChange) return null;

  const next: Stroke = { ...layer };
  const compositing: Record<string, unknown> = next as unknown as Record<string, unknown>;
  const fromPaint = nextPaint as unknown as Record<string, unknown>;
  const fromLayer = layer as unknown as Record<string, unknown>;
  for (const flag of LAYER_FLAGS) {
    if (fromLayer[flag] === undefined) delete compositing[flag];
    else compositing[flag] = fromPaint[flag];
  }
  next.paint = nextPaint;
  if (nextPaint.type === "solid") {
    next.color = nextPaint.color;
    if (nextPaint.tokenId) {
      next.tokenId = nextPaint.tokenId;
    } else {
      delete next.tokenId;
    }
  }
  return next;
}

function replaceTopStroke(el: DesignElement, nextPaint: Paint, allowKindChange = false): DesignElement {
  const strokes = strokesOf(el);
  if (!strokes || strokes.length === 0) return el;
  const layer = topLayer(strokes);
  if (!layer) return el;
  const next = replaceStrokeLayer(layer, nextPaint, allowKindChange);
  if (!next) return el;
  return { ...el, strokes: strokes.map((s) => (s === layer ? next : s)) };
}

export function applyPaintToStrokeIndex(
  elements: DesignElement[],
  target: SelectedColor,
  nextPaint: Paint,
  opts?: { allowKindChange?: boolean }
): DesignElement[] {
  if (nextPaint.type === "image" || target.paintIndex === undefined) return elements;
  const id = target.elementIds[0];
  const index = target.paintIndex;
  if (!id) return elements;
  return mapElements(elements, (el) => {
    if (el.id !== id) return el;
    const strokes = strokesOf(el);
    const layer = strokes?.[index];
    if (!strokes || !layer) return el;
    const next = replaceStrokeLayer(layer, nextPaint, opts?.allowKindChange === true);
    if (!next) return el;
    const nextStrokes = strokes.slice();
    nextStrokes[index] = next;
    return { ...el, strokes: nextStrokes };
  });
}

export function selectedColorCss(color: SelectedColor): string {
  if (color.kind !== "solid") return color.hex;
  return color.alpha === 100 ? color.hex : `${color.hex}${Math.round((color.alpha / 100) * 255).toString(16).padStart(2, "0")}`;
}

const pageIndexes = new WeakMap<readonly DesignElement[], Map<string, DesignElement>>();

export function elementIndexOf(doc: DesignDocument): Map<string, DesignElement> {
  const children = getActivePage(doc).children;
  const cached = pageIndexes.get(children);
  if (cached) return cached;
  const index = new Map(flattenElements(children).map((el) => [el.id, el]));
  pageIndexes.set(children, index);
  return index;
}

export function boundFillStyleFor(
  doc: DesignDocument,
  color: SelectedColor,
  index?: ReadonlyMap<string, DesignElement>
): PaintStyle | null {
  if (color.kind !== "solid" || color.elementIds.length === 0) return null;
  const styles = (doc.styles || []).filter((s): s is PaintStyle => s.styleType === "paint");
  if (styles.length === 0) return null;
  const byId = index ?? elementIndexOf(doc);
  let found: PaintStyle | null = null;
  for (const id of color.elementIds) {
    const el = byId.get(id);
    if (!el) return null;
    const box = inheritedBox(doc, el);
    const fillStyleId = box ? box.fillStyleId : el.fillStyleId;

    const currentFill = topPaint(fillsOf(doc, el));

    const checkedStyleIds: string[] = [];
    if (paintMatchesTarget(currentFill, color) && fillStyleId) checkedStyleIds.push(fillStyleId);
    if (checkedStyleIds.length === 0) return null;

    for (const styleId of checkedStyleIds) {
      const style = styles.find((s) => s.id === styleId);
      if (!style) return null;
      if (found && found.id !== style.id) return null;
      found = style;
    }
  }
  return found;
}

export function boundColorTokenFor(
  doc: DesignDocument,
  color: SelectedColor
): ColorToken | null {
  if (color.kind !== "solid" || !color.tokenId) return null;
  const token = (doc.tokens || []).find(
    (entry): entry is ColorToken => entry.type === "color" && entry.id === color.tokenId
  );
  return token ?? null;
}
