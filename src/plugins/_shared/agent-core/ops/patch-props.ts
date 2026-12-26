import type { AutoLayout, DesignDocument, DesignElement, ElementSizing, ElementType } from "../../../../core/dsl/types";
import type { InstanceSelection } from "../../../../core/interactions/instance-resolve";
import { OVERRIDABLE_PROPERTIES } from "../../../../core/dsl/constants";
import { FLAT_LAYOUT_KEYS } from "../../../../core/dsl/layout-flat";
import { AGENT_AUTHORED_HOOKS } from "../authored-hooks";
import { isBenignCssInertiaProp } from "../flat-dsl/values";
import { camelCase, canonicalKey, pxLength, type NormalizationRepair } from "../../../../core/dsl/normalize/shared";
import { foldAuthoredElementAliases, inferElementType } from "../../../../core/dsl/normalize/element-aliases";
import {
  applyTokenShorthandsToElement,
  createTokenVarResolver,
  TOKEN_SHORTHAND_BINDINGS,
  type ShorthandModes
} from "../token-shorthand";
import { FLAT_TEXT_KEYS } from "../../../../core/dsl/normalize/flat-text-keys";
import {
  REGISTRY_CANONICAL_KEYS,
  REGISTRY_CSS_KEY_MAP,
  REGISTRY_PATCH_CLEANUP_GROUPS,
  REGISTRY_PATCH_KEY_FOLD,
  REGISTRY_PATCH_SPELLINGS,
  registryOverridableKeyOf
} from "../../../../core/dsl/property-runtime";
import {
  collectVariables,
  hasVarCallInValue,
  resolveValueTokens,
  type Variables
} from "../resolve-values";
import {
  authoredKeyHint,
  commitInstanceOverrides,
  findParentById,
  flatKeyHint,
  getActivePage,
  isPositionAlias,
  layoutOf,
  normalizeElement,
  positionAxisOf,
  resolveContentInsets,
  resolveStrokeWeights,
  unknownElementKey,
  withoutNumberBinding
} from "../../../_host";
import { isObj, type OpOutcome } from "./op-primitives";

export function mergeProps(
  target: Record<string, unknown>,
  patch: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...target };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      delete out[key];
      continue;
    }
    const prev = out[key];
    out[key] = isObj(value) && isObj(prev) ? mergeProps(prev, value) : value;
  }
  return out;
}

const TEXT_TARGET_BY_CANON = new Map<string, string>();
for (const [css, stored] of Object.entries(FLAT_TEXT_KEYS)) {
  const canon = canonicalKey(css);
  if (!TEXT_TARGET_BY_CANON.has(canon)) TEXT_TARGET_BY_CANON.set(canon, stored);
}

export const CSS_PATCH_SPELLINGS: ReadonlySet<string> = new Set(
  [
    ...Object.values(REGISTRY_CSS_KEY_MAP).filter((key) => key !== "(flattened)"),
    ...Object.keys(FLAT_TEXT_KEYS),
    ...FLAT_LAYOUT_KEYS,
    ...REGISTRY_PATCH_SPELLINGS
  ].map(canonicalKey)
);

const PATCH_KEY_FOLD: Readonly<Record<string, string>> = REGISTRY_PATCH_KEY_FOLD;

function foldPatchKey(key: string): string {
  const canon = canonicalKey(key);
  const explicit = PATCH_KEY_FOLD[canon];
  if (explicit) return explicit;
  if (REGISTRY_CANONICAL_KEYS.has(key) || key.includes("_")) return key;
  if (REGISTRY_CANONICAL_KEYS.has(canon)) return canon;
  const camel = camelCase(key);
  return REGISTRY_CANONICAL_KEYS.has(camel) ? camel : key;
}

export const STRING_LENGTH_AXES: ReadonlySet<string> = new Set(["x", "y", "width", "height", "perspective"]);

const SIZING_BOUNDS = [
  ["min-width", "minWidth"],
  ["max-width", "maxWidth"],
  ["min-height", "minHeight"],
  ["max-height", "maxHeight"]
] as const;

