import { DesignDocument, DesignElement, DesignStyle, DesignToken, Effect, EffectStyle, LayoutGuide, LayoutGuideStyle, Paint, PaintStack, PaintStyle, Stroke, StrokeStyle, StyleType, TextElement, TextStyle, TextStyleDeclaration, TextStyleDefinition } from "../dsl/types";
import { getActivePage, updateActivePageElements } from "../dsl/document-ops";
import { STYLE_BINDING_FIELDS } from "../dsl/constants";
import { topPaint } from "../dsl/paint-stack";
import { toTextStyleDeclaration, withTextStyleDeclaration } from "../dsl/text-style-declarations";
import { mapElements } from "../geometry/tree-ops";
import { relayoutDocumentTree } from "../layout/auto-layout";
import { createId } from "../id";
import {
  cascadeTokensIntoStyles,
  resolvePaintStylePaints,
  syncCanvasBackground,
  syncDualStorage,
  syncPaintTokens
} from "./style-sync";
import { getActiveNumberMode, getActiveTheme, getDocumentModes, getDocumentNumberModes } from "./mode-ops";
import { isTokenAliasRef, toTokenMap, tryColorTokenValue, tryNumberTokenValue } from "../dsl/token-value";
import { withLayoutGuides } from "../layout/layout-guides";
import { normalizeDesignDocument } from "../dsl/normalize";

export { syncDualStorage };

export function createStrokeStyle(
  name: string,
  strokes: Stroke[],
  description?: string
): StrokeStyle {
  return {
    id: createId("style_stroke"),
    name: name.trim() || "Untitled Stroke",
    styleType: "stroke",
    strokes: JSON.parse(JSON.stringify(strokes)),
    ...(description ? { description: description.trim() } : {})
  };
}

export function createPaintStyle(
  name: string,
  paints: PaintStack,
  description?: string
): PaintStyle {
  return {
    id: createId("style_paint"),
    name: name.trim() || "Untitled Color",
    styleType: "paint",
    paints: JSON.parse(JSON.stringify(paints)),
    ...(description ? { description: description.trim() } : {})
  };
}

export function createTextStyle(
  name: string,
  style: TextStyle | TextStyleDeclaration,
  description?: string
): TextStyleDefinition {
  const { declaration } = toTextStyleDeclaration(style as TextStyle);
  return {
    id: createId("style_text"),
    name: name.trim() || "Untitled Text",
    styleType: "text",
    style: declaration,
    ...(description ? { description: description.trim() } : {})
  };
}

export function createEffectStyle(
  name: string,
  effects: Effect[],
  description?: string
): EffectStyle {
  return {
    id: createId("style_effect"),
    name: name.trim() || "Untitled Effect",
    styleType: "effect",
    effects: JSON.parse(JSON.stringify(effects)),
    ...(description ? { description: description.trim() } : {})
  };
}

export function createLayoutGuideStyle(
  name: string,
  guides: LayoutGuide[],
  description?: string
): LayoutGuideStyle {
  return {
    id: createId("style_guide"),
    name: name.trim() || "Untitled Guide",
    styleType: "layoutGuide",
    guides: JSON.parse(JSON.stringify(guides)),
    ...(description ? { description: description.trim() } : {})
  };
}

export function bindLayoutGuideStyle(el: DesignElement, style: LayoutGuideStyle): DesignElement {
  return {
    ...el,
    layoutGuideStyleId: style.id,
    layoutGuides: JSON.parse(JSON.stringify(style.guides))
  } as DesignElement;
}

export function unbindLayoutGuideStyle(el: DesignElement): DesignElement {
  const next = { ...el } as Record<string, unknown>;
  delete next.layoutGuideStyleId;
  return next as unknown as DesignElement;
}

export function addStyleToDoc(doc: DesignDocument, style: DesignStyle): DesignDocument {
  const styles = doc.styles ? [...doc.styles, style] : [style];
  return {
    ...doc,
    styles
  };
}

