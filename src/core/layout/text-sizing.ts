import { AutoLayoutFields, DesignElement, LetterSpacing, LineHeight, TextElement, TextStyle } from "../dsl/types";
import { layoutOf, isInFlow } from "../dsl/layout-flat";
import { resolveAxis } from "../geometry/resolve-axis";
import { measureText, TextMeasureSpec } from "../geometry/text-measure";
import { isContainer } from "../geometry/tree-ops";
import { clampAxis } from "./box";
import { textFontStatus } from "../fonts/font-status";

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function resolveDynamicLineHeight(fontSize: number, lineHeight?: LineHeight): number {
  if (lineHeight !== undefined) {
    if (typeof lineHeight === "number") return round2(fontSize * lineHeight);
    const px = Number.parseFloat(lineHeight);
    if (Number.isFinite(px) && px > 0) return round2(px);
  }

  if (fontSize >= 72) {
    return round2(fontSize * 1.12);
  } else if (fontSize >= 36) {
    return round2(fontSize * 1.25);
  } else {
    return round2(fontSize * 1.38);
  }
}

export function resolveLetterSpacing(fontSize: number, letterSpacing?: LetterSpacing): number {
  if (letterSpacing === undefined) return 0;
  if (typeof letterSpacing === "number") return letterSpacing;
  const value = Number.parseFloat(letterSpacing);
  if (!Number.isFinite(value)) return 0;
  return letterSpacing.endsWith("em") ? round2(fontSize * value) : value;
}

export function maxFontSizeOf(style: TextStyle, spans?: TextElement["spans"]): number {
  let max = style.fontSize;
  if (spans) {
    for (const span of spans) {
      if (span.style?.fontSize && span.style.fontSize > max) max = span.style.fontSize;
    }
  }
  return max;
}

export function textSpec(style: TextStyle, spans?: TextElement["spans"]): TextMeasureSpec {
  const maxFontSize = maxFontSizeOf(style, spans);
  return {
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    fontWeight: style.fontWeight ?? "normal",
    fontStyle: style.fontStyle === "italic" ? "italic" : undefined,
    textTransform: style.textTransform && style.textTransform !== "none" ? style.textTransform : undefined,
    lineHeight: resolveDynamicLineHeight(maxFontSize, style.lineHeight),
    letterSpacing: resolveLetterSpacing(style.fontSize, style.letterSpacing),
    maxLines: style.maxLines,
    spans: spans?.map((s) => ({
      text: s.text,
      style: s.style ? {
        fontFamily: s.style.fontFamily,
        fontSize: s.style.fontSize,
        fontWeight: s.style.fontWeight,
        fontStyle: s.style.fontStyle,
        letterSpacing:
          s.style.letterSpacing !== undefined
            ? resolveLetterSpacing(s.style.fontSize ?? style.fontSize, s.style.letterSpacing)
            : undefined
      } : undefined
    }))
  };
}

export function textSizingIsFrozen(el: TextElement): boolean {
  if (el.onPath?.pathId) return false;
  if (!(el.width > 0 && el.height > 0)) return false;
  if (!textFontStatus(el)) return false;
  return resolveAxis(el, null, "width") !== "fixed" || resolveAxis(el, null, "height") !== "fixed";
}

export function resolveTextSizing(textEl: TextElement, availableWidth: number | null): TextElement {
  if (textSizingIsFrozen(textEl)) return textEl;
  const widthMode = resolveAxis(textEl, null, "width");
  const heightMode = resolveAxis(textEl, null, "height");
  if (widthMode === "fixed" && heightMode === "fixed") return textEl;

  const spec = textSpec(textEl.style, textEl.spans);
  const declaredMax = textEl.sizing?.maxWidth;
  const wrapLimit = Math.min(
    availableWidth ?? Infinity,
    typeof declaredMax === "number" && Number.isFinite(declaredMax) ? declaredMax : Infinity
  );
  let width = textEl.width;
  if (widthMode === "max-content") {
    width = measureText(textEl.content, spec, Infinity).width;
  } else if (widthMode === "fit-content") {
    width = measureText(textEl.content, spec, wrapLimit).width;
  }
  width = clampAxis(textEl, "width", width);
  const height = clampAxis(
    textEl,
    "height",
    heightMode === "fit-content"
      ? measureText(textEl.content, spec, width).height
      : textEl.height
  );

  return width === textEl.width && height === textEl.height ? textEl : { ...textEl, width, height };
}

export function resolveElementSizing(el: DesignElement): DesignElement {
  return el.type === "text" ? resolveTextSizing(el, null) : el;
}

export function measureTextBlockHeight(el: TextElement, content: string): number {
  const { maxLines: _ignored, ...spec } = textSpec(el.style, el.spans);
  return measureText(content, spec, Math.max(1, el.width)).height;
}

export function textPaintsOneLine(el: TextElement): boolean {
  if (el.onPath?.pathId) return false;
  const spec = textSpec(el.style, el.spans);
  return measureText(el.content, spec, Math.max(1, el.width)).lines === 1;
}

export function syncTextSizing(elements: DesignElement[]): DesignElement[] {
  return syncTextList(elements, false);
}

function syncTextList(elements: DesignElement[], insideLayout: boolean): DesignElement[] {
  let changed = false;
  const next = elements.map((el) => {
    if (el.type === "text") {
      if (insideLayout && isInFlow(el)) return el;
      let resolved = resolveElementSizing(el);
      if (resolved !== el) {
        const c = resolved.constraints;
        if (c) {
          let x = resolved.x;
          let y = resolved.y;
          if (resolved.width !== el.width) {
            if (c.horizontal === "right") x = round2(x + (el.width - resolved.width));
            else if (c.horizontal === "center") x = round2(x + (el.width - resolved.width) / 2);
          }
          if (resolved.height !== el.height) {
            if (c.vertical === "bottom") y = round2(y + (el.height - resolved.height));
            else if (c.vertical === "center") y = round2(y + (el.height - resolved.height) / 2);
          }
          if (x !== resolved.x || y !== resolved.y) resolved = { ...resolved, x, y };
        }
        changed = true;
      }
      return resolved;
    }
    if (isContainer(el) && el.children?.length) {
      const children = syncTextList(el.children, Boolean(layoutOf(el as AutoLayoutFields)));
      if (children !== el.children) {
        changed = true;
        return { ...el, children };
      }
    }
    return el;
  });
  return changed ? next : elements;
}
