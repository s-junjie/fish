import { DesignElement, ElementType } from "../../core/dsl/types";
import { isSectionElement } from "../../core/geometry/tree-query";
import { measureText, TextMeasureSpec } from "../../core/geometry/text-measure";
import { CANVAS_CHROME_TEXT } from "./canvas-text";


const TITLE_MIN_ZOOM = 0.05;
const TITLE_FONT: TextMeasureSpec = {
  fontFamily: CANVAS_CHROME_TEXT,
  fontSize: 11,
  fontWeight: 400,
  lineHeight: 11,
  letterSpacing: 0
};
const ELLIPSIS = "…";
const TITLE_MIN_CHARS = 2;

const TITLE_MARK_PX: Partial<Record<ElementType, number>> = { component: 14, componentSet: 14 };
const TITLE_PREFIX_CHARS: Partial<Record<ElementType, number>> = { instance: 2 };

export const SECTION_LABEL_PAD = 6;

const TITLED_TYPES: ReadonlySet<ElementType> = new Set<ElementType>([
  "frame",
  "component",
  "componentSet",
  "instance"
]);

function charAdvance(): number {
  const sample = "00000000";
  return measureText(sample, TITLE_FONT, Infinity).width / sample.length;
}

export type FrameTitleName = (el: DesignElement) => string;

export function titleLabelWidth(text: string): number {
  return measureText(text, TITLE_FONT, Infinity).width;
}

export function resolveFrameTitles(
  list: readonly DesignElement[],
  zoom: number,
  nameOf: FrameTitleName
): Map<string, string> {
  const titles = new Map<string, string>();
  if (zoom < TITLE_MIN_ZOOM) return titles;

  const advance = charAdvance();
  for (const el of list) {
    if (el.visible === false || el.isMask || !TITLED_TYPES.has(el.type)) continue;
    const budget =
      Math.floor(
        (el.width * zoom - (TITLE_MARK_PX[el.type] ?? 0) - (isSectionElement(el) ? SECTION_LABEL_PAD * 2 : 0)) /
          advance
      ) - (TITLE_PREFIX_CHARS[el.type] ?? 0);
    if (budget < TITLE_MIN_CHARS) continue;
    const name = nameOf(el);
    titles.set(el.id, name.length <= budget ? name : name.slice(0, budget - 1) + ELLIPSIS);
  }
  return titles;
}