export function normalizeStyleDraft(
  doc: DesignDocument,
  rawStyle: Record<string, unknown>
): { style?: DesignStyle; errors: string[]; notes: string[] } {
  const tempDoc = { ...doc, styles: [rawStyle], pages: [] };
  const normalized = normalizeDesignDocument(tempDoc);
  const styleRepairs = normalized.repairs.filter((r) => (r.path ?? "").includes("/styles"));
  const blocking = styleRepairs.filter((r) => r.severity !== "info");
  const style = normalized.document.styles?.[0];
  return {
    ...(style ? { style } : {}),
    errors: blocking.map((r) => r.message),
    notes: styleRepairs.filter((r) => r.severity === "info").map((r) => r.message)
  };
}

export function addTokenToDoc(doc: DesignDocument, token: DesignToken): DesignDocument {
  const tokens = doc.tokens ? [...doc.tokens, token] : [token];
  return { ...doc, tokens };
}

function syncDocument(
  doc: DesignDocument,
  styles: DesignStyle[],
  tokens: readonly DesignToken[],
  needsRelayout: boolean
): DesignDocument {
  const tables = { styles, tokens };
  const activeTheme = getActiveTheme(doc);
  const activeNumberMode = getActiveNumberMode(doc);

  const nextCanvas = syncCanvasBackground(doc.canvas, tokens, activeTheme);
  const updatePages = (doc.pages || []).map((page) => {
    const nextPageCanvas = syncCanvasBackground(page.canvas, tokens, activeTheme);
    const nextBg = syncPaintTokens(page.background, tokens, activeTheme);
    const nextBackdrop = syncPaintTokens(page.presentBackdrop, tokens, activeTheme);
    const children = page.children || [];
    let pageChanged = false;
    const updatedElements = children.map((el) => {
      const next = syncDualStorage(el, tables, activeTheme, activeNumberMode);
      if (next !== el) pageChanged = true;
      return next;
    });
    if (
      !pageChanged &&
      nextPageCanvas === page.canvas &&
      nextBg === page.background &&
      nextBackdrop === page.presentBackdrop
    ) {
      return page;
    }
    const finalElements = pageChanged && needsRelayout ? relayoutDocumentTree(updatedElements) : updatedElements;
    return {
      ...page,
      ...(nextBg !== undefined ? { background: nextBg } : {}),
      ...(nextBackdrop !== undefined ? { presentBackdrop: nextBackdrop } : {}),
      ...(nextPageCanvas !== undefined ? { canvas: nextPageCanvas } : {}),
      children: pageChanged ? finalElements : children
    };
  });

  return {
    ...doc,
    ...(nextCanvas !== undefined ? { canvas: nextCanvas } : {}),
    ...(doc.styles || styles.length ? { styles } : {}),
    ...(doc.tokens || tokens.length ? { tokens: tokens as DesignToken[] } : {}),
    pages: updatePages
  };
}

export function syncDocumentBindings(doc: DesignDocument): DesignDocument {
  return syncDocument(doc, doc.styles ?? [], doc.tokens ?? [], false);
}

export function updateStyleInDoc(doc: DesignDocument, updated: DesignStyle): DesignDocument {
  const rawStyles = (doc.styles || []).map((s) => (s.id === updated.id ? updated : s));
  const tokens = doc.tokens ?? [];
  const styles = cascadeTokensIntoStyles(rawStyles, tokens, getActiveTheme(doc), undefined, getActiveNumberMode(doc));
  const needsRelayout = updated.styleType === "text";
  return syncDocument(doc, styles, tokens, needsRelayout);
}

export function updateTokenInDoc(doc: DesignDocument, token: DesignToken): DesignDocument {
  const rawTokens = doc.tokens ?? [];
  const tokens = rawTokens.some((t) => t.id === token.id)
    ? rawTokens.map((t) => (t.id === token.id ? token : t))
    : [...rawTokens, token];
  const rawStyles = doc.styles ?? [];
  const styles = cascadeTokensIntoStyles(
    rawStyles,
    tokens,
    getActiveTheme(doc),
    token.id,
    getActiveNumberMode(doc)
  );
  const textMoved = styles.some((s, i) => s !== rawStyles[i] && s.styleType === "text");
  return syncDocument(doc, styles, tokens, token.type === "number" || textMoved);
}

