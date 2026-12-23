import type { DesignElement, SlideFrameSpec } from "../../types";
import { FLAT_LAYOUT_KEYS, flattenLayout } from "../../layout-flat";
import { asBoolean, isPlainObject, normalizeOverflow, normalizeScrollOffset } from "../shared";
import { normalizeFillStack } from "../paint";
import { normalizeLayoutGuides } from "../layout-guides";
import { applyNormalizedBorderRadius, normalizeStrokes } from "../stroke";
import { normalizeCornerControls, type ElementBranch } from "./shared";

export const normalizeContainer: ElementBranch = ({ el, base, sizing, path, repairs, type, ownLayout, normalizeChild, box, authoredHooks }) => {
  const strokes = normalizeStrokes(el, path, repairs);
  if (strokes) base.strokes = strokes;

  const rawChildren = Array.isArray(el.children) ? el.children : [];
  const children: DesignElement[] = [];
  rawChildren.forEach((child, childIndex) => {
    const normalized = normalizeChild(child, `${path}/children/${childIndex}`, childIndex);
    if (normalized) children.push(normalized);
  });
  base.children = children;

  const fills = normalizeFillStack(el, path, repairs, authoredHooks, box);
  if (fills && fills.length > 0) base.fills = fills;

  Object.assign(base, normalizeOverflow(el, path, repairs));

  if (type === "componentSet") {
    if (el.overlap !== undefined) {
      repairs.push({
        kind: "layout",
        path: `${path}/overlap`,
        message: 'type "componentSet" holds variants, not a composition — put "overlap": "allowed" on the variant that needs it'
      });
    }
  } else if (el.overlap === "allowed") {
    base.overlap = "allowed";
  } else if (el.overlap !== undefined) {
    repairs.push({
      kind: "layout",
      path: `${path}/overlap`,
      message: `overlap ${JSON.stringify(el.overlap)} is not a supported value; only "allowed" is read`
    });
  }
  const sx = normalizeScrollOffset(el.scrollX ?? el["scroll-x"]);
  if (sx !== undefined && sx > 0) base.scrollX = sx;
  const sy = normalizeScrollOffset(el.scrollY ?? el["scroll-y"]);
  if (sy !== undefined && sy > 0) base.scrollY = sy;

  applyNormalizedBorderRadius(el, base, path, repairs, box);

  if (type !== "componentSet") normalizeCornerControls(el, base, true);

  if (ownLayout) Object.assign(base, flattenLayout(ownLayout));

  if (type === "frame" && asBoolean(el.section) === true) {
    base.section = true;
    const dropped: string[] = [];
    for (const key of FLAT_LAYOUT_KEYS) {
      if (base[key] !== undefined) {
        delete base[key];
        dropped.push(key);
      }
    }
    if (dropped.length > 0) {
      repairs.push({
        kind: "layout",
        path: `${path}/${dropped[0]}`,
        message: 'a section groups hand-placed layers — it has no auto layout, so the layout keys were dropped'
      });
    }
    for (const key of ["overflow", "overflowX", "overflowY"] as const) {
      if (base[key] !== undefined) {
        delete base[key];
        repairs.push({
          kind: "layout",
          path: `${path}/${key}`,
          message: 'a section never clips its contents; the overflow keys were dropped'
        });
      }
    }
    if (base.slide !== undefined) {
      const slide = base.slide as SlideFrameSpec;
      const keepSkip = slide.skip === true;
      const hadMotion =
        slide.transition !== undefined ||
        slide.durationMs !== undefined ||
        slide.easing !== undefined ||
        slide.direction !== undefined;
      if (keepSkip) base.slide = { skip: true };
      else delete base.slide;
      if (hadMotion || !keepSkip) {
        repairs.push({
          kind: "layout",
          path: `${path}/slide`,
          message: 'a section is a named region, not a screen — it does not present, so the slide keys were dropped'
        });
      }
    }
  }

  if (type === "componentSet") {
    if (el.layoutGuides !== undefined || el["layout-guides"] !== undefined) {
      repairs.push({
        kind: "layout",
        path: `${path}/layoutGuides`,
        message:
          'type "componentSet" has no stable box — it is fitted to its variants on load — so layout guides cannot be stored on it. Put them on the variants.'
      });
    }
  } else {
    const guides = normalizeLayoutGuides(el, path, repairs);
    if (guides && guides.length > 0) base.layoutGuides = guides;
  }

  if (type === "componentSet") {
    if (asBoolean(el.collapsed) === true) base.collapsed = true;

    const rawTable = el.variantGroupProperties;
    if (isPlainObject(rawTable)) {
      const table: Record<string, string[]> = {};
      for (const [property, values] of Object.entries(rawTable)) {
        const list = Array.isArray(values)
          ? values.filter((v) => typeof v === "string")
          : typeof values === "string"
            ? [values]
            : [];
        if (list.length > 0) table[property] = list;
      }
      base.variantGroupProperties = table;
    }
  }

  if (type === "component") {
    if (typeof el.setId === "string") base.setId = el.setId;
    if (isPlainObject(el.variantProperties)) base.variantProperties = el.variantProperties;
  }
};
