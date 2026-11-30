import { CSS_KEY_MAP } from "../../css-spelling";
import { OVERRIDABLE_PROPERTIES } from "../../constants";
import { normalizeInteractions } from "../../interactions";
import type { ComponentOverride, OverridableProperty } from "../../types";

const CSS_TO_OVERRIDE_PROP: Readonly<Record<string, OverridableProperty>> = Object.fromEntries(
  Object.entries(CSS_KEY_MAP)
    .filter(([, css]) => css !== "(flattened)")
    .map(([runtime, css]) => [css, runtime as OverridableProperty])
);
import { asBoolean, asNumber, isPlainObject, normalizeOverflow, normalizeScrollOffset } from "../shared";
import { normalizeFillStack } from "../paint";
import { applyNormalizedBorderRadius, normalizeStrokes } from "../stroke";
import type { ElementBranch } from "./shared";

export const normalizeInstance: ElementBranch = ({ el, base, sizing, path, repairs, box, authoredHooks }) => {
  base.componentId = typeof el.componentId === "string" ? el.componentId : "";
  if (Array.isArray(el.overrides)) {
    const validOverrides: ComponentOverride[] = [];
    el.overrides.forEach((ov: any, index: number) => {
      const target = typeof ov?.targetId === "string" ? ov.targetId : null;
      if (!isPlainObject(ov) || target === null) {
        repairs.push({
          kind: "dropped-property",
          path: `${path}/overrides/${index}`,
          message: `override ${JSON.stringify(ov)} has no targetId; dropped`
        });
        return;
      }
      const rawProp = String(ov.property);
      const property = (CSS_TO_OVERRIDE_PROP[rawProp] ?? rawProp) as OverridableProperty;
      if (!(OVERRIDABLE_PROPERTIES as readonly string[]).includes(property)) {
        repairs.push({
          kind: "dropped-property",
          path: `${path}/overrides/${index}/property`,
          message: `override property ${JSON.stringify(ov.property)} on "${target}" is not one of ${OVERRIDABLE_PROPERTIES.length} overridable properties; dropped`
        });
        return;
      }
      if (property === "interactions") {
        const normalized = normalizeInteractions(ov.value);
        for (const msg of normalized.repairs) {
          repairs.push({ kind: "element", path: `${path}/overrides/${index}/value`, message: msg });
        }
        validOverrides.push({ targetId: target, property: "interactions", value: normalized.interactions ?? [] });
        return;
      }
      validOverrides.push({ ...(ov as unknown as ComponentOverride), property });
    });
    base.overrides = validOverrides;
  }

  if (el.fills !== undefined) {
    base.fills = normalizeFillStack(el, path, repairs, authoredHooks) || [];
  }
  if (el.strokes !== undefined) {

    base.strokes = normalizeStrokes(el, path, repairs) || [];
  }

  if (Array.isArray(el.effects) && base.effects === undefined) base.effects = [];
  applyNormalizedBorderRadius(el, base, path, repairs, box);

  Object.assign(base, normalizeOverflow(el, path, repairs));
  const instSx = normalizeScrollOffset(el.scrollX ?? el["scroll-x"]);
  if (instSx !== undefined && instSx > 0) base.scrollX = instSx;
  const instSy = normalizeScrollOffset(el.scrollY ?? el["scroll-y"]);
  if (instSy !== undefined && instSy > 0) base.scrollY = instSy;

  if (asBoolean(el.sizeOverride) === true) base.sizeOverride = true;

  const scale = el.instanceScale;
  if (isPlainObject(scale)) {
    const x = asNumber((scale as Record<string, unknown>).x);
    const y = asNumber((scale as Record<string, unknown>).y);
    if (x !== undefined && y !== undefined && x > 0 && y > 0 && (x !== 1 || y !== 1)) {
      base.instanceScale = { x, y };
    }
  }

  if (el.layoutGuides !== undefined || el["layout-guides"] !== undefined) {
    repairs.push({
      kind: "layout",
      path: `${path}/layoutGuides`,
      message:
        "instance cannot carry layout guides: they belong to the master. Drawn on the master; not projected into instances yet."
    });
  }
};
