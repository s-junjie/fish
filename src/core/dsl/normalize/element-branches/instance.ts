import { CSS_KEY_MAP } from "../../css-spelling";
import { OVERRIDABLE_PROPERTIES, OVERRIDABLE_PROPERTY_BY_ALIAS } from "../../constants";
import { normalizeInteractions } from "../../interactions";
import { canonicalKey } from "../shared";
import type { ComponentOverride, OverridableProperty } from "../../types";

const LEGACY_CSS_OVERRIDE_PROP: Readonly<Record<string, OverridableProperty>> = Object.fromEntries(
  Object.entries(CSS_KEY_MAP)
    .filter(([runtime, css]) => css !== "(flattened)" && (OVERRIDABLE_PROPERTIES as readonly string[]).includes(runtime))
    .map(([runtime, css]) => [css, runtime as OverridableProperty])
);

function overridePropertyOf(raw: string): OverridableProperty {
  return OVERRIDABLE_PROPERTY_BY_ALIAS.get(canonicalKey(raw)) ?? LEGACY_CSS_OVERRIDE_PROP[raw] ?? (raw as OverridableProperty);
}
import { asBoolean, asNumber, isPlainObject, normalizeOverflow, normalizeScrollOffset } from "../shared";
import { normalizeFillStack } from "../paint";
import { applyNormalizedBorderRadius, normalizeStrokes } from "../stroke";
import type { ElementBranch } from "./shared";

const INSTANCE_FILL_KEYS = ["fills", "background", "backgroundColor", "background-color", "background-image", "color"] as const;

const INSTANCE_STROKE_KEYS = [
  "strokes",
  "stroke",
  "strokeWidth",
  "stroke-width",
  "border",
  "borderColor",
  "border-color",
  "borderWidth",
  "border-width",
  "borderStyle",
  "border-style",
  "borderTop",
  "border-top",
  "borderRight",
  "border-right",
  "borderBottom",
  "border-bottom",
  "borderLeft",
  "border-left",
  "borderTopWidth",
  "border-top-width",
  "borderRightWidth",
  "border-right-width",
  "borderBottomWidth",
  "border-bottom-width",
  "borderLeftWidth",
  "border-left-width",
  "borderTopColor",
  "border-top-color",
  "borderRightColor",
  "border-right-color",
  "borderBottomColor",
  "border-bottom-color",
  "borderLeftColor",
  "border-left-color",
  "borderTopStyle",
  "border-top-style",
  "borderRightStyle",
  "border-right-style",
  "borderBottomStyle",
  "border-bottom-style",
  "borderLeftStyle",
  "border-left-style"
] as const;

export const normalizeInstance: ElementBranch = ({ el, base, sizing, path, repairs, box, authoredHooks }) => {
  const rawCompId = typeof el.componentId === "string" ? el.componentId.trim() : "";
  base.componentId = rawCompId.startsWith("#") ? rawCompId.slice(1) : rawCompId;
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
      const property = overridePropertyOf(rawProp);
      if (!(OVERRIDABLE_PROPERTIES as readonly string[]).includes(property)) {
        const iconHint =
          rawProp.toLowerCase() === "icon"
            ? ' (to swap icons per instance, put an icon component instance in the master and override "componentId")'
            : "";
        repairs.push({
          kind: "dropped-property",
          path: `${path}/overrides/${index}/property`,
          message: `override property ${JSON.stringify(ov.property)} on "${target}" is not one of ${OVERRIDABLE_PROPERTIES.length} overridable properties; dropped${iconHint}`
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
      if (property === "componentId" && typeof ov.value === "string" && ov.value.trim().startsWith("#")) {
        validOverrides.push({ ...(ov as unknown as ComponentOverride), property, value: ov.value.trim().slice(1) });
        return;
      }
      validOverrides.push({ ...(ov as unknown as ComponentOverride), property });
    });
    base.overrides = validOverrides;
  }

  if (INSTANCE_FILL_KEYS.some((key) => el[key] !== undefined)) {
    base.fills = normalizeFillStack(el, path, repairs, authoredHooks, box) || [];
  }
  if (INSTANCE_STROKE_KEYS.some((key) => el[key] !== undefined)) {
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
