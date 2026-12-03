
import type { DesignStyle, Paint, PaintStack, TextStyle } from "../dsl/types";
import { createEffectStyle, createLayoutGuideStyle, createPaintStyle, createTextStyle } from "../interactions/style-ops";
import { mapFigmaLayoutGuides } from "./figma-guides";
import { figmaColor, mapFigmaEffects, mapFigmaFills, type ImageRefResolver } from "./figma-paint";
import { textStyleOf } from "./figma-text";
import type { FigmaEffect, FigmaPaint, FigmaStyle, FigmaTypeStyle, FigmaVariableAlias } from "./figma-types";
import type { FigmaTokens } from "./figma-tokens";

export interface FigmaStyleOptions {
  styles?: readonly DesignStyle[];
  resolve?: ImageRefResolver;
}

export interface FigmaStyleIndex {
  readonly styles: DesignStyle[];
  readonly links: number;
  readonly unsupported: Array<{ id: string; name: string; styleType: string }>;
  link: (figmaStyleId: string | undefined) => string | undefined;
}

const isAlias = (value: unknown): value is FigmaVariableAlias =>
  Boolean(value) && typeof value === "object" && typeof (value as FigmaVariableAlias).id === "string";

const aliasOf = (value: unknown): FigmaVariableAlias | undefined => (isAlias(value) ? value : undefined);

const aliasList = (value: unknown): Array<FigmaVariableAlias | null> | undefined =>
  Array.isArray(value) ? (value as Array<FigmaVariableAlias | null>) : undefined;

const firstSolid = (fills: FigmaPaint[] | undefined): string | undefined => {
  const paint = (fills ?? []).find((f) => f.visible !== false);
  if (!paint || paint.type !== "SOLID" || !paint.color) return undefined;
  return figmaColor(paint.color, paint.opacity ?? 1);
};

function shapeOf(style: DesignStyle): unknown {
  switch (style.styleType) {
    case "paint":
      return style.paints;
    case "text":
      return style.style;
    case "effect":
      return style.effects;
    case "stroke":
      return style.strokes;
    case "layoutGuide":
      return style.guides;
  }
}