const BORDER_SIDE_WIDTH_KEYS = [
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width"
] as const;

const BORDER_SIDE_COLOR_KEYS = [
  "border-top-color",
  "border-right-color",
  "border-bottom-color",
  "border-left-color"
] as const;

const BORDER_SIDE_STYLE_KEYS = [
  "border-top-style",
  "border-right-style",
  "border-bottom-style",
  "border-left-style"
] as const;

const STROKE_SIDES = ["top", "right", "bottom", "left"] as const;
type StrokeSideName = (typeof STROKE_SIDES)[number];

function sideSpelling(side: StrokeSideName, kind: "color" | "style"): string {
  return `border${side[0].toUpperCase()}${side.slice(1)}${kind === "color" ? "Color" : "Style"}`;
}

function sidePatch(
  props: Record<string, unknown>,
  side: StrokeSideName,
  kind: "color" | "style"
): unknown {
  return props[`border-${side}-${kind}`] ?? props[sideSpelling(side, kind)];
}

function inkForSide(
  layer: Record<string, unknown>,
  side: StrokeSideName,
  width: number,
  props: Record<string, unknown>
): Record<string, unknown> | undefined {
  const stylePatch = sidePatch(props, side, "style");
  const nextStyle = typeof stylePatch === "string" ? stylePatch.trim().toLowerCase() : undefined;
  if (nextStyle === "none" || nextStyle === "hidden") return undefined;
  const next: Record<string, unknown> = { ...layer, width, side };
  delete next.sides;
  const colorPatch = sidePatch(props, side, "color");
  if (typeof colorPatch === "string") {
    next.color = colorPatch;
    delete next.paint;
    delete next.tokenId;
  }
  if (nextStyle !== undefined) {
    next.style = nextStyle;
    delete next.dashArray;
  }
  return next;
}

function restyleStrokeSides(raw: unknown, props: Record<string, unknown>): unknown[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const patched = STROKE_SIDES.filter(
    (side) => sidePatch(props, side, "color") !== undefined || sidePatch(props, side, "style") !== undefined
  );
  if (patched.length === 0) return undefined;

  const layers: unknown[] = [];
  let hit = false;
  for (const row of raw) {
    if (!isObj(row)) {
      layers.push(row);
      continue;
    }
    const weights = resolveStrokeWeights(row as never);
    const covered = patched.filter((side) => weights[side] > 0);
    if (covered.length === 0) {
      layers.push(row);
      continue;
    }
    hit = true;
    const remaining: Record<StrokeSideName, number> = {
      top: weights.top,
      right: weights.right,
      bottom: weights.bottom,
      left: weights.left
    };
    for (const side of covered) remaining[side] = 0;
    const restMax = Math.max(remaining.top, remaining.right, remaining.bottom, remaining.left);
    if (restMax > 0) {
      layers.push({ ...row, width: restMax, side: "custom", sides: remaining });
    }
    for (const side of covered) {
      const ink = inkForSide(row, side, weights[side], props);
      if (ink) layers.push(ink);
    }
  }
  return hit ? layers : undefined;
}

const CORNER_RADIUS_LONGHANDS = [
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius"
] as const;

export function hasTokenRef(value: unknown): boolean {
  if (typeof value === "string") return /^\$[A-Za-z0-9._/-]+$/.test(value.trim());
  if (Array.isArray(value)) return value.some(hasTokenRef);
  if (isObj(value)) return Object.values(value).some(hasTokenRef);
  return false;
}

function hasTokenIdOrBinding(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasTokenIdOrBinding);
  if (!isObj(value)) return false;
  if (typeof value.tokenId === "string" || isObj(value.tokenBindings)) return true;
  return Object.values(value).some(hasTokenIdOrBinding);
}

const hasTokenSyntax = (value: unknown): boolean => hasTokenRef(value) || hasVarCallInValue(value) || hasTokenIdOrBinding(value);

