import { BOOLEAN_OPS } from "../../schema-enums";
import { FLAT_LAYOUT_KEYS } from "../../layout-flat";
import type { BooleanOp, DesignElement } from "../../types";
import { asNumber, canonicalKey } from "../shared";
import { normalizeFillStack } from "../paint";
import { normalizeStrokes } from "../stroke";
import type { ElementBranch } from "./shared";

const BOOLEAN_OP_SET: ReadonlySet<string> = new Set(BOOLEAN_OPS);

export const normalizeBoolean: ElementBranch = ({ el, base, path, repairs, normalizeChild, authoredHooks }) => {
  const rawOp = el.booleanOp;
  const candidate = typeof rawOp === "string" ? canonicalKey(rawOp) : undefined;
  if (candidate && BOOLEAN_OP_SET.has(candidate)) {
    base.booleanOp = candidate as BooleanOp;
  } else {
    base.booleanOp = "union";
    repairs.push({
      kind: "element",
      path: `${path}/booleanOp`,
      message:
        rawOp === undefined
          ? 'boolean element is missing "booleanOp"; defaulted to "union"'
          : `booleanOp ${JSON.stringify(rawOp)} is not one of ${BOOLEAN_OPS.join(" | ")}; defaulted to "union"`
    });
  }

  const fills = normalizeFillStack(el, path, repairs, authoredHooks);
  if (fills !== undefined) base.fills = fills;

  const strokes = normalizeStrokes(el, path, repairs);
  if (strokes) base.strokes = strokes;

  const radius = asNumber(el.borderRadius ?? el["border-radius"]);
  if (radius !== undefined) base.borderRadius = Math.max(0, radius);

  const rawChildren = Array.isArray(el.children) ? el.children : [];
  const children: DesignElement[] = [];
  rawChildren.forEach((child, childIndex) => {
    const normalized = normalizeChild(child, `${path}/children/${childIndex}`, childIndex);
    if (normalized) children.push(normalized);
  });
  base.children = children;

  if (el.display !== undefined) {
    repairs.push({
      kind: "layout",
      path: `${path}/display`,
      message: 'a boolean group derives geometry from its children — it has no auto layout, so "display" was dropped'
    });
  }
  if (el.autoLayout !== undefined) {
    repairs.push({
      kind: "layout",
      path: `${path}/autoLayout`,
      message: 'a boolean group derives geometry from its children — it has no auto layout, so "autoLayout" was dropped'
    });
  }
  const droppedLayout = FLAT_LAYOUT_KEYS.filter((k) => k !== "display" && el[k] !== undefined);
  if (droppedLayout.length > 0) {
    repairs.push({
      kind: "layout",
      path: `${path}/${droppedLayout[0]}`,
      message: `a boolean group has no auto layout; "${droppedLayout[0]}" was dropped`
    });
  }
  for (const key of ["overflow", "overflowX", "overflowY", "overflow-x", "overflow-y"] as const) {
    if (el[key] !== undefined) {
      repairs.push({
        kind: "layout",
        path: `${path}/${key}`,
        message: `a boolean group does not clip via overflow; "${key}" was dropped`
      });
      break;
    }
  }
  if (el.scrollX !== undefined || el["scroll-x"] !== undefined) {
    repairs.push({
      kind: "layout",
      path: `${path}/scrollX`,
      message: 'a boolean group does not scroll; "scrollX" was dropped'
    });
  }
  if (el.scrollY !== undefined || el["scroll-y"] !== undefined) {
    repairs.push({
      kind: "layout",
      path: `${path}/scrollY`,
      message: 'a boolean group does not scroll; "scrollY" was dropped'
    });
  }
  if (el.layoutGuides !== undefined || el["layout-guides"] !== undefined) {
    repairs.push({
      kind: "layout",
      path: `${path}/layoutGuides`,
      message: 'a boolean group cannot hold layout guides; "layoutGuides" was dropped'
    });
  }
  if (base.layoutGuideStyleId !== undefined) {
    delete base.layoutGuideStyleId;
    repairs.push({
      kind: "layout",
      path: `${path}/layoutGuideStyleId`,
      message: 'a boolean group cannot bind a layout guide style; "layoutGuideStyleId" was dropped'
    });
  }
};