export function previewStyleInDoc(
  doc: DesignDocument,
  style: DesignStyle,
  elementIds: readonly string[] = []
): DesignDocument {
  const tokens = doc.tokens ?? [];
  const resolved = cascadeTokensIntoStyles(
    [style],
    tokens,
    getActiveTheme(doc),
    undefined,
    getActiveNumberMode(doc)
  )[0];
  const exists = (doc.styles ?? []).some((s) => s.id === resolved.id);
  const withStyle = exists ? updateStyleInDoc(doc, resolved) : addStyleToDoc(doc, resolved);
  if (elementIds.length === 0) return withStyle;

  const ids = new Set(elementIds);
  const page = getActivePage(withStyle);
  const elements = mapElements(page.children ?? [], (el) =>
    ids.has(el.id) ? bindDraftStyle(el, resolved) : el
  );
  const laid = resolved.styleType === "text" ? relayoutDocumentTree(elements) : elements;
  return updateActivePageElements(withStyle, laid);
}

function bindDraftStyle(el: DesignElement, style: DesignStyle): DesignElement {
  switch (style.styleType) {
    case "paint":
      return bindFillStyle(el, style as PaintStyle);
    case "stroke":
      return bindCompositeStrokeStyle(el, style as StrokeStyle);
    case "effect":
      return bindEffectStyle(el, style as EffectStyle);
    case "text":
      return el.type === "text" ? bindTextStyle(el as TextElement, style as TextStyleDefinition) : el;
    case "layoutGuide":
      return (style.guides?.length ? withLayoutGuides(el, style.guides) : el) as DesignElement;
  }
}

export function removeStyleFromDoc(doc: DesignDocument, styleId: string): DesignDocument {
  const styles = (doc.styles || []).filter((s) => s.id !== styleId);

  const unbindMatching = (el: DesignElement): DesignElement => {
    let changed = false;
    let next = el;

    for (const field of STYLE_BINDING_FIELDS) {
      if ((el as unknown as Record<string, unknown>)[field] === styleId) {
        next = field === "layoutGuideStyleId" ? unbindLayoutGuideStyle(next) : unbindStyleId(next, field);
        changed = true;
      }
      if (field === "layoutGuideStyleId") continue;
      for (const stateKey of ["hover", "pressed"] as const) {
        const stateObj = (next as unknown as Record<string, unknown>)[stateKey] as Record<string, unknown> | undefined;
        if (!stateObj || stateObj[field] !== styleId) continue;
        const nextState = { ...stateObj };
        if ((next as unknown as Record<string, unknown>)[field]) nextState[field] = null;
        else delete nextState[field];
        next = { ...next, [stateKey]: nextState } as DesignElement;
        changed = true;
      }
    }

    return changed ? next : el;
  };

  const updatePages = (doc.pages || []).map((page) => {
    const updatedElements = mapElements(page.children || [], unbindMatching);
    return updatedElements !== page.children ? { ...page, children: updatedElements } : page;
  });

  return {
    ...doc,
    styles,
    pages: updatePages
  };
}