const FIGMA_KEY_HINTS: Readonly<Record<string, string>> = {
  clipsContent: 'overflow: "hidden"',
  cornerRadius: "border-radius",
  itemSpacing: "gap",
  layoutMode: 'display: "flex" + flex-direction',
  primaryAxisAlignItems: "justify-content",
  counterAxisAlignItems: "align-items"
};

const CONTAINER_TYPES: ReadonlySet<string> = new Set(["frame", "component", "componentSet"]);
const IMAGE_FILL_ASSET_TYPES: ReadonlySet<string> = new Set([
  "rect",
  "ellipse",
  "frame",
  "polygon",
  "star",
  "path",
  "component"
]);

export function unknownAuthoredKey(
  props: Record<string, unknown>,
  type: string,
  opts?: { allowAssetFillPatch?: boolean }
): string | null {
  for (const key of Object.keys(props)) {
    if (isPositionAlias(key)) continue;
    if (isBenignCssInertiaProp(key, props[key])) continue;
    const canon = canonicalKey(key);
    if (canon === "in") {
      return `"in" is a header keyword (#id type in #parent); inside { ... } use "parent" instead`;
    }
    if (canon === "fill") continue;
    if (canon === "size" && type !== "text") continue;
    if ((canon === "asset-id" || canon === "assetid") && type !== "video" && type !== "photo") {
      if (opts?.allowAssetFillPatch && IMAGE_FILL_ASSET_TYPES.has(type)) continue;
      return `"assetId" is not a top-level property on ${type} — use \`background: url(<assetId>)\` or \`fills: [{"type":"image","assetId":"...","fit":"cover"}]\` to set an image fill`;
    }
    if (canon === "overrides" && type !== "instance") {
      return `"overrides" is only valid on instances — use Flat DSL override blocks inside an instance: #inst { override "<child>" { prop: value; } }`;
    }
    if (CONTAINER_TYPES.has(type) && (canon === "align" || canon === "font-family")) continue;
    if (flatKeyHint(key, type as ElementType)) continue;
    const mapped = PATCH_KEY_FOLD[canon] ?? key;
    const problem = unknownElementKey(mapped, type as ElementType);
    if (problem) {
      if (canon === "overrides") {
        return `"overrides" cannot be set as a raw JSON property — use Flat DSL override blocks inside the instance: #inst { override "<child>" { prop: value; } }`;
      }
      if (canon === "icon") {
        return `${problem} — use an icon node (\`#id icon "Name" { icon: lucide:...; }\`) or \`@replace #id icon { icon: lucide:...; }\``;
      }
      if (canon === "photo") {
        return `${problem} — use a photo node (\`#id photo "Name" { query: "..."; }\` or \`url: "..."\`)`;
      }
      const hint = authoredKeyHint(mapped, type as ElementType) ?? FIGMA_KEY_HINTS[key];
      return hint ? `${problem} (did you mean ${hint}?)` : problem;
    }
  }
  return null;
}

export function unknownAuthoredKeyInSubtree(
  el: Record<string, unknown>,
  type: string,
  path = "element"
): string | null {
  const own = unknownAuthoredKey(el, type);
  if (own) return path === "element" ? own : `${path}: ${own}`;
  const children = el.children;
  if (!Array.isArray(children)) return null;
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i];
    if (!isObj(child)) continue;
    const childId = typeof child.id === "string" && child.id.trim() ? `"${child.id.trim()}"` : `${path}.children[${i}]`;
    const childType = (typeof child.type === "string" ? child.type.trim() : "") || inferElementType(child) || "";
    if (!childType) {
      return `child ${childId} is missing required \`type\` ("frame" | "text" | "rect" | "ellipse" | "path" | ...)`;
    }
    const nested = unknownAuthoredKeyInSubtree(child, childType, `child ${childId}`);
    if (nested) return nested;
  }
  return null;
}

