import { DesignElement, TextElement } from "../dsl/types";
import { isInFlow } from "../dsl/layout-flat";
import { baselineOffsetOf, measureText } from "../geometry/text-measure";
import { isContainer } from "../geometry/tree-ops";
import { maxFontSizeOf, resolveDynamicLineHeight, textSpec } from "./text-sizing";

export function firstBaselineOffset(el: DesignElement, box: { width: number; height: number }): number {
  if (el.type === "text") return textBaselineOffset(el, box);
  if (isContainer(el) && el.children?.length) {
    const first = el.children.find(isInFlow);
    if (first) return first.y + firstBaselineOffset(first, { width: first.width, height: first.height });
  }
  return box.height;
}

function textBaselineOffset(el: TextElement, box: { width: number; height: number }): number {
  if (el.onPath?.pathId) return box.height;
  const style = el.style ?? {};
  const spec = textSpec(style, el.spans);
  const block = measureText(el.content ?? "", spec, Math.max(1, box.width)).height;
  const slack = Math.max(0, box.height - block);
  const vert = style.verticalAlign;
  const shift = vert === "middle" ? slack / 2 : vert === "bottom" ? slack : 0;
  const size = maxFontSizeOf(style, el.spans);
  return shift + baselineOffsetOf({ ...spec, fontSize: size, lineHeight: resolveDynamicLineHeight(size, style.lineHeight) });
}
