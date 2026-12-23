import type { Paint } from "../core/dsl/types";
import { t } from "../i18n";


export type GradientKind = Extract<Paint["type"], `${string}-gradient`>;
export type PaintKind = Paint["type"];

export const GRADIENT_KINDS: GradientKind[] = [
  "linear-gradient",
  "radial-gradient",
  "angular-gradient",
  "diamond-gradient"
];

export const isGradientKind = (kind: PaintKind): kind is GradientKind =>
  (GRADIENT_KINDS as PaintKind[]).includes(kind);

export type PaintTab = "solid" | "gradient" | "image" | "pattern" | "shader";

export const ALL_PAINT_TABS: PaintTab[] = ["solid", "gradient", "image", "pattern", "shader"];

export const COLOR_TABS: PaintTab[] = ["solid", "gradient"];

export const STROKE_PAINT_TABS: PaintTab[] = ["solid", "gradient", "pattern", "shader"];

export const tabOf = (kind: PaintKind): PaintTab => (isGradientKind(kind) ? "gradient" : kind);

const TAB_LABEL_KEY: Record<PaintTab, string> = {
  solid: "paint.solid",
  gradient: "paint.gradient",
  image: "paint.image",
  pattern: "paint.pattern",
  shader: "paint.shader"
};

const GRADIENT_LABEL_KEY: Record<GradientKind, string> = {
  "linear-gradient": "paint.linear",
  "radial-gradient": "paint.radial",
  "angular-gradient": "paint.angular",
  "diamond-gradient": "paint.diamond"
};

const GRADIENT_LONG_LABEL_KEY: Record<GradientKind, string> = {
  "linear-gradient": "paint.linearGradient",
  "radial-gradient": "paint.radialGradient",
  "angular-gradient": "paint.angularGradient",
  "diamond-gradient": "paint.diamondGradient"
};

export const tabLabel = (tab: PaintTab) => t(TAB_LABEL_KEY[tab]);

export const gradientKindLabel = (kind: GradientKind) => t(GRADIENT_LABEL_KEY[kind]);

export const gradientKindLongLabel = (kind: GradientKind) => t(GRADIENT_LONG_LABEL_KEY[kind]);
