import type { DesignDocument, DesignElement, ContainerElement, Paint, ComponentElement, TextElement, InstanceElement } from "./dsl/types";
import { adoptTopLevelElements, getActivePage, pageBackgroundOf } from "./dsl/document-ops";
import type { CompileDiagnostic } from "./compile";
import { relayoutDocumentTree, resolveContentInsets, resolveDynamicLineHeight, gridColumnCount, gridRowCount } from "./compile";
import { flattenElements, isContainer } from "./geometry/tree-ops";
import { PAINT_TYPES as PAINT_TYPE_LIST } from "./dsl/schema-enums";
import { layoutOf } from "./dsl/layout-flat";
import { overflowAxes } from "./dsl/overflow";
import { AXIS_DOWNGRADE_MESSAGES, resolveAxisDetail, type SizingAxis } from "./geometry/resolve-axis";
import { hexToRgb, parseColorAlpha } from "./geometry/color-utils";
import { getGradientStops } from "./geometry/gradient-utils";
import { validateTokenRefs } from "./validate-tokens";
import { validateTextSpanShadows } from "./validate-text-spans";
import { overrideProblem } from "./interactions/override-audit";
import { DEFAULT_FONT_SIZE } from "./dsl/normalize/text-sizing";
import { maxFontSizeOf } from "./layout/text-sizing";
import { computePathBounds, parsePathData } from "./geometry/path-data";
import { compileVectorNetwork } from "./geometry/vector-network";
import { compileBooleanElement } from "./geometry/boolean-compile";
import { estimatedTextWidth } from "./geometry/text-advance";
import { measureText, textMeasurementMode } from "./geometry/text-measure";
import { textSpec } from "./layout/text-sizing";
import { resolveInstanceContent } from "./interactions/instance-resolve";
import { getShaderDef, SHADER_SOURCE_MAX_BYTES } from "./shader/presets";

const PAINT_TYPES: ReadonlySet<string> = new Set(PAINT_TYPE_LIST);

function checkPaints(paints: Paint[] | undefined, elementId: string, out: CompileDiagnostic[]) {
  for (const paint of paints ?? []) {
    if (!PAINT_TYPES.has(paint.type)) {
      out.push({ level: "warning", message: `Unknown paint type "${paint.type}" renders nothing`, elementId });
    }
  }
}


function checkGridBox(el: DesignElement, out: CompileDiagnostic[]) {
  if (el.type !== "frame" && el.type !== "component") return;
  const layout = layoutOf(el);
  if (!layout || layout.mode !== "grid") return;

  const declaresHugWidth =
    el.sizing?.width === "fit-content" || el.sizing?.width === "max-content";
  const declaresFillWidth = el.sizing?.width === "fill";
  if ((layout.columnsMode ?? "fixed") === "auto" && declaresHugWidth) {
    out.push({
      level: "warning",
      message: `Grid "${el.name || el.id}" cannot hug its width with columnsMode "auto" (the column count depends on the width); give an explicit width or use fixed columns`,
      elementId: el.id
    });
  } else if (!(el.width > 0) && !declaresHugWidth && !declaresFillWidth) {
    out.push({
      level: "warning",
      message: `Grid "${el.name || el.id}" has no width and does not hug width, so every cell is 1px; set an explicit width or sizing.width "fit-content"`,
      elementId: el.id,
      hint: `sizing.width: "fit-content"`
    });
  }

  if (!(el.width > 0)) return;

  const [, pr, , pl] = resolveContentInsets(el, layout.padding);
  const contentW = Math.max(0, el.width - pl - pr);
  const columns = gridColumnCount(layout, contentW);
  const colGap = layout.columnGap ?? layout.gap ?? 0;
  const rawCell = (contentW - (columns - 1) * colGap) / columns;
  if (rawCell < 1) {
    out.push({
      level: "warning",
      message: `Grid "${el.name || el.id}" is too narrow for ${columns} columns with gap ${colGap} (padding ${pl}/${pr}); cells have no room and children will overlap`,
      elementId: el.id,
      hint: `widen the grid to at least ${Math.ceil(columns * 1 + (columns - 1) * colGap + pl + pr)}px, or lower the column count`
    });
  }

  const flowChildren = ((el as ContainerElement).children ?? []).filter(
    (c) => c.visible !== false && c.position !== "absolute"
  );
  const childCount = flowChildren.length;
  const { rows, used } = gridRowCount(
    layout,
    contentW,
    childCount,
    flowChildren.map((c) => c["grid-area"])
  );
  if (layout.rows !== undefined && rows > used) {
    out.push({
      level: "warning",
      message: `Grid "${el.name || el.id}" declares rows ${rows} but ${childCount} children in ${columns} columns only fill ${used}; the other ${rows - used} row(s) stay empty because rows is a minimum`,
      elementId: el.id
    });
  }

  if (layout.placement === "column" && layout.rows !== undefined && childCount > 0) {
    const reachedColumns = Math.min(columns, Math.ceil(childCount / Math.max(1, Math.round(layout.rows))));
    if (reachedColumns < columns) {
      out.push({
        level: "warning",
        message: `Grid "${el.name || el.id}" fills by column with rows ${Math.round(layout.rows)} as the stride, so ${childCount} children only reach ${reachedColumns} of its ${columns} columns; raise the child count or lower rows to fill them`,
        elementId: el.id
      });
    }
  }
}