export function removeTokenFromDoc(doc: DesignDocument, tokenId: string): DesignDocument {
  const prevTokens = doc.tokens || [];
  const prevTokenMap = toTokenMap(prevTokens);
  const colorModes = getDocumentModes(doc);
  const numberModes = getDocumentNumberModes(doc);
  const baseColorMode = colorModes[0]?.id;
  const baseNumberMode = numberModes[0]?.id;

  const tokens = prevTokens
    .filter((t) => t.id !== tokenId)
    .map((t): DesignToken => {
      const baseRef = isTokenAliasRef(t.value) && t.value.ref === tokenId;
      const modeRef = t.modes
        ? Object.values(t.modes).some((v) => isTokenAliasRef(v) && v.ref === tokenId)
        : false;
      if (!baseRef && !modeRef) return t;

      if (t.type === "color") {
        const nextValue = baseRef
          ? (tryColorTokenValue(t, baseColorMode, prevTokenMap) ?? "#000000")
          : t.value;
        let nextModes = t.modes ? { ...t.modes } : undefined;
        if (modeRef && t.modes) {
          for (const [m, v] of Object.entries(t.modes)) {
            if (isTokenAliasRef(v) && v.ref === tokenId) {
              nextModes = { ...(nextModes ?? {}), [m]: tryColorTokenValue(t, m, prevTokenMap) ?? "#000000" };
            }
          }
        }
        if (baseRef) {
          for (const mode of colorModes) {
            if (mode.id === baseColorMode || (t.modes && mode.id in t.modes)) continue;
            const resolvedInMode = tryColorTokenValue(t, mode.id, prevTokenMap);
            if (resolvedInMode !== undefined && resolvedInMode !== nextValue) {
              nextModes = { ...(nextModes ?? {}), [mode.id]: resolvedInMode };
            }
          }
        }
        return { ...t, value: nextValue, ...(nextModes ? { modes: nextModes } : {}) };
      }

      const nextValue = baseRef
        ? (tryNumberTokenValue(t, baseNumberMode, prevTokenMap) ?? 0)
        : t.value;
      let nextModes = t.modes ? { ...t.modes } : undefined;
      if (modeRef && t.modes) {
        for (const [m, v] of Object.entries(t.modes)) {
          if (isTokenAliasRef(v) && v.ref === tokenId) {
            nextModes = { ...(nextModes ?? {}), [m]: tryNumberTokenValue(t, m, prevTokenMap) ?? 0 };
          }
        }
      }
      if (baseRef) {
        for (const mode of numberModes) {
          if (mode.id === baseNumberMode || (t.modes && mode.id in t.modes)) continue;
          const resolvedInMode = tryNumberTokenValue(t, mode.id, prevTokenMap);
          if (resolvedInMode !== undefined && resolvedInMode !== nextValue) {
            nextModes = { ...(nextModes ?? {}), [mode.id]: resolvedInMode };
          }
        }
      }
      return { ...t, value: nextValue, ...(nextModes ? { modes: nextModes } : {}) };
    });

  const stripBindings = (
    bindings: Record<string, string> | undefined
  ): Record<string, string> | undefined => {
    if (!bindings || !Object.values(bindings).includes(tokenId)) return bindings;
    const remaining: Record<string, string> = {};
    for (const [prop, boundId] of Object.entries(bindings)) {
      if (boundId !== tokenId) remaining[prop] = boundId;
    }
    return Object.keys(remaining).length > 0 ? remaining : undefined;
  };

  const paintWithoutTokenId = (paint: Paint): Paint => {
    if (!paint || typeof paint !== "object") return paint;
    const own = paint.tokenId === tokenId;
    const stops = "stops" in paint ? paint.stops : undefined;
    const boundStop = stops?.some((stop) => stop.tokenId === tokenId) ?? false;
    if (!own && !boundStop) return paint;
    const next: Paint = { ...paint };
    if (own) delete next.tokenId;
    if (boundStop && stops) {
      (next as { stops?: typeof stops }).stops = stops.map((stop) => {
        if (stop.tokenId !== tokenId) return stop;
        const { tokenId: _stopTokenId, ...rest } = stop;
        return rest;
      });
    }
    return next;
  };

  const effectWithoutTokenId = (ef: Effect): Effect => {
    const own = (ef as { tokenId?: string }).tokenId === tokenId;
    const nextBindings = stripBindings(ef.tokenBindings);
    if (!own && nextBindings === ef.tokenBindings) return ef;
    const nextEf: any = { ...ef, tokenBindings: nextBindings };
    if (own) delete nextEf.tokenId;
    return nextEf as Effect;
  };

  const strokeWithoutTokenId = (stroke: Stroke): Stroke => {
    const own = stroke.tokenId === tokenId;
    const nextPaint = stroke.paint ? paintWithoutTokenId(stroke.paint) : undefined;
    const painted = nextPaint !== stroke.paint;
    if (!own && !painted) return stroke;
    const next = { ...stroke };
    if (own) delete next.tokenId;
    if (painted) next.paint = nextPaint;
    return next;
  };

  const unbindMatching = (el: DesignElement): DesignElement => {
    let changed = false;
    let next = el;

    if (next.fills?.some((p) => paintWithoutTokenId(p) !== p)) {
      next = { ...next, fills: next.fills.map(paintWithoutTokenId) };
      changed = true;
    }
    if (next.strokes?.some((st) => strokeWithoutTokenId(st) !== st)) {
      next = { ...next, strokes: next.strokes.map(strokeWithoutTokenId) };
      changed = true;
    }
    if (next.effects?.some((ef) => (ef as { tokenId?: string }).tokenId === tokenId || stripBindings(ef.tokenBindings) !== ef.tokenBindings)) {
      next = { ...next, effects: next.effects.map(effectWithoutTokenId) };
      changed = true;
    }

    const layerBindings = stripBindings(next.tokenBindings);
    if (layerBindings !== next.tokenBindings) {
      next = { ...next, tokenBindings: layerBindings };
      changed = true;
    }

    if (next.type === "text" && (next as TextElement).style?.tokenBindings) {
      const text = next as TextElement;
      const nextBindings = stripBindings(text.style.tokenBindings);
      if (nextBindings !== text.style.tokenBindings) {
        next = { ...text, style: { ...text.style, tokenBindings: nextBindings } };
        changed = true;
      }
    }

    return changed ? next : el;
  };

  const styles = (doc.styles || []).map((s) => {
    if (s.styleType === "paint" && s.paints?.some((p) => paintWithoutTokenId(p) !== p)) {
      return { ...s, paints: s.paints.map(paintWithoutTokenId) };
    }
    if (s.styleType === "stroke" && s.strokes?.some((st) => strokeWithoutTokenId(st) !== st)) {
      return { ...s, strokes: s.strokes.map(strokeWithoutTokenId) };
    }
    if (s.styleType === "effect" && s.effects?.some((ef) => (ef as { tokenId?: string }).tokenId === tokenId || stripBindings(ef.tokenBindings) !== ef.tokenBindings)) {
      return { ...s, effects: s.effects.map(effectWithoutTokenId) };
    }
    if (s.styleType === "text") {
      let next: DesignStyle = s;
      if (s.style?.tokenBindings) {
        const nextBindings = stripBindings(s.style.tokenBindings);
        if (nextBindings !== s.style.tokenBindings) {
          next = { ...s, style: { ...s.style, tokenBindings: nextBindings } };
        }
      }
      return next;
    }
    return s;
  });

  const unbindCanvasBg = (canvas: DesignDocument["canvas"] | undefined) => {
    if (!canvas?.background) return canvas;
    const nextBg = paintWithoutTokenId(canvas.background);
    return nextBg !== canvas.background ? { ...canvas, background: nextBg } : canvas;
  };

  const nextCanvas = unbindCanvasBg(doc.canvas) ?? doc.canvas;
  const updatePages = (doc.pages || []).map((page) => {
    const nextPageCanvas = unbindCanvasBg(page.canvas);
    const nextBg = page.background ? paintWithoutTokenId(page.background) : page.background;
    const nextBackdrop = page.presentBackdrop ? paintWithoutTokenId(page.presentBackdrop) : page.presentBackdrop;
    const updatedElements = mapElements(page.children || [], unbindMatching);
    if (
      updatedElements === page.children &&
      nextPageCanvas === page.canvas &&
      nextBg === page.background &&
      nextBackdrop === page.presentBackdrop
    ) {
      return page;
    }
    return {
      ...page,
      ...(nextBg !== undefined ? { background: nextBg } : {}),
      ...(nextBackdrop !== undefined ? { presentBackdrop: nextBackdrop } : {}),
      ...(nextPageCanvas !== undefined ? { canvas: nextPageCanvas } : {}),
      children: updatedElements
    };
  });

  return {
    ...doc,
    ...(nextCanvas !== undefined ? { canvas: nextCanvas } : {}),
    tokens,
    styles,
    pages: updatePages
  };
}

