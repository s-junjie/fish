import { asNumber } from "../shared";
import { normalizeCornerControls, paintClosedShape, type ElementBranch } from "./shared";

export const normalizePolygon: ElementBranch = ({ el, base, path, repairs, box, authoredHooks }) => {
  const sides = Math.round(asNumber(el.sides) ?? 5);
  base.sides = Math.min(24, Math.max(3, Number.isFinite(sides) ? sides : 5));
  normalizeCornerControls(el, base, false);
  paintClosedShape(el, base, path, repairs, "polygon", authoredHooks, box);
};

export const normalizeStar: ElementBranch = ({ el, base, path, repairs, box, authoredHooks }) => {
  const points = Math.round(asNumber(el.points) ?? 5);
  base.points = Math.min(24, Math.max(3, Number.isFinite(points) ? points : 5));

  const innerRadius = asNumber(el.innerRadius);
  if (innerRadius !== undefined) base.innerRadius = Math.min(0.99, Math.max(0, innerRadius));
  normalizeCornerControls(el, base, false);

  paintClosedShape(el, base, path, repairs, "star", authoredHooks, box);
};