function checkAxisDowngrades(el: DesignElement, parent: ContainerElement | null, out: CompileDiagnostic[]) {
  for (const axis of ["width", "height"] as const satisfies readonly SizingAxis[]) {
    if ((axis === "width" ? el.sizing?.width : el.sizing?.height) !== "fill") continue;
    const { downgrade } = resolveAxisDetail(el, parent, axis);
    if (!downgrade) continue;
    out.push({
      level: "warning",
      message: `Element "${el.name || el.id}" declares sizing.${axis} "fill", which ${AXIS_DOWNGRADE_MESSAGES[downgrade]}; give it an explicit size or a parent that can distribute space`,
      elementId: el.id,
      hint: `sizing.${axis}: "fixed" with a pixel size, or put it in a parent with display: "flex" | "grid"`
    });
  }
}
const strokePaintsOf = (el: DesignElement): Paint[] =>
  (el.strokes ?? []).map((stroke) => stroke.paint).filter((paint): paint is Paint => Boolean(paint));

function checkLineHeightUnit(el: DesignElement, out: CompileDiagnostic[]) {
  if (el.type !== "text") return;
  const lineHeight = (el as TextElement).style?.lineHeight;
  if (typeof lineHeight !== "number" || lineHeight <= 4) return;
  const fontSize = el.style?.fontSize || DEFAULT_FONT_SIZE;
  out.push({
    level: "warning",
    message: `Text "${el.name || el.id}" sets lineHeight ${lineHeight} without a unit — a bare number is a font-size MULTIPLIER, so each line box is ${Math.round(resolveDynamicLineHeight(fontSize, lineHeight))}px on a ${fontSize}px font; write "${lineHeight}px" for pixels`,
    elementId: el.id
  });
}

