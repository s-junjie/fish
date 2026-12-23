import { normalizeFillStack } from "../paint";
import { applyNormalizedBorderRadius, normalizeStrokes } from "../stroke";
import { normalizeCornerControls, type ElementBranch } from "./shared";

export const normalizeRect: ElementBranch = ({ el, base, sizing, path, repairs, box, authoredHooks }) => {
  const fills = normalizeFillStack(el, path, repairs, authoredHooks, box);
  if (fills !== undefined) {
    base.fills = fills;
  } else {
    base.fills = [{ type: "solid", color: "transparent" }];
    repairs.push({
      kind: "paint",
      path: `${path}/fills`,
      severity: "info",
      message: 'rect had no fill; defaulted to "transparent"'
    });
  }

  const strokes = normalizeStrokes(el, path, repairs);
  if (strokes) base.strokes = strokes;

  applyNormalizedBorderRadius(el, base, path, repairs, box);
  normalizeCornerControls(el, base, true);
};