export function preparePatch(
  target: DesignElement,
  props: Record<string, unknown>
): { element: Record<string, unknown>; css: boolean; keys: string[]; notes: string[] } {
  const out = { ...(target as unknown as Record<string, unknown>) };
  const notes: string[] = [];

  const hadFillAlias = props.fill !== undefined;
  let normalizedInput = props;
  if (props.size !== undefined && target.type !== "text") {
    const nextInput: Record<string, unknown> = { ...props };
    const sizeVal = nextInput.size;
    delete nextInput.size;
    if (nextInput.width === undefined) nextInput.width = sizeVal;
    if (nextInput.height === undefined) nextInput.height = sizeVal;
    normalizedInput = nextInput;
    notes.push(`expanded "size" to width/height on ${target.type}`);
  }
  const aliasRepairs: NormalizationRepair[] = [];
  const foldedBase = foldAuthoredElementAliases(normalizedInput, target.type, "/patch", aliasRepairs);
  for (const r of aliasRepairs) {
    if (r.severity === "info" && r.message) notes.push(r.message);
  }
  const folded: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(foldedBase)) {
    if (isBenignCssInertiaProp(key, value)) continue;
    const keyCanon = canonicalKey(key);
    if (keyCanon === "display" && typeof value === "string") {
      const disp = value.trim().toLowerCase();
      if (disp === "inline-flex" || disp === "inline-grid") {
        const mapped = disp === "inline-flex" ? "flex" : "grid";
        folded[foldPatchKey(key)] = mapped;
        notes.push(`folded "${disp}" to "${mapped}"`);
        continue;
      }
      folded[foldPatchKey(key)] = value;
      continue;
    }
    if (
      (keyCanon === "width" || keyCanon === "height") &&
      (value === null || (typeof value === "string" && value.trim().toLowerCase() === "unset"))
    ) {
      folded[foldPatchKey(key)] = "fit-content";
      notes.push(`folded "${keyCanon}: unset" to "${keyCanon}: fit-content"`);
      continue;
    }
    folded[foldPatchKey(key)] = value;
  }
  props = folded;

  const carried: Record<string, unknown> = { ...props };
  let foldedAssetIdKey: string | undefined;
  if (IMAGE_FILL_ASSET_TYPES.has(target.type)) {
    const assetKey = Object.keys(carried).find((k) => {
      const c = canonicalKey(k);
      return c === "assetid" || c === "asset-id";
    });
    if (assetKey) {
      const rawAsset = carried[assetKey];
      const cleanId = typeof rawAsset === "string" ? rawAsset.trim().replace(/^asset:/i, "") : "";
      delete carried[assetKey];
      foldedAssetIdKey = assetKey;
      if (
        cleanId &&
        carried.fills === undefined &&
        carried.background === undefined &&
        carried["background-color"] === undefined
      ) {
        const prevFills = Array.isArray(out.fills) ? out.fills : [];
        const imgIdx = prevFills.findIndex((f) => isObj(f) && f.type === "image");
        if (imgIdx >= 0) {
          carried.fills = prevFills.map((f, idx) =>
            idx === imgIdx && isObj(f) ? { ...f, assetId: cleanId } : f
          );
        } else {
          carried.fills = [{ type: "image", assetId: cleanId, fit: "cover" }];
        }
        notes.push(`folded "assetId" to image fill on ${target.type}`);
      }
    }
  }
  if (typeof carried.display === "string") {
    const dispKey = canonicalKey(carried.display).replace(/^inline-/, "");
    if (dispKey === "none") {
      delete carried.display;
      if (carried.visible === undefined) carried.visible = false;
      notes.push('folded "display: none" to "visible: false"');
    } else if (
      (dispKey === "flex" || dispKey === "grid") &&
      target.visible === false &&
      carried.visible === undefined &&
      carried.visibility === undefined
    ) {
      carried.visible = true;
      notes.push(`restored "visible: true" from "display: ${carried.display}"`);
    }
  }
  if (target.type === "text" && hadFillAlias && typeof carried.background === "string" && carried.color === undefined && carried.fills === undefined) {
    carried.color = carried.background;
    delete carried.background;
    notes.push('folded "fill" on text to "color"');
  }
  const propCanon = new Set(Object.keys(carried).map(canonicalKey));
  const has = (...names: string[]): boolean => names.some((name) => propCanon.has(canonicalKey(name)));

  for (const key of Object.keys(carried)) {
    const axis = positionAxisOf(key);
    if (axis) delete out[axis];
  }
  if (has("bottom") && !has("top", "y")) delete out.y;
  if (has("right") && !has("left", "x")) delete out.x;
  const targetConstraints = isObj(target.constraints) ? (target.constraints as { horizontal?: string; vertical?: string }) : undefined;
  if (targetConstraints && (!has("x", "left", "right", "inset") || !has("y", "top", "bottom", "inset"))) {
    const newW = has("width") ? pxLength(carried.width) : undefined;
    if (newW !== undefined && !has("x", "left", "right", "inset") && newW !== target.width) {
      if (targetConstraints.horizontal === "right") {
        out.x = Math.round((target.x + (target.width - newW)) * 100) / 100;
      } else if (targetConstraints.horizontal === "center") {
        out.x = Math.round((target.x + (target.width - newW) / 2) * 100) / 100;
      }
    }
    const newH = has("height") ? pxLength(carried.height) : undefined;
    if (newH !== undefined && !has("y", "top", "bottom", "inset") && newH !== target.height) {
      if (targetConstraints.vertical === "bottom") {
        out.y = Math.round((target.y + (target.height - newH)) * 100) / 100;
      } else if (targetConstraints.vertical === "center") {
        out.y = Math.round((target.y + (target.height - newH) / 2) * 100) / 100;
      }
    }
  }
  const css = Object.entries(carried).some(([key, value]) => {
    const canon = canonicalKey(key);
    const shorthandArray =
      (canon === "fills" || canon === "effects")
        ? typeof value === "string" || (Array.isArray(value) && value.some((e) => !isObj(e) || typeof e.type !== "string"))
        : canon === "strokes"
          ? typeof value === "string" || (Array.isArray(value) && value.some((e) => !isObj(e)))
          : false;
    return (
      CSS_PATCH_SPELLINGS.has(canon) ||
      canon === "hover" ||
      canon === "pressed" ||
      canon === "bottom" ||
      canon === "right" ||
      canon === "inset" ||
      shorthandArray ||
      isPositionAlias(key) ||
      hasTokenSyntax(value) ||
      (STRING_LENGTH_AXES.has(canon) && typeof value === "string") ||
      (canon === "opacity" && typeof value === "string")
    );
  });

  for (const group of REGISTRY_PATCH_CLEANUP_GROUPS) {
    if (has(...group.triggers)) {
      for (const k of group.deleteKeys) delete out[k];
    }
  }

  if (has(...CORNER_RADIUS_LONGHANDS)) {
    delete out.borderRadiusY;
    delete out.borderRadiusExpr;
  }

  if (isObj(out.sizing)) {
    const sizing = { ...out.sizing };
    if (has("width")) {
      delete sizing.widthExpr;
      if (!has("sizing")) delete sizing.width;
    }
    if (has("height")) {
      delete sizing.heightExpr;
      if (!has("sizing")) delete sizing.height;
    }
    for (const [kebab, camel] of SIZING_BOUNDS) {
      if (!has(kebab, camel)) continue;
      delete sizing[camel];
      delete sizing[kebab];
      delete sizing[`${camel}Expr`];
    }
    if (Object.keys(sizing).length > 0) out.sizing = sizing;
    else delete out.sizing;
  }

  if (isObj(out.tokenBindings)) {
    const PADDING_LONGHAND_BINDINGS: Record<string, readonly string[]> = {
      "padding-top": ["paddingTop"],
      "padding-right": ["paddingRight"],
      "padding-bottom": ["paddingBottom"],
      "padding-left": ["paddingLeft"],
      "padding-inline": ["paddingLeft", "paddingRight"],
      "padding-block": ["paddingTop", "paddingBottom"]
    };
    let bindings = out.tokenBindings as Record<string, string>;
    for (const [key, value] of Object.entries(props)) {
      const canon = canonicalKey(key);
      const prop = TOKEN_SHORTHAND_BINDINGS[canon];
      if (prop !== undefined) {
        if (hasTokenSyntax(value) && prop !== "padding" && prop !== "borderRadius") continue;
        bindings = withoutNumberBinding(bindings, prop) ?? {};
        continue;
      }
      const padSides = PADDING_LONGHAND_BINDINGS[canon];
      if (!padSides) continue;
      for (const sideProp of padSides) {
        bindings = withoutNumberBinding(bindings, sideProp) ?? {};
      }
    }
    if (Object.keys(bindings).length > 0) out.tokenBindings = bindings;
    else delete out.tokenBindings;
  }

  if (isObj(out.style)) {
    const style = { ...(out.style as Record<string, unknown>) };
    for (const key of Object.keys(props)) {
      const stored = TEXT_TARGET_BY_CANON.get(canonicalKey(key));
      if (!stored) continue;
      for (const styleKey of Object.keys(style)) {
        if (styleKey === stored || FLAT_TEXT_KEYS[canonicalKey(styleKey)] === stored) delete style[styleKey];
      }
    }
    out.style = style;
  }

  const stylePatch = isObj(props.style) ? props.style : undefined;
  const inkFromStyle =
    isObj(stylePatch) &&
    ["color", "fill", "text-color", "textColor"].some((key) => stylePatch[key] !== undefined);
  const inkFromTop = Object.keys(carried).some((key) => TEXT_TARGET_BY_CANON.get(canonicalKey(key)) === "color");
  const bgFromTop = has("background", "background-color");
  if ((inkFromTop || inkFromStyle || bgFromTop) && !has("fills")) delete out.fills;

  if (!has("strokes")) {
    const hasSideShorthand = has("border-top", "border-right", "border-bottom", "border-left");
    const hasSideColorOrStyle = has(...BORDER_SIDE_COLOR_KEYS, ...BORDER_SIDE_STYLE_KEYS);

    const inkOnly =
      hasSideColorOrStyle &&
      !hasSideShorthand &&
      !has("border", "border-width", "stroke-width", "border-color", "border-style");
    const restyled = inkOnly ? restyleStrokeSides(out.strokes, props) : undefined;
    if (restyled) {
      out.strokes = restyled;
      for (const side of STROKE_SIDES) {
        delete carried[`border-${side}-color`];
        delete carried[sideSpelling(side, "color")];
        delete carried[`border-${side}-style`];
        delete carried[sideSpelling(side, "style")];
      }
    } else if (has("border") || hasSideShorthand) {
      delete out.strokes;
    } else if (hasSideColorOrStyle) {
      if (Array.isArray(out.strokes) && out.strokes.length > 0) {
        const seeded: Partial<Record<"top" | "right" | "bottom" | "left", { width: number; color?: string; style: string }>> = {};
        for (const layer of out.strokes) {
          if (!isObj(layer)) continue;
          const w = resolveStrokeWeights(layer as any);
          for (const side of ["top", "right", "bottom", "left"] as const) {
            if (w[side] > 0) {
              seeded[side] = {
                width: w[side],
                color: typeof layer.color === "string" ? layer.color : undefined,
                style: typeof layer.style === "string" ? layer.style : "solid"
              };
            }
          }
        }
        for (const side of ["top", "right", "bottom", "left"] as const) {
          const prev = seeded[side];
          if (!prev) continue;
          if (!has("border-width", "stroke-width", `border-${side}-width`)) {
            out[`border-${side}-width`] = prev.width;
          }
          if (prev.color && !has("border-color", `border-${side}-color`)) {
            out[`border-${side}-color`] = prev.color;
          }
          if (!has("border-style", `border-${side}-style`)) {
            out[`border-${side}-style`] = prev.style;
          }
        }
      }
      delete out.strokes;
    } else if (Array.isArray(out.strokes) && out.strokes.length > 0 && isObj(out.strokes[0])) {
      const rawBorderStyle = props["border-style"] ?? props.borderStyle;
      if (has("border-style") && typeof rawBorderStyle === "string" && rawBorderStyle.trim().toLowerCase() === "none") {
        delete out.strokes;
      } else {
        out.strokes = out.strokes.map((layer, index) => {
          if (!isObj(layer)) return layer;
          const nextLayer = { ...layer };
          if (has("border-color")) {
            delete nextLayer.color;
            delete nextLayer.paint;
            delete nextLayer.tokenId;
          }
          if (has("border-width", "stroke-width")) {
            delete nextLayer.width;
            delete nextLayer.strokeWidth;
          }
          if (has("border-style")) {
            delete nextLayer.style;
            delete nextLayer.dashArray;
          }
          if (index === 0 && has(...BORDER_SIDE_WIDTH_KEYS)) {
            delete nextLayer.side;
          }
          return nextLayer;
        });
      }
    }
  }

  if (has("box-shadow") && !has("effects") && Array.isArray(out.effects)) {
    out.effects = out.effects.filter(
      (e) => !isObj(e) || (e.type !== "drop-shadow" && e.type !== "inner-shadow")
    );
  }
  if (has("backdrop-filter") && !has("effects") && Array.isArray(out.effects)) {
    out.effects = out.effects.filter((e) => !isObj(e) || e.type !== "backdrop-blur");
  }
  if (has("filter") && !has("adjust")) delete out.adjust;

  const keys = foldedAssetIdKey
    ? [...new Set(Object.keys(props).map((k) => (k === foldedAssetIdKey ? "fills" : k)))]
    : Object.keys(props);
  return { element: mergeProps(out, carried), css, keys, notes };
}

