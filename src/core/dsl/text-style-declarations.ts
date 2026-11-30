import type { TextStyle, TextStyleDeclaration } from "./types";

export const TEXT_STYLE_KEYS = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "lineHeight",
  "letterSpacing",
  "textDecoration",
  "textTransform"
] as const satisfies readonly (keyof TextStyle)[];

const OWNED: ReadonlySet<string> = new Set<string>([...TEXT_STYLE_KEYS, "tokenBindings"]);

const REFUSALS: Record<string, string> = {
  color: "ink is the layer's fills",
  align: "alignment places the layer's box",
  verticalAlign: "alignment places the layer's box",
  maxLines: "clipping is the layer's box",
  textOverflow: "clipping is the layer's box",
  fontVariantNumeric: "figures are the layer's",
  textShadow: "a shadow belongs to the layer, or to an effect style"
};

export function textStyleRefusal(key: string): string {
  return REFUSALS[key] ?? "not a declaration a text style owns";
}

export function withTextStyleDeclaration(style: TextStyle | undefined, declaration: TextStyleDeclaration): TextStyle {
  const next = { ...(style ?? {}) } as Record<string, unknown>;
  for (const key of TEXT_STYLE_KEYS) delete next[key];
  return { ...next, ...declaration } as unknown as TextStyle;
}

export function toTextStyleDeclaration(style: TextStyle): {
  declaration: TextStyleDeclaration;
  dropped: string[];
} {
  const declaration: Record<string, unknown> = {};
  const dropped: string[] = [];
  for (const [key, value] of Object.entries(style)) {
    if (value === undefined) continue;
    if (OWNED.has(key)) declaration[key] = value;
    else dropped.push(key);
  }
  return { declaration: declaration as unknown as TextStyleDeclaration, dropped };
}