function checkElement(
  el: DesignElement,
  parent: ContainerElement | null,
  out: CompileDiagnostic[],
  inMaster: boolean,
  visual: boolean
) {
  checkPaints(el.fills, el.id, out);
  checkPaints(strokePaintsOf(el), el.id, out);

  if (el.type === "path" && el.width > 0 && el.height > 0) {
    const ext = el.network
      ? el.network.vertices.length > 0
        ? compileVectorNetwork(el.network).bounds
        : null
      : (() => {
          const parsed = parsePathData(el.d ?? "");
          return parsed && parsed.anchors.length > 0 ? computePathBounds(parsed) : null;
        })();
    if (ext) {
      const tol = 0.5;
      if (ext.minX < -tol || ext.minY < -tol || ext.maxX > el.width + tol || ext.maxY > el.height + tol) {
        out.push({
          level: "warning",
          message: `Path data outside local box (${ext.minX.toFixed(1)}..${ext.maxX.toFixed(1)} x ${ext.minY.toFixed(1)}..${ext.maxY.toFixed(1)} in 0..${el.width} x 0..${el.height}); overhang will clip if parent frame clips content`,
          elementId: el.id
        });
      } else {
        const drawnW = ext.maxX - ext.minX;
        const drawnH = ext.maxY - ext.minY;
        if (drawnW <= el.width * 0.3 && drawnH <= el.height * 0.3) {
          out.push({
            level: "info",
            message: `Path "${el.name || el.id}" draws ${drawnW.toFixed(1)}×${drawnH.toFixed(1)} inside its ${el.width}×${el.height} box — d is not a viewBox and width/height do not scale it. Resize the layer (the factor is baked into d), or author d at the target size. Ignore this when the box is padding on purpose.`,
            elementId: el.id
          });
        }
      }
    }
  }

  if (
    visual &&
    el.type === "text" &&
    !inMaster &&
    (el as TextElement).style?.maxLines === undefined &&
    el.sizing?.height !== "fit-content" &&
    el.sizing?.height !== "fill" &&
    el.width > 0 &&
    el.height > 0
  ) {
    const fontSize = el.style?.fontSize || DEFAULT_FONT_SIZE;
    const spec = textSpec(
      { ...(el.style ?? { fontFamily: "", fontSize }), fontFamily: el.style?.fontFamily ?? "", fontSize },
      (el as TextElement).spans
    );
    const measuredHeight = measureText(el.content ?? "", spec, Math.max(1, el.width)).height;
    if (measuredHeight > el.height + 1) {
      const estimated = textMeasurementMode() === "estimate";
      out.push({
        level: "warning",
        message: estimated
          ? `Estimated text height ${Math.round(measuredHeight)}px exceeds element height ${el.height}px: the box is shorter than the block it holds, so the glyphs wrap or clip`
          : `Text block measures ${Math.round(measuredHeight)}px against element height ${el.height}px: the box is shorter than the block it holds, so the glyphs wrap or clip`,
        elementId: el.id,
        hint: `set sizing.height: "fit-content" to measure the content, or raise "height" to ${Math.round(measuredHeight)}px`
      });
    }
  }

  checkGridBox(el, out);
  checkAxisDowngrades(el, parent, out);
  checkLineHeightUnit(el, out);

  if (
    (el.type === "frame" || el.type === "component" || el.type === "componentSet") &&
    !layoutOf(el) &&
    (el.sizing?.width === "fit-content" ||
      el.sizing?.width === "max-content" ||
      el.sizing?.height === "fit-content")
  ) {
    out.push({
      level: "warning",
      message: `Frame "${el.name || el.id}" declares a content-driven size but has no Auto-Layout (Stack or Grid), so nothing computes it; treated as Fixed`,
      elementId: el.id
    });
  }

  if (el.type === "line" || el.type === "arrow") {
    const seg = el as any;
    const hasDelta = Number.isFinite(seg.dx) && Number.isFinite(seg.dy);
    if (!Number.isFinite(seg.x) || !Number.isFinite(seg.y) || !hasDelta) {
      out.push({
        level: "error",
        message: `Line/arrow "${el.name || el.id}" has invalid non-numeric endpoints (x=${seg.x}, y=${seg.y}, dx=${seg.dx}, dy=${seg.dy})`,
        elementId: el.id
      });
    }
  }
}

function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const a = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return a[0] * 0.2126 + a[1] * 0.7152 + a[2] * 0.0722;
}

function contrastRatio(hex1: string, hex2: string): number {
  const l1 = relativeLuminance(hex1);
  const l2 = relativeLuminance(hex2);
  const max = Math.max(l1, l2);
  const min = Math.min(l1, l2);
  return (max + 0.05) / (min + 0.05);
}

function suggestAccessibleColor(inkHex: string, bgHex: string): string {
  const bgL = relativeLuminance(bgHex);
  const isDarkBg = bgL < 0.25;
  const { r, g, b } = hexToRgb(inkHex);
  if (isDarkBg) {
    if (r > g + 40 && r > b + 40) return "#FF453A";
    if (b > r + 30 && b > g + 30) return "#0A84FF";
    if (g > r + 30 && g > b + 30) return "#30D158";
    return "#FFFFFF";
  } else {
    if (r > g + 40 && r > b + 40) return "#D70015";
    if (b > r + 30 && b > g + 30) return "#0040DD";
    if (g > r + 30 && g > b + 30) return "#1E7E34";
    return "#111111";
  }
}

function paintableColors(paints: Paint[] | undefined, fallback?: string): string[] | undefined {
  if (!paints || paints.length === 0) return fallback ? [fallback] : undefined;
  for (let i = paints.length - 1; i >= 0; i--) {
    const paint = paints[i];
    if (!paint || paint.enabled === false) continue;
    if (paint.type === "image" || paint.type === "pattern" || paint.type === "shader") return undefined;
    const opacity = typeof paint.opacity === "number" ? paint.opacity : 1;
    const colors = paint.type === "solid" ? [paint.color] : getGradientStops(paint).map((s) => s.color);
    const painted = colors.filter((c) => (parseColorAlpha(c).alphaPct / 100) * opacity >= 0.5);
    if (painted.length > 0) return painted;
  }
  return undefined;
}

function canvasBackdropColor(background: unknown): string[] | undefined {
  return paintableColors(background ? ([background as Paint] as Paint[]) : [], "#FFFFFF");
}

const rawOf = (el: DesignElement): Record<string, unknown> => el as unknown as Record<string, unknown>;

const EDGE = 0.5;