export function parentBoxOf(
  parent: DesignElement | null | undefined,
  parentLayout: AutoLayout | null
): { width: number; height: number; contentWidth: number; contentHeight: number } | undefined {
  if (!parent) return undefined;
  const [pt, pr, pb, pl] = parentLayout ? resolveContentInsets(parent, parentLayout.padding) : [0, 0, 0, 0];
  return {
    width: parent.width,
    height: parent.height,
    contentWidth: Math.max(0, parent.width - pl - pr),
    contentHeight: Math.max(0, parent.height - pt - pb)
  };
}

export function normalizePatchedElement(
  raw: Record<string, unknown>,
  parentLayout: AutoLayout | null,
  vars: Variables,
  options: {
    tokens?: unknown;
    modes?: ShorthandModes;
    onRepair?: (repair: NormalizationRepair) => void;
    parentSizing?: ElementSizing | null;
    parentBox?: { width: number; height: number; contentWidth?: number; contentHeight?: number };
  } = {}
): DesignElement {
  const tokenRepairs: NormalizationRepair[] = [];
  const withTokens =
    options.tokens === undefined
      ? raw
      : applyTokenShorthandsToElement(raw, options.tokens, options.modes ?? {}, "/patch", tokenRepairs, vars);
  const tokenResolver =
    options.tokens === undefined ? undefined : createTokenVarResolver(options.tokens, options.modes ?? {});
  const { value: resolvedValue, unresolved } = resolveValueTokens(withTokens, vars, tokenResolver);
  const resolved = resolvedValue as Record<string, unknown>;

  for (const repair of tokenRepairs) options.onRepair?.(repair);
  for (const hit of unresolved) {
    options.onRepair?.({
      kind: "document",
      path: hit.path || "/patch",
      message: `"${hit.text}": no custom property (define it in :root as a token or in "variables", or write var(--name, fallback))`
    });
  }

  const elementRepairs: NormalizationRepair[] = [];
  const normalized = normalizeElement(resolved, "/patch", 0, elementRepairs, "el_", parentLayout, true, undefined, undefined, options.parentSizing, options.parentBox, AGENT_AUTHORED_HOOKS);
  for (const repair of elementRepairs) {
    if (repair.severity !== "info") options.onRepair?.(repair);
  }
  return (normalized ?? resolved) as unknown as DesignElement;
}