export function bindFillStyle(el: DesignElement, style: PaintStyle, activeTheme?: string): DesignElement {
  return {
    ...el,
    fillStyleId: style.id,
    fills: JSON.parse(JSON.stringify(resolvePaintStylePaints(style)))
  };
}

type StyleIdKey = "fillStyleId" | "strokeStyleId" | "textStyleId" | "effectStyleId";

function unbindStyleId(el: DesignElement, key: StyleIdKey): DesignElement {
  const next = { ...el } as unknown as Record<string, unknown>;
  if (el.type === "instance") next[key] = null;
  else delete next[key];
  return next as unknown as DesignElement;
}

export function unbindFillStyle(el: DesignElement, style?: PaintStyle, activeTheme?: string): DesignElement {
  const next = unbindStyleId(el, "fillStyleId");
  if (style && style.paints) {
    return {
      ...next,
      fills: JSON.parse(JSON.stringify(resolvePaintStylePaints(style)))
    };
  }
  return next;
}

export function reorderStyles(
  styles: readonly DesignStyle[],
  styleType: StyleType,
  fromRow: number,
  insertBeforeRow: number
): DesignStyle[] {
  const group = styles.filter((s) => s.styleType === styleType);
  if (fromRow < 0 || fromRow >= group.length) return styles.slice();
  const [moved] = group.splice(fromRow, 1);
  const target = insertBeforeRow > fromRow ? insertBeforeRow - 1 : insertBeforeRow;
  group.splice(Math.max(0, Math.min(group.length, target)), 0, moved);
  let cursor = 0;
  return styles.map((s) => (s.styleType === styleType ? group[cursor++] : s));
}

