import type { AutoLayout, DesignDocument, DesignElement, ElementType } from "../dsl/types";
import { getActivePage } from "../dsl/document-ops";
import { OVERRIDABLE_PROPERTIES } from "../dsl/constants";
import { commitInstanceOverrides, type InstanceSelection } from "../interactions/instance-resolve";
import { findParentById } from "../geometry/tree-ops";
import { FLAT_LAYOUT_KEYS, layoutOf } from "../dsl/layout-flat";
import { resolveContentInsets } from "../layout/box";
import { resolveStrokeWeights } from "../geometry/stroke-utils";
import { AUTHORED_NORMALIZE_HOOKS } from "../dsl/normalize/authored-hooks";
import { normalizeElement, isPositionAlias, positionAxisOf, unknownElementKey } from "../dsl/normalize/element";
import { camelCase, canonicalKey, pxLength } from "../dsl/normalize/shared";
import type { NormalizationRepair } from "../dsl/normalize/shared";
import {
  applyTokenShorthandsToElement,
  createTokenVarResolver,
  TOKEN_SHORTHAND_BINDINGS,
  type ShorthandModes
} from "../dsl/normalize/token-shorthand";
import { withoutNumberBinding } from "../dsl/token-bindings";
import { FLAT_TEXT_KEYS } from "../dsl/normalize/css-absorb";
import { authoredKeyHint, flatKeyHint } from "../dsl/normalize/key-hints";
import {
  REGISTRY_CANONICAL_KEYS,
  REGISTRY_CSS_KEY_MAP,
  REGISTRY_PATCH_CLEANUP_GROUPS,
  REGISTRY_PATCH_KEY_FOLD,
  REGISTRY_PATCH_SPELLINGS,
  registryOverridableKeyOf
} from "../dsl/property-runtime";
import {
  collectVariables,
  hasVarCallInValue,
  resolveValueTokens,
  type Variables
} from "../dsl/normalize/resolve-values";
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

const hasTokenSyntax = (value: unknown): boolean => hasTokenRef(value) || hasVarCallInValue(value);

const isConcreteSizeValue = (value: unknown): boolean =>
  typeof value === "number" || pxLength(value) !== undefined || hasTokenSyntax(value);

export function unknownAuthoredKey(props: Record<string, unknown>, type: string): string | null {
  for (const key of Object.keys(props)) {

    if (isPositionAlias(key)) continue;
    if (flatKeyHint(key, type as ElementType)) continue;
    const mapped = PATCH_KEY_FOLD[canonicalKey(key)] ?? key;
    const problem = unknownElementKey(mapped, type as ElementType);
    if (problem) {
      const hint = authoredKeyHint(mapped, type as ElementType);
      return hint ? `${problem} (did you mean ${hint}?)` : problem;
    }
  }
  return null;
}

export function preparePatch(
  target: DesignElement,
  props: Record<string, unknown>
): { element: Record<string, unknown>; css: boolean; keys: string[] } {
  const out = { ...(target as unknown as Record<string, unknown>) };

  const folded: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    folded[foldPatchKey(key)] = value;
  }
  props = folded;

  const carried: Record<string, unknown> = { ...props };
  const propCanon = new Set(Object.keys(props).map(canonicalKey));
  const has = (...names: string[]): boolean => names.some((name) => propCanon.has(canonicalKey(name)));

  for (const key of Object.keys(props)) {
    const axis = positionAxisOf(key);
    if (axis) delete out[axis];
  }
  const css = Object.entries(props).some(([key, value]) => {
    const canon = canonicalKey(key);
    return (
      CSS_PATCH_SPELLINGS.has(canon) ||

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
      if (!has("sizing") && isConcreteSizeValue(props.width)) delete sizing.width;
    }
    if (has("height")) {
      delete sizing.heightExpr;
      if (!has("sizing") && isConcreteSizeValue(props.height)) delete sizing.height;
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
  const inkFromTop = Object.keys(props).some((key) => TEXT_TARGET_BY_CANON.get(canonicalKey(key)) === "color");
  const bgFromTop = out.type !== "text" && has("background", "background-color");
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

  return { element: mergeProps(out, carried), css, keys: Object.keys(props) };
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
      message: `"${hit.text}": no custom property (define it in "variables" or add a fallback)`
    });
  }

  const elementRepairs: NormalizationRepair[] = [];
  const normalized = normalizeElement(resolved, "/patch", 0, elementRepairs, "el_", parentLayout, true, undefined, undefined, undefined, options.parentBox, AUTHORED_NORMALIZE_HOOKS);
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
  props: Record<string, unknown>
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
        parentBox: parentBoxOf(masterParent, parentLayout)
      })
    : (prepared.element as unknown as DesignElement);
  const next = commitInstanceOverrides(doc, [sel], () => merged);
  if (!next) {

    const because = blocked.length > 0
      ? `${blocked.join(", ")} ${blocked.length === 1 ? "is" : "are"} not overridable on an instance child`
      : "the patch matched what the clone already resolved to";
    return {
      doc,
      outcome: {
        op: "patch",
        ok: false,
        detail: `nothing written to "${id}": ${because}. Overridable here: ${OVERRIDABLE_PROPERTIES.join(", ")}`,
        id
      }
    };
  }
  const written = keys.filter((key) => !(blocked as string[]).includes(key));
  return {
    doc: next,
    outcome: {
      op: "patch",
      ok: true,

      detail: `override on "${id}" of instance "${sel.instanceId}" (master "${sel.master.id}" unchanged): ${written.join(", ") || "no change"}`,
      id
    }
  };
}