const BOX_PAINTERS: ReadonlySet<string> = new Set([
  "frame",
  "component",
  "componentSet",
  "boolean",
  "instance",
  "rect",
  "ellipse",
  "polygon",
  "star",
  "video",
  "html"
]);

const numOf = (value: unknown, fallback = 0): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

type PlacedBox = { x: number; y: number; w: number; h: number };

function layoutBoxes(roots: DesignElement[]): Map<string, PlacedBox> {
  const boxes = new Map<string, PlacedBox>();
  const collect = (els: DesignElement[] | undefined) => {
    for (const el of els ?? []) {
      const any = rawOf(el);
      boxes.set(el.id, { x: numOf(any.x), y: numOf(any.y), w: numOf(any.width), h: numOf(any.height) });
      collect(any.children as DesignElement[] | undefined);
    }
  };
  try {
    collect(relayoutDocumentTree(roots));
  } catch {
    collect(roots);
  }
  return boxes;
}

const boxOf = (el: DesignElement, boxes: Map<string, PlacedBox>): PlacedBox => {
  const placed = boxes.get(el.id);
  if (placed) return placed;
  const any = rawOf(el);
  return { x: numOf(any.x), y: numOf(any.y), w: numOf(any.width), h: numOf(any.height) };
};

interface PainterSummary {
  box: PlacedBox;
  colors: string[] | null;
  blocks: boolean;
}

function boxCovers(o: PlacedBox, i: PlacedBox): boolean {
  if (o.w <= EDGE || o.h <= EDGE) return false;
  return (
    o.x <= i.x + EDGE &&
    o.y <= i.y + EDGE &&
    o.x + o.w >= i.x + i.w - EDGE &&
    o.y + o.h >= i.y + i.h - EDGE
  );
}

function boxesIntersect(p: PlacedBox, q: PlacedBox): boolean {
  return p.x < q.x + q.w && p.x + p.w > q.x && p.y < q.y + q.h && p.y + p.h > q.y;
}

function summarizePainter(el: DesignElement, boxes: Map<string, PlacedBox>): PainterSummary | null {
  const any = rawOf(el);
  if (any.visible === false) return null;
  if (!BOX_PAINTERS.has(String(any.type ?? ""))) return null;
  const fills = (Array.isArray(any.fills) ? (any.fills as Paint[]) : []).filter((p) => p && p.enabled !== false);
  if (fills.length === 0) return null;
  const colors = paintableColors(fills) ?? null;
  const effects = Array.isArray(any.effects) ? (any.effects as { type?: string; enabled?: boolean }[]) : [];
  const blocks =
    (typeof any.opacity === "number" && any.opacity < 0.5) ||
    (typeof any.blendMode === "string" && any.blendMode !== "normal") ||
    Boolean(any.adjust || any.filter) ||
    effects.some(
      (e) => e?.enabled !== false && (e.type === "layer-blur" || e.type === "backdrop-blur" || e.type === "liquid-glass")
    );
  return { box: boxOf(el, boxes), colors, blocks };
}

function backdropOver(
  painters: readonly PainterSummary[],
  target: DesignElement,
  inherited: string[] | null,
  boxes: Map<string, PlacedBox>
): string[] | null {
  if (painters.length === 0) return inherited;
  const targetBox = boxOf(target, boxes);
  for (let i = painters.length - 1; i >= 0; i--) {
    const p = painters[i];
    if (!boxCovers(p.box, targetBox)) {
      if (p.colors === null && boxesIntersect(p.box, targetBox)) return null;
      continue;
    }
    if (p.blocks) return null;
    return p.colors;
  }
  return inherited;
}