function overridableKeyOf(key: string): string {
  const canon = canonicalKey(key);
  const text = TEXT_TARGET_BY_CANON.get(canon);
  if (text) return text === "color" ? "fills" : "style";
  return registryOverridableKeyOf(canon) ?? key;
}

export function patchDerivedClone(
  doc: DesignDocument,
  sel: InstanceSelection,
  props: Record<string, unknown>,
  opts?: { allowNoop?: boolean }
): { doc: DesignDocument; outcome: Omit<OpOutcome, "index"> } {
  const id = sel.node.id;
  if (!sel.overridable) {
    return {
      doc,
      outcome: {
        op: "patch",
        ok: false,
        detail: `"${id}" is inside instance "${sel.instanceId}" but nothing in it can hold an override; edit master "${sel.master.id}" instead`,
        id
      }
    };
  }
  const unreadable = unknownAuthoredKey(props, sel.node.type, { allowAssetFillPatch: true });
  if (unreadable && !("icon" in props)) {
    return { doc, outcome: { op: "patch", ok: false, detail: unreadable, id } };
  }
  const prepared = preparePatch(sel.node, props);
  const keys = prepared.keys.map(overridableKeyOf);
  const blocked = keys.filter((key) => !(OVERRIDABLE_PROPERTIES as readonly string[]).includes(key));
  const masterNodeId = sel.node.__masterNodeId ?? sel.node.id;
  const masterParent =
    masterNodeId === sel.master.id
      ? findParentById(getActivePage(doc).children, sel.instanceId)
      : findParentById(sel.master.children ?? [], masterNodeId) ?? sel.master;
  const parentLayout = masterParent ? (layoutOf(masterParent) ?? null) : null;
  const vars = collectVariables(doc.variables);
  const merged = prepared.css
    ? normalizePatchedElement(prepared.element, parentLayout, vars, {
        tokens: doc.tokens,
        modes: doc,
        parentSizing: masterParent?.sizing ?? null,
        parentBox: parentBoxOf(masterParent, parentLayout)
      })
    : (prepared.element as unknown as DesignElement);
  const next = commitInstanceOverrides(doc, [sel], () => merged);
  if (!next) {
    if (blocked.length === 0 && opts?.allowNoop) {
      return {
        doc,
        outcome: {
          op: "patch",
          ok: true,
          detail: `override on "${id}" of instance "${sel.instanceId}" matched master default (unchanged)`,
          id
        }
      };
    }
    const because = blocked.length > 0
      ? `ignored non-overridable ${blocked.length === 1 ? "property" : "properties"} (${blocked.join(", ")}) — not overridable on instance child`
      : "values matched master default (unchanged)";
    const iconHint = blocked.includes("icon")
      ? " To swap icons inside a component instance, make each icon a master component, place an icon instance slot inside the parent component, and override `componentId`."
      : "";
    return {
      doc,
      outcome: {
        op: "patch",
        ok: false,
        detail: `nothing written to "${id}": ${because}.${iconHint} Overridable here: ${OVERRIDABLE_PROPERTIES.join(", ")}`,
        id
      }
    };
  }
  const written = keys.filter((key) => !(blocked as string[]).includes(key));
  const ignoredNote =
    blocked.length > 0
      ? [
          `ignored non-overridable ${blocked.length === 1 ? "property" : "properties"} (${blocked.join(", ")}). Overridable here: ${OVERRIDABLE_PROPERTIES.join(", ")}`
        ]
      : undefined;
  return {
    doc: next,
    outcome: {
      op: "patch",
      ok: true,
      detail: `override on "${id}" of instance "${sel.instanceId}" (master "${sel.master.id}" unchanged): ${written.join(", ") || "no change"}`,
      ...(ignoredNote ? { notes: ignoredNote } : {}),
      id
    }
  };
}
