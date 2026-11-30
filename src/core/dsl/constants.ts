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

export const DEFAULT_DASH: readonly number[] = [6, 4];