function checkInvisibleText(el: DesignElement, backdrop: string[] | null, out: CompileDiagnostic[]) {
  if (el.type !== "text" || !backdrop) return;
  const firstSpanColor = el.spans?.find((s) => s.text.length > 0 && s.style?.color)?.style?.color;
  const ink = firstSpanColor ? [firstSpanColor] : paintableColors(el.fills, el.style?.color ?? "#000000");
  if (!ink) return;
  const gradient = backdrop.length > 1;
  let worst: { ink: string; surface: string; ratio: number; best: number } | null = null;
  for (const rawInk of ink) {
    const { hex6, alphaPct } = parseColorAlpha(rawInk);
    if (alphaPct === 0) continue;
    let lowest = Number.POSITIVE_INFINITY;
    let at = "";
    let highest = 0;
    for (const rawSurface of backdrop) {
      const surface = parseColorAlpha(rawSurface).hex6;
      const ratio = contrastRatio(hex6, surface);
      if (ratio < lowest) {
        lowest = ratio;
        at = surface;
      }
      if (ratio > highest) highest = ratio;
    }
    if (highest >= 3.0) continue;
    if (!worst || lowest < worst.ratio) worst = { ink: hex6, surface: at, ratio: lowest, best: highest };
  }
  if (!worst) return;
  const hasGlow = (el.effects ?? []).some((ef) => ef && ef.enabled !== false && ef.type === "drop-shadow" && (ef.blur ?? 0) > 0);
  const verdict = hasGlow ? "backdrop estimate ignores text glow/shadow" : "below readable 3:1; will not read";
  out.push({
    level: "info",
    code: "low-contrast",
    message: gradient
      ? `Text "${el.name || el.id}" contrast ratio is ${worst.best.toFixed(1)}:1 at best across the backdrop gradient (${worst.ratio.toFixed(1)}:1 at ${worst.surface.toUpperCase()}; ${verdict}).`
      : `Text "${el.name || el.id}" contrast ratio is ${worst.ratio.toFixed(1)}:1 against backdrop ${worst.surface.toUpperCase()} (${verdict}).${hasGlow ? "" : ` Recommended readable color: ${suggestAccessibleColor(worst.ink, worst.surface)}.`}`,
    elementId: el.id
  });
}

function estimateTextBlock(el: TextElement): { lines: number; maxLineWidth: number; lineH: number } {
  const fontSize = el.style?.fontSize || DEFAULT_FONT_SIZE;
  const lineH = resolveDynamicLineHeight(
    maxFontSizeOf({ ...el.style, fontFamily: el.style?.fontFamily ?? "", fontSize }, el.spans),
    el.style?.lineHeight
  );
  const boxW = typeof el.width === "number" && el.width > 0 ? el.width : 0;
  let lines = 0;
  let maxLineWidth = 0;
  for (const line of (el.content ?? "").split("\n")) {
    const width = estimatedTextWidth(line, fontSize);
    if (width > maxLineWidth) maxLineWidth = width;
    lines += boxW > 0 ? Math.max(1, Math.ceil(width / boxW)) : 1;
  }
  return { lines, maxLineWidth, lineH };
}

function inkRectOf(el: TextElement): { x: number; y: number; width: number; height: number } {
  const x = typeof el.x === "number" ? el.x : 0;
  const y = typeof el.y === "number" ? el.y : 0;
  const boxW = typeof el.width === "number" && el.width > 0 ? el.width : 0;
  const boxH = typeof el.height === "number" && el.height > 0 ? el.height : 0;
  const { lines, maxLineWidth, lineH } = estimateTextBlock(el);

  const measured = el.sizing?.height === "fit-content";
  const inkH = measured ? boxH : boxH > 0 ? Math.min(boxH, Math.max(1, lines * lineH)) : Math.max(1, lines * lineH);
  const slack = Math.max(0, boxH - inkH);
  const alignY = el.style?.verticalAlign;
  const top = y + (alignY === "middle" ? slack / 2 : alignY === "bottom" ? slack : 0);

  const advance = Math.max(1, maxLineWidth);
  const wraps = lines > 1 || (boxW > 0 && advance > boxW);
  const inkW = wraps && boxW > 0 ? boxW : boxW > 0 ? Math.min(boxW, advance) : advance;
  const alignX = el.style?.align;
  const left = boxW > 0
    ? x + (alignX === "center" ? (boxW - inkW) / 2 : alignX === "right" ? boxW - inkW : 0)
    : x;

  return { x: left, y: top, width: inkW, height: inkH };
}

function checkOverlappingTextChildren(
  parent: ContainerElement,
  out: CompileDiagnostic[],
  inMaster: boolean,
  overlapAllowed: boolean
) {
  const isAutoLayout = layoutOf(parent)?.mode === "flex" || layoutOf(parent)?.mode === "grid";
  if (isAutoLayout) return;
  if (overlapAllowed) return;
  const children = parent.children ?? [];
  const textChildren = children.filter((c): c is TextElement => c.type === "text" && c.visible !== false);
  if (textChildren.length < 2) return;

  const boxes = textChildren.map((t) => ({ el: t, ...inkRectOf(t) }));

  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (a.el.sizing?.height === "fit-content" || b.el.sizing?.height === "fit-content") continue;
      const interX = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
      const interY = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
      const interArea = interX * interY;
      const minArea = Math.min(a.width * a.height, b.width * b.height);
      if (minArea <= 0 || interArea <= 0) continue;
      if (interArea / minArea >= 0.98) continue;
      if (interArea / minArea <= 0.25) continue;
      out.push({
        level: inMaster ? "info" : "warning",
        message: `Text elements "${a.el.name || a.el.id}" and "${b.el.name || b.el.id}" visually overlap in plain frame "${parent.name || parent.id}" (~${Math.round((interArea / minArea) * 100)}% of the smaller text block); their glyphs land on top of each other unless the composition wants that`,
        elementId: b.el.id,
        hint: `if the layering is deliberate, set overlap: "allowed" on "${parent.name || parent.id}"; otherwise wrap them in a stack (display: "flex", "flex-direction": "column") or move one`
      });
    }
  }
}

