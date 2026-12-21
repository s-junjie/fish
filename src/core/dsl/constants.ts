import { canonicalKey } from "./normalize/shared";
import type { OverridableProperty } from "./types";

export const STYLE_BINDING_FIELDS = [
  "fillStyleId",
  "strokeStyleId",
  "effectStyleId",
  "textStyleId",
  "layoutGuideStyleId"
] as const;

const OVERRIDABLE_PROPERTY_MAP: Record<OverridableProperty, true> = {
  content: true,
  style: true,
  spans: true,
  fills: true,
  strokes: true,
  effects: true,
  adjust: true,
  borderRadius: true,
  cornerSmoothing: true,
  blendMode: true,
  interactions: true,
  visible: true,
  opacity: true,
  fillEnabled: true,
  assetId: true,
  locked: true,
  overflow: true,
  componentId: true,
  fillStyleId: true,
  strokeStyleId: true,
  textStyleId: true,
  effectStyleId: true,
  tokenBindings: true,
  themeMode: true,
  numberMode: true,
  scrollX: true,
  scrollY: true,
  scrollBehavior: true
};

export const OVERRIDABLE_PROPERTIES = Object.keys(
  OVERRIDABLE_PROPERTY_MAP
) as readonly OverridableProperty[];

export const OVERRIDABLE_PROPERTY_SPELLINGS: Readonly<Record<OverridableProperty, string>> = {
  content: "content",
  style: "style",
  spans: "spans",
  fills: "fills",
  strokes: "strokes",
  effects: "effects",
  adjust: "adjust",
  borderRadius: "border-radius",
  cornerSmoothing: "cornerSmoothing",
  blendMode: "mix-blend-mode",
  interactions: "interactions",
  visible: "visibility",
  opacity: "opacity",
  fillEnabled: "fillEnabled",
  assetId: "assetId",
  locked: "locked",
  overflow: "overflow",
  componentId: "componentId",
  fillStyleId: "fillStyleId",
  strokeStyleId: "strokeStyleId",
  textStyleId: "textStyleId",
  effectStyleId: "effectStyleId",
  tokenBindings: "tokenBindings",
  themeMode: "themeMode",
  numberMode: "numberMode",
  scrollX: "scroll-x",
  scrollY: "scroll-y",
  scrollBehavior: "scroll-behavior"
};

export const OVERRIDABLE_PROPERTY_BY_ALIAS: ReadonlyMap<string, OverridableProperty> = (() => {
  const map = new Map<string, OverridableProperty>();
  for (const runtime of OVERRIDABLE_PROPERTIES) {
    map.set(canonicalKey(runtime), runtime);
    map.set(canonicalKey(OVERRIDABLE_PROPERTY_SPELLINGS[runtime]), runtime);
  }
  map.set(canonicalKey("blend"), "blendMode");
  return map;
})();

export const DEFAULT_DASH: readonly number[] = [6, 4];