export function bindTextStyle(el: TextElement, style: TextStyleDefinition): TextElement {
  return {
    ...el,
    textStyleId: style.id,
    style: withTextStyleDeclaration(el.style, style.style),
    ...(style.style.tokenBindings
      ? {
          tokenBindings: {
            ...(el.tokenBindings || {}),
            ...style.style.tokenBindings
          }
        }
      : {})
  };
}

export function unbindTextStyle(el: TextElement, style?: TextStyleDefinition): TextElement {
  const next = { ...el };
  delete next.textStyleId;
  if (style) {
    return {
      ...next,
      style: {
        ...(next.style || {}),
        ...style.style
      }
    };
  }
  return next;
}

export function bindEffectStyle(el: DesignElement, style: EffectStyle): DesignElement {
  return {
    ...el,
    effectStyleId: style.id,
    effects: JSON.parse(JSON.stringify(style.effects))
  };
}

export function unbindEffectStyle(el: DesignElement, style?: EffectStyle): DesignElement {
  const next = unbindStyleId(el, "effectStyleId");
  if (style?.effects) {
    return {
      ...next,
      effects: JSON.parse(JSON.stringify(style.effects))
    };
  }
  return next;
}

export function bindCompositeStrokeStyle(el: DesignElement, style: StrokeStyle): DesignElement {
  return {
    ...el,
    strokeStyleId: style.id,
    strokes: JSON.parse(JSON.stringify(style.strokes))
  };
}

export function unbindCompositeStrokeStyle(el: DesignElement, style?: StrokeStyle): DesignElement {
  const next = unbindStyleId(el, "strokeStyleId");
  if (style?.strokes) {
    return {
      ...next,
      strokes: JSON.parse(JSON.stringify(style.strokes))
    };
  }
  return next;
}