function walkSiblings(
  siblings: DesignElement[],
  parent: ContainerElement | null,
  out: CompileDiagnostic[],
  backdrop: string[] | null,
  boxes: Map<string, PlacedBox>,
  inMaster = false,
  visual = true,
  overlapAllowed = false,
  masters?: ReadonlyMap<string, ComponentElement>
) {
  const painters: PainterSummary[] = [];
  for (let i = 0; i < siblings.length; i++) {
    const el = siblings[i];
    const elBackdrop =
      visual && (el.type === "text" || isContainer(el))
        ? backdropOver(painters, el, backdrop, boxes)
        : null;
    walk(el, parent, out, elBackdrop, boxes, inMaster, visual, overlapAllowed, masters);
    if (visual) {
      const painter = summarizePainter(el, boxes);
      if (painter) painters.push(painter);
    }
  }
}

function walk(
  el: DesignElement,
  parent: ContainerElement | null,
  out: CompileDiagnostic[],
  backdrop: string[] | null = null,
  boxes: Map<string, PlacedBox> = new Map(),
  inMaster = false,
  visual = true,
  overlapAllowed = false,
  masters?: ReadonlyMap<string, ComponentElement>
) {
  if (parent && parent.type !== "boolean" && parent.width > 0 && parent.height > 0 && el.width > 0 && el.height > 0) {
    const isAutoLayout = layoutOf(parent)?.mode === "flex" || layoutOf(parent)?.mode === "grid";
    if (!isAutoLayout) {
      const outsideX = el.x + el.width <= 0.5 || el.x >= parent.width - 0.5;
      const outsideY = el.y + el.height <= 0.5 || el.y >= parent.height - 0.5;
      if (outsideX || outsideY) {
        const overflow = overflowAxes(parent);
        const scrolledOut = (outsideX && overflow.x === "auto") || (outsideY && overflow.y === "auto");
        if (!scrolledOut) {
          const parentClips = overflow.x !== "visible" || overflow.y !== "visible";
          const parentAllowsOverlap = overlapAllowed || (parent as unknown as { overlap?: string }).overlap === "allowed";
          out.push({
            level: parentClips || parentAllowsOverlap ? "info" : "warning",
            message: `Element "${el.name || el.id}" lies entirely outside its parent frame "${parent.name || parent.id}"`,
            elementId: el.id
          });
        }
      }
    }
  }
  const overlapAllowedHere = overlapAllowed || (el as unknown as { overlap?: string }).overlap === "allowed";
  checkElement(el, parent, out, inMaster, visual);
  if (visual) checkInvisibleText(el, backdrop, out);
  if (el.type === "instance" && visual && masters) {
    const instance = el as InstanceElement;
    const master = instance.componentId ? masters.get(instance.componentId) : undefined;
    if (master) {
      const resolved = resolveInstanceContent(instance, master);
      if (resolved.children.length > 0) {
        const synthetic = {
          ...master,
          id: instance.id,
          name: instance.name ?? master.name,
          type: "frame",
          x: instance.x,
          y: instance.y,
          width: resolved.width,
          height: resolved.height,
          sizing: instance.sizing ?? master.sizing,
          ...(instance.overflow !== undefined ? { overflow: instance.overflow } : {}),
          children: resolved.children
        } as unknown as ContainerElement;
        checkOverlappingTextChildren(synthetic, out, false, overlapAllowedHere);
        walkSiblings(resolved.children, synthetic, out, null, boxes, false, visual, overlapAllowedHere, masters);
      }
    }
  }
  if (el.type === "boolean") {
    if (compileBooleanElement(el).isEmpty) {
      out.push({
        level: "info",
        message: `Boolean "${el.name || el.id}" evaluates to an empty shape`,
        elementId: el.id
      });
    }
    for (const child of el.children ?? []) {
      walk(child, el, out, null, boxes, inMaster, false, overlapAllowedHere, masters);
    }
    return;
  }
  if (isContainer(el)) {
    if (visual) checkOverlappingTextChildren(el, out, inMaster || el.type === "component" || el.type === "componentSet", overlapAllowedHere);
    const hasFills = (el.fills ?? []).some((f) => f && f.enabled !== false);
    const own = paintableColors(el.fills);
    const hasBackdropBlur = (el.effects ?? []).some(
      (e) => (e?.type === "backdrop-blur" || e?.type === "liquid-glass") && e?.enabled !== false
    );
    const nextBackdrop = (hasFills && !own) || hasBackdropBlur ? null : (own ?? backdrop);
    walkSiblings(el.children ?? [], el, out, nextBackdrop, boxes, inMaster || el.type === "component" || el.type === "componentSet", visual, overlapAllowedHere, masters);
  }
}


