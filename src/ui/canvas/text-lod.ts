import type { TextElement } from "../../core/dsl/types";

export const MIN_TEXT_FONT_SCREEN_PX = 3.5;
export const MIN_TEXT_GREEK_SCREEN_PX = 1.5;
export const MIN_TEXT_GREEK_WIDTH_PX = 2;

export type TextLodMode = "full" | "greek" | "hidden";

export function textMaxFontSize(el: TextElement): number {
  let maxFontSize = el.style?.fontSize || 24;
  if (el.spans && el.spans.length > 0) {
    for (const s of el.spans) {
      if (s.style?.fontSize && s.style.fontSize > maxFontSize) {
        maxFontSize = s.style.fontSize;
      }
    }
  }
  return maxFontSize;
}

export function textLodMode(el: TextElement, zoom: number): TextLodMode {
  if (!(zoom > 0)) return "full";
  if (textMaxFontSize(el) * zoom >= MIN_TEXT_FONT_SCREEN_PX) return "full";
  if (el.height * zoom >= MIN_TEXT_GREEK_SCREEN_PX && el.width * zoom >= MIN_TEXT_GREEK_WIDTH_PX) {
    return "greek";
  }
  return "hidden";
}