export function createFigmaStyles(
  payload: Record<string, FigmaStyle> | FigmaStyle[] | undefined,
  tokens: FigmaTokens | undefined,
  options: FigmaStyleOptions = {}
): FigmaStyleIndex {
  const byId = new Map<string, FigmaStyle>();
  const byFigmaId = new Map<string, string>();
  const failed = new Set<string>();
  const minted: DesignStyle[] = [];
  const unsupported: FigmaStyleIndex["unsupported"] = [];
  let links = 0;

  const entries: Array<[string | undefined, FigmaStyle]> = Array.isArray(payload)
    ? payload.map((def) => [undefined, def])
    : payload && typeof payload === "object"
      ? Object.entries(payload)
      : [];
  for (const [entryKey, def] of entries) {
    if (!def || typeof def !== "object") continue;
    const id = typeof def.id === "string" && def.id ? def.id : entryKey;
    if (!id) continue;
    const normalized = def.id === id ? def : { ...def, id };
    byId.set(id, normalized);
    if (entryKey) byId.set(entryKey, normalized);
    if (def.key) byId.set(def.key, normalized);
  }

  const styleName = (style: FigmaStyle): string => (style.name ?? "").trim() || "Style";

  const reuse = (name: string, styleType: string, shape: unknown): DesignStyle | undefined =>
    (options.styles ?? []).find(
      (style) => style.name === name && style.styleType === styleType && JSON.stringify(shapeOf(style)) === JSON.stringify(shape)
    );

  const keep = (made: DesignStyle): string => {
    minted.push(made);
    return made.id;
  };

  const mintPaint = (style: FigmaStyle): string | undefined => {
    const source = Array.isArray(style.paints) ? style.paints : undefined;
    const paints = mapFigmaFills(source, options.resolve);
    if (!paints) return undefined;

    const positional = aliasList(style.boundVariables?.paints) ?? aliasList(style.boundVariables?.fills);
    for (let i = 0; i < paints.length; i++) {
      const bound = aliasOf((source?.[i] as { boundVariables?: { color?: unknown } } | undefined)?.boundVariables?.color);
      const alias = bound ?? (positional ? aliasOf(positional[i]) : undefined);
      const tokenId = alias && tokens?.token(alias.id);
      if (tokenId) paints[i] = { ...(paints[i] as Paint), tokenId } as Paint;
    }

    const name = styleName(style);
    const found = reuse(name, "paint", paints);
    return found ? found.id : keep(createPaintStyle(name, paints as PaintStack));
  };

  const mintText = (style: FigmaStyle): string | undefined => {
    const type: FigmaTypeStyle = {
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      italic: style.italic,
      letterSpacing: style.letterSpacing,
      lineHeightPx: style.lineHeightPx,
      lineHeightPercent: style.lineHeightPercent,
      textCase: style.textCase,
      textDecoration: style.textDecoration
    };
    const text: TextStyle = textStyleOf(type, firstSolid(style.fills));

    const bindings: Record<string, string> = {};
    for (const [field, key] of [
      ["fontSize", "fontSize"],
      ["letterSpacing", "letterSpacing"]
    ] as const) {
      const alias = aliasOf(style.boundVariables?.[key]);
      const tokenId = alias && tokens?.token(alias.id);
      if (tokenId) bindings[field] = tokenId;
    }
    if (Object.keys(bindings).length > 0) text.tokenBindings = bindings;

    const name = styleName(style);
    const found = reuse(name, "text", text);
    return found ? found.id : keep(createTextStyle(name, text));
  };

  const mintEffect = (style: FigmaStyle): string | undefined => {
    const source = Array.isArray(style.effects) ? (style.effects as FigmaEffect[]) : undefined;
    const effects = mapFigmaEffects(source);
    if (!effects) return undefined;

    const drawn = (source ?? []).filter((e) => e.visible !== false);
    if (drawn.length === effects.length) {
      for (let i = 0; i < effects.length; i++) {
        const aliases = drawn[i]?.boundVariables as Record<string, unknown> | undefined;
        if (!aliases) continue;
        const color = aliasOf(aliases.color);
        const colorToken = color && tokens?.token(color.id);
        const bindings: Record<string, string> = {};
        const radiusField = (effects[i] as { type?: string }).type === "liquid-glass" ? "frost" : "blur";
        for (const [figmaKey, fishField] of [
          ["radius", radiusField],
          ["spread", "spread"]
        ] as const) {
          const alias = aliasOf(aliases[figmaKey]);
          const tokenId = alias && tokens?.token(alias.id);
          if (tokenId) bindings[fishField] = tokenId;
        }
        const effect = effects[i] as unknown as Record<string, unknown>;
        if (colorToken) effect.tokenId = colorToken;
        if (Object.keys(bindings).length > 0) effect.tokenBindings = bindings;
      }
    }

    const name = styleName(style);
    const found = reuse(name, "effect", effects);
    return found ? found.id : keep(createEffectStyle(name, effects));
  };

  const mintLayoutGuide = (style: FigmaStyle): string | undefined => {
    const source = Array.isArray(style.layoutGrids) ? style.layoutGrids : undefined;
    if (!source || source.length === 0) return undefined;
    const guides = mapFigmaLayoutGuides(source);
    if (guides.length === 0) return undefined;

    const name = styleName(style);
    const found = reuse(name, "layoutGuide", guides);
    return found ? found.id : keep(createLayoutGuideStyle(name, guides));
  };

  const mint = (style: FigmaStyle): string | undefined => {
    switch ((style.styleType ?? "").toUpperCase()) {
      case "PAINT":
      case "FILL":
        return mintPaint(style);
      case "TEXT":
        return mintText(style);
      case "EFFECT":
        return mintEffect(style);
      case "GRID":
        return mintLayoutGuide(style);
      default:
        unsupported.push({ id: style.id, name: styleName(style), styleType: style.styleType ?? "UNKNOWN" });
        return undefined;
    }
  };

  return {
    get styles(): DesignStyle[] {
      return minted;
    },
    get links(): number {
      return links;
    },
    unsupported,
    link: (figmaStyleId) => {
      if (!figmaStyleId || failed.has(figmaStyleId)) return undefined;
      let fishId = byFigmaId.get(figmaStyleId);
      if (!fishId) {
        const def = byId.get(figmaStyleId);
        if (!def) return undefined;
        fishId = mint(def);
        if (!fishId) {
          failed.add(figmaStyleId);
          return undefined;
        }
        byFigmaId.set(def.id, fishId);
        if (def.key) byFigmaId.set(def.key, fishId);
      }
      links += 1;
      return fishId;
    }
  };
}