function nestedMasterIds(comp: ComponentElement): string[] {
  const out: string[] = [];
  const walk = (els: DesignElement[] | undefined) => {
    for (const el of els ?? []) {
      if (el.type === "instance") {
        const cid = (el as { componentId?: string }).componentId;
        if (cid) out.push(cid);
        continue;
      }
      if (isContainer(el)) {
        walk(el.children);
      }
    }
  };
  walk(comp.children);
  return out;
}

function reachesItself(
  startId: string,
  components: Map<string, ComponentElement>,
  safe: Set<string>,
  depsCache: Map<string, string[]>
): boolean {
  const path = new Set<string>();
  const walk = (id: string): boolean => {
    if (safe.has(id)) return false;
    if (path.has(id)) return true;
    const comp = components.get(id);
    if (!comp) return false;
    path.add(id);
    let deps = depsCache.get(id);
    if (!deps) {
      deps = nestedMasterIds(comp);
      depsCache.set(id, deps);
    }
    for (const next of deps) {
      if (walk(next)) {
        path.delete(id);
        return true;
      }
    }
    path.delete(id);
    safe.add(id);
    return false;
  };
  return walk(startId);
}

export function validateDocument(
  input: DesignDocument,
  options: { skipVisualPages?: ReadonlySet<string> } = {}
): CompileDiagnostic[] {
  const skipVisual = options.skipVisualPages ?? new Set<string>();
  const doc = adoptTopLevelElements(input);
  const out: CompileDiagnostic[] = [];

  const componentById = new Map<string, ComponentElement>();
  const nodeById = new Map<string, DesignElement>();
  const instances: DesignElement[] = [];
  const collectRefs = (els: DesignElement[] | undefined) => {
    for (const el of els ?? []) {
      if (!nodeById.has(el.id)) nodeById.set(el.id, el);
      if (el.type === "component") componentById.set(el.id, el);
      if (el.type === "instance") instances.push(el);
      if (isContainer(el)) {
        collectRefs(el.children);
      }
    }
  };
  for (const page of doc.pages && doc.pages.length > 0 ? doc.pages : [{ children: getActivePage(doc).children }]) {
    collectRefs(page.children as DesignElement[] | undefined);
  }
  for (const inst of instances) {
    const componentId = (inst as { componentId?: string }).componentId;
    if (!componentId || componentById.has(componentId)) continue;
    const shadow = nodeById.get(componentId);
    out.push({
      level: "error",
      message: shadow
        ? `Instance "${inst.name || inst.id}" points at "${componentId}", which exists but is a ${shadow.type} node — only type:"component" counts as a master, so this instance renders as a dashed empty box. Give that node type:"component" (what make-component does), or repoint the instance`
        : `Instance "${inst.name || inst.id}" points at component "${componentId}", which is not in this document — it renders as an empty placeholder until it is repointed or deleted`,
      elementId: inst.id
    });
  }

  for (const inst of instances) {
    const instance = inst as InstanceElement;
    const master = componentById.get(instance.componentId);
    if (!master) continue;
    const hugs = (axis: "width" | "height") => {
      const mode = instance.sizing?.[axis] ?? master.sizing?.[axis];
      return mode === "fit-content" || mode === "max-content";
    };
    const collapsed = (["width", "height"] as const).filter(
      (axis) => instance[axis] <= 0 && master[axis] > 0 && !hugs(axis)
    );
    if (collapsed.length === 0) continue;
    out.push({
      level: "warning",
      message: `Instance "${instance.name || instance.id}" has a ${instance.width}×${instance.height} box while master "${master.name || master.id}" is ${master.width}×${master.height}. An omitted width/height inherits the master's box; this explicit 0 is kept. Set the axis you want, or use sizeOverride for a deliberately different size`,
      elementId: instance.id
    });
  }

  const emptyMasterInstances = new Map<string, number>();
  for (const inst of instances) {
    const instance = inst as InstanceElement;
    if ((instance.overrides ?? []).length === 0) continue;
    const master = componentById.get(instance.componentId);
    if (!master || (master.children ?? []).length > 0) continue;
    emptyMasterInstances.set(master.id, (emptyMasterInstances.get(master.id) ?? 0) + 1);
  }
  for (const [masterId, count] of emptyMasterInstances) {
    const master = componentById.get(masterId);
    if (!master) continue;
    out.push({
      level: "warning",
      message: `Master "${master.name || master.id}" has no child nodes — ${count} instance(s) carry overrides that cannot resolve. Add nodes to the master before overriding them.`,
      elementId: masterId
    });
  }

  for (const inst of instances) {
    const instance = inst as InstanceElement;
    const overrides = instance.overrides ?? [];
    if (overrides.length === 0) continue;
    const master = componentById.get(instance.componentId);
    if (!master || (master.children ?? []).length === 0) continue;
    const bad = overrides
      .map((override) => overrideProblem(master, override, doc))
      .filter((problem): problem is string => problem !== null);
    if (bad.length === 0) continue;
    out.push({
      level: "warning",
      message:
        `Instance "${instance.name || instance.id}" carries ${bad.length} override(s) that can never apply: ${bad.slice(0, 3).join("; ")}` +
        `${bad.length > 3 ? `; and ${bad.length - 3} more` : ""}. An override is not graded at paint time — it is skipped, and the master's value shows instead`,
      elementId: instance.id
    });
  }

  const safeComponents = new Set<string>();
  const depsCache = new Map<string, string[]>();
  for (const [id, comp] of componentById) {
    if (!reachesItself(id, componentById, safeComponents, depsCache)) continue;
    out.push({
      level: "warning",
      message: `Main component "${comp.name || id}" uses itself through nested instances — it paints down to the repeat and stops there, and nothing inside the loop is editable. Break it by pointing the nested instance at a different component.`,
      elementId: id
    });
  }

  for (const page of doc.pages && doc.pages.length > 0 ? doc.pages : []) {
    for (const set of flattenElements(page.children || [])) {
      if (set.type !== "componentSet") continue;
      for (const child of set.children || []) {
        if (child.type === "component") continue;
        out.push({
          level: "warning",
          message: `Component set "${set.name || set.id}" holds "${child.name || child.id}", a ${child.type} node. Only a type:"component" can be a variant — the other nodes sit inside the set and are never cloned into an instance, so they are invisible rather than wrong.`,
          elementId: child.id
        });
      }
    }
  }

  if (doc.pages && doc.pages.length > 0) {
    for (const page of doc.pages) {
      const pageBg = pageBackgroundOf(page, doc);
      if (pageBg && pageBg.type !== "solid") {
        out.push({
          level: "warning",
          message: `page.background type "${pageBg.type}" is not supported by the runtime and falls back to a dark solid; use "solid"`,
          elementId: undefined
        });
      }
      const children = page.children ?? [];
      walkSiblings(
        children,
        null,
        out,
        canvasBackdropColor(pageBg) ?? null,
        layoutBoxes(children),
        false,
        !skipVisual.has(page.id),
        false,
        componentById
      );
    }
  } else {
    const bg = doc.canvas?.background;
    if (bg && bg.type !== "solid") {
      out.push({
        level: "warning",
        message: `canvas.background type "${bg.type}" is not supported by the runtime and falls back to a dark solid; use "solid"`,
        elementId: undefined
      });
    }
    const children = getActivePage(doc).children ?? [];
    walkSiblings(children, null, out, canvasBackdropColor(doc.canvas?.background) ?? null, layoutBoxes(children), false, true, false, componentById);
  }

  for (const shader of doc.shaders ?? []) {
    if (shader.source.length > SHADER_SOURCE_MAX_BYTES) {
      out.push({
        level: "warning",
        message: `Shader "${shader.id}" source exceeds ${SHADER_SOURCE_MAX_BYTES} byte limit`
      });
    }
    if (!/vec4\s+shade\s*\(/.test(shader.source)) {
      out.push({
        level: "warning",
        message: `Shader "${shader.id}" is missing a "vec4 shade(vec2 uv)" entry point`
      });
    }
  }
  for (const el of nodeById.values()) {
    for (const paint of [...(el.fills ?? []), ...strokePaintsOf(el)]) {
      if (paint.type !== "shader") continue;
      if (!getShaderDef(paint.shader, doc.shaders)) {
        out.push({
          level: "warning",
          message: `Shader fill references unknown shader "${paint.shader}"; falling back to solid color`,
          elementId: el.id
        });
      }
    }
  }

  out.push(...validateTokenRefs(doc));
  out.push(...validateTextSpanShadows(doc));
  return out;
}
