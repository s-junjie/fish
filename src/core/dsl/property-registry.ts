import { canonicalKey } from "./normalize/shared";

export type PropertyCategory = "css" | "dsl-primitive" | "bookkeeping";

export interface PropertySpec {
  key: string;
  publishedKey?: string;
  aliases?: readonly string[];
  category: PropertyCategory;
  inputOnly?: boolean;
  schemaPublished?: boolean;
  overridable?: string;
  tokenBindable?: string;
  patchCleanup?: { triggers?: readonly string[]; deleteKeys: readonly string[] };
  patchFoldKebab?: boolean;
  patchSpellings?: readonly string[];
  noCssReason?: string;
}

const INPUT_ONLY_REASON =
  "an input spelling: normalize folds it into another field and never writes it back";
const PRIMITIVE_REASON = "a design primitive or embed option CSS has no property for";
const BOOKKEEPING_REASON = "engine bookkeeping: a binding, a style link or a prototype action";

export const ELEMENT_PROPERTY_REGISTRY: readonly PropertySpec[] = [
  { key: "id", category: "dsl-primitive" },
  { key: "type", category: "dsl-primitive" },
  { key: "name", category: "dsl-primitive" },
  { key: "x", category: "css" },
  { key: "y", category: "css" },
  { key: "width", category: "css" },
  { key: "height", category: "css" },

  {
    key: "rotation",
    publishedKey: "rotate",
    category: "css",
    patchCleanup: { triggers: ["rotate", "rotation"], deleteKeys: ["rotation"] }
  },
  { key: "flipX", publishedKey: "scale", category: "css" },
  { key: "flipY", publishedKey: "scale", category: "css" },
  { key: "scale", category: "css", inputOnly: true, schemaPublished: true, patchCleanup: { deleteKeys: ["flipX", "flipY"] } },
  { key: "rotate", category: "css", inputOnly: true, schemaPublished: true },
  {
    key: "transform",
    category: "css",
    inputOnly: true,
    schemaPublished: true,
    patchCleanup: {
      deleteKeys: ["rotation", "rotateX", "rotateY", "skewX", "skewY", "perspective", "flipX", "flipY", "offsetX", "offsetY"]
    }
  },
  { key: "rotateX", publishedKey: "transform", category: "css", patchFoldKebab: true },
  { key: "rotateY", publishedKey: "transform", category: "css", patchFoldKebab: true },
  { key: "perspective", category: "css" },
  { key: "skewX", publishedKey: "transform", category: "css", patchFoldKebab: true },
  { key: "skewY", publishedKey: "transform", category: "css", patchFoldKebab: true },
  { key: "offsetX", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "offsetY", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "scaleX", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "scaleY", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "writing-mode", category: "css", inputOnly: true, schemaPublished: true },
  { key: "text-orientation", category: "css", inputOnly: true, schemaPublished: true },

  { key: "opacity", category: "css" },
  {
    key: "visible",
    publishedKey: "visibility",
    aliases: ["visibility"],
    category: "css",
    overridable: "visible",
    patchCleanup: { triggers: ["visibility", "visible"], deleteKeys: ["visible"] }
  },
  { key: "visibility", category: "css", inputOnly: true, schemaPublished: true },
  { key: "locked", category: "dsl-primitive" },
  { key: "isMask", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  {
    key: "maskMode",
    publishedKey: "mask-mode",
    category: "css",
    patchCleanup: { triggers: ["mask-mode", "maskMode"], deleteKeys: ["maskMode"] }
  },
  {
    key: "maskInvert",
    publishedKey: "mask-invert",
    category: "css",
    patchCleanup: { triggers: ["mask-invert", "maskInvert"], deleteKeys: ["maskInvert"] }
  },
  { key: "effects", category: "dsl-primitive" },
  { key: "boxShadow", category: "css", inputOnly: true, overridable: "effects", patchSpellings: ["box-shadow"] },
  { key: "backdrop-filter", category: "css", inputOnly: true, schemaPublished: true, overridable: "effects", patchSpellings: ["backdrop-filter"] },
  { key: "filter", category: "css", inputOnly: true, overridable: "adjust", patchSpellings: ["filter"] },
  { key: "adjust", category: "dsl-primitive" },
  { key: "constraints", category: "dsl-primitive" },
  { key: "metadata", category: "bookkeeping" },
  { key: "tokenBindings", category: "bookkeeping", noCssReason: BOOKKEEPING_REASON },
  { key: "themeMode", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "numberMode", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "sizing", category: "dsl-primitive" },
  { key: "layoutGuides", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "layoutGuideStyleId", category: "bookkeeping", noCssReason: BOOKKEEPING_REASON },

  { key: "position", category: "css" },
  { key: "align-self", category: "css", patchSpellings: ["align-self"] },
  { key: "margin", category: "css", patchSpellings: ["margin"] },
  { key: "marginTop", category: "css", inputOnly: true, patchSpellings: ["margin-top"] },
  { key: "marginRight", category: "css", inputOnly: true, patchSpellings: ["margin-right"] },
  { key: "marginBottom", category: "css", inputOnly: true, patchSpellings: ["margin-bottom"] },
  { key: "marginLeft", category: "css", inputOnly: true, patchSpellings: ["margin-left"] },
  { key: "marginInline", category: "css", inputOnly: true, patchSpellings: ["margin-inline"] },
  { key: "marginBlock", category: "css", inputOnly: true, patchSpellings: ["margin-block"] },
  {
    key: "grid-area",
    category: "css",
    inputOnly: true,
    patchSpellings: ["grid-area"],
    patchCleanup: { deleteKeys: ["grid-area"] }
  },
  { key: "grid-column", category: "css", patchSpellings: ["grid-column"] },
  { key: "grid-row", category: "css", patchSpellings: ["grid-row"] },

  { key: "content", category: "dsl-primitive" },
  { key: "style", publishedKey: "(flattened)", category: "css" },
  { key: "text", category: "dsl-primitive", inputOnly: true },
  { key: "textColor", category: "css", inputOnly: true },
  { key: "outline", category: "dsl-primitive" },

  { key: "assetId", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "asset", category: "dsl-primitive", inputOnly: true },

  {
    key: "borderRadius",
    publishedKey: "border-radius",
    category: "css",
    overridable: "borderRadius",
    tokenBindable: "borderRadius",
    patchSpellings: ["border-radius"],
    patchCleanup: {
      triggers: ["border-radius", "borderRadius"],
      deleteKeys: ["borderRadius", "borderRadiusY", "borderRadiusExpr"]
    }
  },
  { key: "borderRadiusY", publishedKey: "border-radius", category: "css" },
  { key: "borderRadiusExpr", publishedKey: "border-radius", category: "css" },
  { key: "border-top-left-radius", category: "css", inputOnly: true, schemaPublished: true, overridable: "borderRadius", patchSpellings: ["border-top-left-radius"] },
  { key: "border-top-right-radius", category: "css", inputOnly: true, schemaPublished: true, overridable: "borderRadius", patchSpellings: ["border-top-right-radius"] },
  { key: "border-bottom-right-radius", category: "css", inputOnly: true, schemaPublished: true, overridable: "borderRadius", patchSpellings: ["border-bottom-right-radius"] },
  { key: "border-bottom-left-radius", category: "css", inputOnly: true, schemaPublished: true, overridable: "borderRadius", patchSpellings: ["border-bottom-left-radius"] },

  { key: "fills", category: "dsl-primitive" },
  { key: "backgroundColor", category: "css", inputOnly: true, overridable: "fills", patchSpellings: ["background-color"] },
  { key: "background", category: "css", inputOnly: true, schemaPublished: true, overridable: "fills", patchSpellings: ["background"] },
  { key: "color", category: "css", inputOnly: true, schemaPublished: true },
  { key: "alpha", category: "dsl-primitive", inputOnly: true, schemaPublished: true },

  { key: "d", category: "dsl-primitive", patchCleanup: { triggers: ["d", "path", "pathData"], deleteKeys: ["network"] } },
  { key: "network", category: "dsl-primitive", patchCleanup: { deleteKeys: ["d", "path", "pathData"] } },
  { key: "path", category: "dsl-primitive", inputOnly: true },
  { key: "pathData", category: "dsl-primitive", inputOnly: true },
  { key: "viewBox", category: "dsl-primitive", inputOnly: true, patchFoldKebab: true, patchSpellings: ["view-box"] },
  { key: "whiteSpace", category: "css", inputOnly: true, patchFoldKebab: true, patchSpellings: ["white-space"] },
  {
    key: "fillRule",
    publishedKey: "fill-rule",
    category: "css",
    patchCleanup: { triggers: ["fill-rule", "fillRule"], deleteKeys: ["fillRule"] }
  },

  { key: "strokes", category: "dsl-primitive" },
  { key: "border", category: "css", inputOnly: true, schemaPublished: true, overridable: "strokes", patchSpellings: ["border"] },
  { key: "borderColor", category: "css", inputOnly: true, overridable: "strokes", patchSpellings: ["border-color"] },
  { key: "borderWidth", category: "css", inputOnly: true, overridable: "strokes", patchSpellings: ["border-width"] },
  { key: "borderStyle", category: "css", inputOnly: true, overridable: "strokes", patchSpellings: ["border-style"] },
  { key: "strokeWidth", category: "css", inputOnly: true, overridable: "strokes", patchSpellings: ["stroke-width"] },
  { key: "border-top", category: "css", inputOnly: true, schemaPublished: true, overridable: "strokes", patchSpellings: ["border-top"] },
  { key: "border-right", category: "css", inputOnly: true, schemaPublished: true, overridable: "strokes", patchSpellings: ["border-right"] },
  { key: "border-bottom", category: "css", inputOnly: true, schemaPublished: true, overridable: "strokes", patchSpellings: ["border-bottom"] },
  { key: "border-left", category: "css", inputOnly: true, schemaPublished: true, overridable: "strokes", patchSpellings: ["border-left"] },
  { key: "borderTopWidth", category: "css", inputOnly: true, overridable: "strokes", patchSpellings: ["border-top-width"] },
  { key: "borderRightWidth", category: "css", inputOnly: true, overridable: "strokes", patchSpellings: ["border-right-width"] },
  { key: "borderBottomWidth", category: "css", inputOnly: true, overridable: "strokes", patchSpellings: ["border-bottom-width"] },
  { key: "borderLeftWidth", category: "css", inputOnly: true, overridable: "strokes", patchSpellings: ["border-left-width"] },
  { key: "borderTopColor", category: "css", inputOnly: true, overridable: "strokes", patchSpellings: ["border-top-color"] },
  { key: "borderRightColor", category: "css", inputOnly: true, overridable: "strokes", patchSpellings: ["border-right-color"] },
  { key: "borderBottomColor", category: "css", inputOnly: true, overridable: "strokes", patchSpellings: ["border-bottom-color"] },
  { key: "borderLeftColor", category: "css", inputOnly: true, overridable: "strokes", patchSpellings: ["border-left-color"] },
  { key: "borderTopStyle", category: "css", inputOnly: true, overridable: "strokes", patchSpellings: ["border-top-style"] },
  { key: "borderRightStyle", category: "css", inputOnly: true, overridable: "strokes", patchSpellings: ["border-right-style"] },
  { key: "borderBottomStyle", category: "css", inputOnly: true, overridable: "strokes", patchSpellings: ["border-bottom-style"] },
  { key: "borderLeftStyle", category: "css", inputOnly: true, overridable: "strokes", patchSpellings: ["border-left-style"] },

  { key: "from", category: "dsl-primitive" },
  { key: "to", category: "dsl-primitive" },
  { key: "children", category: "dsl-primitive" },
  { key: "arrow", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "arrowhead", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },

  {
    key: "overflow",
    publishedKey: "overflow",
    category: "css",
    patchCleanup: { triggers: ["overflow", "clip"], deleteKeys: ["overflowX", "overflowY", "overflow-x", "overflow-y"] }
  },
  { key: "overflowX", publishedKey: "overflow-x", category: "css", overridable: "overflowX", patchFoldKebab: true, patchSpellings: ["overflow-x"] },
  { key: "overflowY", publishedKey: "overflow-y", category: "css", overridable: "overflowY", patchFoldKebab: true, patchSpellings: ["overflow-y"] },
  { key: "scrollX", publishedKey: "scroll-x", category: "css", overridable: "scrollX" },
  { key: "scrollY", publishedKey: "scroll-y", category: "css", overridable: "scrollY" },
  { key: "scrollBehavior", publishedKey: "scroll-behavior", category: "css", overridable: "scrollBehavior" },
  { key: "boxSizing", category: "css", inputOnly: true },
  { key: "flex", category: "css", inputOnly: true, schemaPublished: true, patchSpellings: ["flex"] },
  { key: "flex-grow", category: "css", patchSpellings: ["flex-grow"] },
  { key: "flexGrow", publishedKey: "flex-grow", category: "css", inputOnly: true },
  { key: "padding", category: "css", tokenBindable: "padding" },
  { key: "paddingTop", category: "css", inputOnly: true, patchSpellings: ["padding-top"] },
  { key: "paddingRight", category: "css", inputOnly: true, patchSpellings: ["padding-right"] },
  { key: "paddingBottom", category: "css", inputOnly: true, patchSpellings: ["padding-bottom"] },
  { key: "paddingLeft", category: "css", inputOnly: true, patchSpellings: ["padding-left"] },
  { key: "paddingInline", category: "css", inputOnly: true, patchSpellings: ["padding-inline"] },
  { key: "paddingBlock", category: "css", inputOnly: true, patchSpellings: ["padding-block"] },
  { key: "overlap", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },

  { key: "display", category: "css" },
  { key: "flex-direction", category: "css" },
  { key: "justify-content", category: "css" },
  { key: "align-items", category: "css" },
  { key: "align-content", category: "css" },
  { key: "place-items", category: "css", inputOnly: true, schemaPublished: true },
  { key: "place-content", category: "css", inputOnly: true, schemaPublished: true },
  { key: "aspect-ratio", category: "css", inputOnly: true, schemaPublished: true },
  { key: "inset", category: "css", inputOnly: true, schemaPublished: true },
  { key: "right", category: "css", inputOnly: true, schemaPublished: true },
  { key: "bottom", category: "css", inputOnly: true, schemaPublished: true },
  { key: "flex-wrap", category: "css" },
  { key: "row-gap", category: "css" },
  { key: "column-gap", category: "css" },
  { key: "grid-template-columns", category: "css" },
  { key: "grid-template-rows", category: "css" },
  { key: "grid-auto-flow", category: "css" },
  { key: "masonry", category: "css" },
  { key: "columns-mode", category: "css" },
  { key: "column-width-min", category: "css" },

  { key: "minWidth", publishedKey: "min-width", category: "css" },
  { key: "maxWidth", publishedKey: "max-width", category: "css" },
  { key: "minHeight", publishedKey: "min-height", category: "css" },
  { key: "maxHeight", publishedKey: "max-height", category: "css" },

  { key: "componentId", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "overrides", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "setId", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "variantProperties", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "variantGroupProperties", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "fillStyleId", category: "bookkeeping", noCssReason: BOOKKEEPING_REASON },
  { key: "strokeStyleId", category: "bookkeeping", noCssReason: BOOKKEEPING_REASON },
  { key: "effectStyleId", category: "bookkeeping", noCssReason: BOOKKEEPING_REASON },
  { key: "textStyleId", category: "bookkeeping", noCssReason: BOOKKEEPING_REASON },

  {
    key: "blendMode",
    publishedKey: "mix-blend-mode",
    category: "css",
    overridable: "blendMode",
    patchCleanup: { triggers: ["mix-blend-mode", "blendMode", "blend"], deleteKeys: ["blendMode", "blend"] }
  },
  { key: "blend", category: "css", inputOnly: true, overridable: "blendMode" },
  { key: "mix-blend-mode", category: "css", inputOnly: true, schemaPublished: true, overridable: "blendMode" },
  { key: "fillEnabled", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "onPath", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "interactions", category: "bookkeeping", noCssReason: BOOKKEEPING_REASON },
  { key: "hover", category: "bookkeeping", noCssReason: BOOKKEEPING_REASON },
  { key: "pressed", category: "bookkeeping", noCssReason: BOOKKEEPING_REASON },
  { key: "stateTransition", category: "bookkeeping", noCssReason: BOOKKEEPING_REASON },
  { key: "followParentState", category: "bookkeeping", noCssReason: BOOKKEEPING_REASON },
  { key: "slide", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },

  { key: "sides", category: "dsl-primitive" },
  { key: "sweep", category: "dsl-primitive" },
  { key: "innerRadius", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "startAngle", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "gap", category: "css" },
  { key: "points", category: "dsl-primitive" },
  { key: "cornerSmoothing", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "dx", category: "dsl-primitive" },
  { key: "dy", category: "dsl-primitive" },
  { key: "sizeOverride", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "instanceScale", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "collapsed", category: "dsl-primitive" },
  { key: "section", category: "dsl-primitive" },
  { key: "booleanOp", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "spans", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },

  { key: "autoplay", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "loop", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "muted", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "controls", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "posterAssetId", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "src", category: "dsl-primitive" },
  { key: "srcdoc", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "cachedTitle", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "cachedFavicon", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON },
  { key: "alwaysLive", category: "dsl-primitive", noCssReason: PRIMITIVE_REASON }
];

export const REGISTRY_CANONICAL_KEYS: ReadonlySet<string> = new Set(
  ELEMENT_PROPERTY_REGISTRY.map((p) => p.key)
);

export const REGISTRY_CSS_KEY_MAP: Readonly<Record<string, string>> = Object.fromEntries(
  ELEMENT_PROPERTY_REGISTRY.filter((p) => p.publishedKey !== undefined).map((p) => [p.key, p.publishedKey!])
);

export const REGISTRY_NO_CSS_EQUIVALENT: Readonly<Record<string, string>> = Object.fromEntries(
  ELEMENT_PROPERTY_REGISTRY.filter((p) => p.publishedKey === undefined && (p.inputOnly || p.noCssReason !== undefined))
    .filter((p) => p.noCssReason !== undefined || /[a-z][A-Z]/.test(p.key) || p.key === "link")
    .map((p) => [p.key, p.inputOnly ? INPUT_ONLY_REASON : p.noCssReason!])
);

export const REGISTRY_INPUT_ONLY_KEYS: ReadonlySet<string> = new Set(
  ELEMENT_PROPERTY_REGISTRY.filter((p) => p.inputOnly && !p.schemaPublished).map((p) => p.key)
);

export const REGISTRY_PATCH_KEY_FOLD: Readonly<Record<string, string>> = Object.fromEntries(
  ELEMENT_PROPERTY_REGISTRY.filter((p) => p.patchFoldKebab).map((p) => [
    p.key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`),
    p.key
  ])
);

export const REGISTRY_PATCH_SPELLINGS: readonly string[] = [
  ...ELEMENT_PROPERTY_REGISTRY.flatMap((p) => p.patchSpellings ?? []),
  "clip"
];

export const REGISTRY_PATCH_CLEANUP_GROUPS: ReadonlyArray<{
  triggers: readonly string[];
  deleteKeys: readonly string[];
}> = ELEMENT_PROPERTY_REGISTRY.filter((p) => p.patchCleanup !== undefined).map((p) => ({
  triggers: p.patchCleanup!.triggers ?? [p.key],
  deleteKeys: p.patchCleanup!.deleteKeys
}));

const OVERRIDABLE_BY_CANON = new Map<string, string>();
for (const p of ELEMENT_PROPERTY_REGISTRY) {
  if (!p.overridable) continue;
  OVERRIDABLE_BY_CANON.set(canonicalKey(p.key), p.overridable);
  if (p.publishedKey && p.publishedKey !== "(flattened)") {
    OVERRIDABLE_BY_CANON.set(canonicalKey(p.publishedKey), p.overridable);
  }
  for (const s of p.patchSpellings ?? []) {
    OVERRIDABLE_BY_CANON.set(canonicalKey(s), p.overridable);
  }
}
OVERRIDABLE_BY_CANON.set("clip", "overflow");

export function registryOverridableKeyOf(canon: string): string | undefined {
  return OVERRIDABLE_BY_CANON.get(canon);
}
