
import type {
  ColorToken,
  DesignToken,
  DocumentMode,
  NumberToken,
  NumberTokenCategory
} from "../dsl/types";
import { createNumberToken } from "../interactions/number-token-ops";
import { createColorToken } from "../interactions/token-ops";
import { composeColorAlpha } from "../geometry/color-utils";
import { DEFAULT_THEME } from "../dsl/token-value";
import { figmaColor } from "./figma-paint";
import type {
  FigmaNode,
  FigmaVariable,
  FigmaVariableAlias,
  FigmaVariableCollection,
  FigmaVariableValue
} from "./figma-types";

export const DARK_MODE: DocumentMode = { id: "dark", name: "Dark" };

const SCALAR_FIELDS: Record<string, string> = {
  cornerRadius: "borderRadius",
  topLeftRadius: "borderRadius",
  topRightRadius: "borderRadius",
  bottomRightRadius: "borderRadius",
  bottomLeftRadius: "borderRadius",
  itemSpacing: "gap",
  strokeWeight: "strokeWidth",
  fontSize: "fontSize",
  letterSpacing: "letterSpacing",
  width: "width",
  height: "height"
};

const PADDINGS = ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"] as const;

export interface FigmaTokensOptions {
  tokens?: readonly DesignToken[];
}

export interface FigmaTokens {
  readonly tokens: DesignToken[];
  readonly colorModes: DocumentMode[];
  readonly numberModes: DocumentMode[];
  readonly bound: number;
  token: (variableId: string) => string | undefined;
  lookup: (node: FigmaNode) => FigmaTokenLookup;
  explicitModes: (node: FigmaNode) => { themeMode?: string; numberMode?: string };
}

export interface FigmaTokenLookup {
  paint: (channel: "fills" | "strokes", index: number) => string | undefined;
  scalars: () => Array<{ field: string; tokenId: string }>;
}

const isAlias = (value: unknown): value is FigmaVariableAlias =>
  Boolean(value) && typeof value === "object" && typeof (value as FigmaVariableAlias).id === "string";

const isColorValue = (value: unknown): value is { r: number; g: number; b: number; a?: number } =>
  Boolean(value) && typeof value === "object" && typeof (value as { r?: number }).r === "number";

function colorOf(value: FigmaVariableValue): { color: string; opacity?: number } | undefined {
  if (!isColorValue(value)) return undefined;
  const hex = figmaColor({ r: value.r, g: value.g, b: value.b, a: 1 }).toUpperCase();
  const alpha = value.a ?? 1;
  return alpha < 1 ? { color: hex, opacity: alpha } : { color: hex };
}

function hexOf(color: { color: string; opacity?: number }): string {
  return color.opacity !== undefined && color.opacity < 1
    ? composeColorAlpha(color.color.slice(0, 7), Math.round(color.opacity * 100))
    : color.color;
}

function numberOf(value: FigmaVariableValue): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function categoryOf(name: string): NumberTokenCategory {
  const lower = name.toLowerCase();
  if (lower.includes("radius")) return "radius";
  if (/space|spacing|gap|pad|margin|inset/.test(lower)) return "spacing";
  if (/font|text|type|leading|tracking/.test(lower)) return "typography";
  if (/border|stroke|outline|ring|weight/.test(lower)) return "stroke";
  if (/shadow|blur|elevation/.test(lower)) return "effect";
  return "size";
}

function modeIdOf(mode: { modeId: string; name?: string }): string {
  const name = (mode.name ?? "").trim();
  if (/dark/i.test(name) && !/light/i.test(name)) return DARK_MODE.id;
  return `mode_${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || mode.modeId.replace(/[^a-zA-Z0-9]/g, "")}`;
}

export function createFigmaTokens(
  variables: readonly FigmaVariable[] | undefined,
  collections: readonly FigmaVariableCollection[] | undefined,
  options: FigmaTokensOptions = {}
): FigmaTokens {
  const byId = new Map<string, FigmaVariable>();
  const collectionAxes = new Map<string, Set<"color" | "number">>();
  for (const variable of variables ?? []) {
    byId.set(variable.id, variable);
    if (!variable.variableCollectionId) continue;
    let axes = collectionAxes.get(variable.variableCollectionId);
    if (!axes) {
      axes = new Set();
      collectionAxes.set(variable.variableCollectionId, axes);
    }
    if (variable.resolvedType === "COLOR") axes.add("color");
    else if (variable.resolvedType === "FLOAT") axes.add("number");
    else if (variable.valuesByMode) {
      const sample = Object.values(variable.valuesByMode)[0];
      if (isColorValue(sample)) axes.add("color");
      else if (numberOf(sample) !== undefined) axes.add("number");
    }
  }

  const collectionById = new Map<string, FigmaVariableCollection>();
  for (const collection of collections ?? []) collectionById.set(collection.id, collection);

  const minted: DesignToken[] = [];
  const byVariable = new Map<string, DesignToken>();
  const colorModes = new Map<string, DocumentMode>();
  const numberModes = new Map<string, DocumentMode>();
  let bound = 0;

  const resolve = (id: string, modeId: string | undefined, depth = 0): { owner: string; value: FigmaVariableValue } | undefined => {
    if (depth > 8) return undefined;
    const variable = byId.get(id);
    if (!variable?.valuesByMode) return undefined;
    const modesOf = collectionById.get(variable.variableCollectionId ?? "")?.modes;
    const key = modeId ?? collectionById.get(variable.variableCollectionId ?? "")?.defaultModeId;
    const chosen = (key && variable.valuesByMode[key]) ?? variable.valuesByMode[Object.keys(variable.valuesByMode)[0]];
    if (chosen === undefined) return undefined;
    if (isAlias(chosen)) return resolve(chosen.id, modeId, depth + 1);
    return { owner: id, value: chosen };
  };

  const reuse = (name: string, matches: (token: DesignToken) => boolean): DesignToken | undefined => {
    for (const token of options.tokens ?? []) {
      if (token.name === name && matches(token)) return token;
    }
    return undefined;
  };

  const tokenFor = (id: string): DesignToken | undefined => {
    const variable = byId.get(id);
    if (!variable) return undefined;
    const collection = collectionById.get(variable.variableCollectionId ?? "");
    const base = resolve(id, collection?.defaultModeId);
    if (!base) return undefined;

    const owner = base.owner;
    const known = byVariable.get(owner);
    if (known) {
      byVariable.set(id, known);
      return known;
    }

    const named = byId.get(owner) ?? variable;
    const owned = collectionById.get(named.variableCollectionId ?? "");
    const name = (named.name ?? "").trim() || "Token";

    const color = colorOf(base.value);
    if (color) {
      const hex = hexOf(color);
      const found = reuse(
        name,
        (entry): entry is ColorToken => entry.type === "color" && entry.value === hex
      );
      const token = found ?? createColorToken(name, hex);
      if (!found) minted.push(token);
      byVariable.set(owner, token);
      byVariable.set(id, token);
      applyColorModes(token as ColorToken, named, owned);
      return token;
    }

    const number = numberOf(base.value);
    if (number !== undefined) {
      const category = categoryOf(name);
      const found = reuse(
        name,
        (entry): entry is NumberToken => entry.type === "number" && entry.value === number
      );
      const token = found ?? createNumberToken(name, number, category);
      if (!found) minted.push(token);
      byVariable.set(owner, token);
      byVariable.set(id, token);
      applyNumberModes(token as NumberToken, named, owned);
      return token;
    }

    return undefined;
  };

  const otherModes = (collection: FigmaVariableCollection | undefined): Array<{ modeId: string; id: string; name: string }> => {
    const list: Array<{ modeId: string; id: string; name: string }> = [];
    for (const mode of collection?.modes ?? []) {
      if (mode.modeId === collection?.defaultModeId) continue;
      list.push({ modeId: mode.modeId, id: modeIdOf(mode), name: (mode.name ?? "").trim() || "Mode" });
    }
    return list;
  };

  const register = (registry: Map<string, DocumentMode>, mode: { id: string; name: string }): void => {
    if (!registry.has(mode.id)) registry.set(mode.id, { id: mode.id, name: mode.name });
  };

  const applyColorModes = (token: ColorToken, variable: FigmaVariable, collection: FigmaVariableCollection | undefined): void => {
    for (const mode of otherModes(collection)) {
      const resolved = resolve(variable.id, mode.modeId);
      const color = resolved ? colorOf(resolved.value) : undefined;
      if (!color) continue;
      const hex = hexOf(color);
      if (hex === token.value) continue;
      token.modes = { ...(token.modes ?? {}), [mode.id]: hex };
      register(colorModes, mode);
    }
  };

  const applyNumberModes = (token: NumberToken, variable: FigmaVariable, collection: FigmaVariableCollection | undefined): void => {
    for (const mode of otherModes(collection)) {
      const resolved = resolve(variable.id, mode.modeId);
      const value = resolved ? numberOf(resolved.value) : undefined;
      if (value === undefined || value === token.value) continue;
      token.modes = { ...(token.modes ?? {}), [mode.id]: value };
      register(numberModes, mode);
    }
  };

  const aliasAt = (channel: "fills" | "strokes", index: number, node: FigmaNode): FigmaVariableAlias | undefined => {
    const boundList = node.boundVariables?.[channel];
    if (!Array.isArray(boundList)) return undefined;
    const paints = node[channel];
    if (!Array.isArray(paints)) return undefined;
    let cursor = -1;
    for (let i = 0; i < paints.length; i++) {
      if ((paints[i] as { visible?: boolean } | undefined)?.visible === false) continue;
      cursor += 1;
      if (cursor === index) {
        const entry = boundList[i];
        return isAlias(entry) ? entry : undefined;
      }
    }
    return undefined;
  };

  return {
    tokens: minted,
    get colorModes(): DocumentMode[] {
      return [...colorModes.values()];
    },
    get numberModes(): DocumentMode[] {
      return [...numberModes.values()];
    },
    get bound(): number {
      return bound;
    },
    token: (variableId) => tokenFor(variableId)?.id,
    lookup(node: FigmaNode): FigmaTokenLookup {
      return {
        paint: (channel, index) => {
          const alias = aliasAt(channel, index, node);
          if (!alias) return undefined;
          const token = tokenFor(alias.id);
          if (!token) return undefined;
          bound += 1;
          return token.id;
        },
        scalars: () => {
          const out: Array<{ field: string; tokenId: string }> = [];
          const bindings = node.boundVariables ?? {};

          const paddingIds = PADDINGS.map((key) => (isAlias(bindings[key]) ? bindings[key].id : undefined));
          if (paddingIds.every((id): id is string => typeof id === "string") && new Set(paddingIds).size === 1) {
            const token = tokenFor(paddingIds[0] as string);
            if (token) out.push({ field: "padding", tokenId: token.id });
          }

          for (const [key, value] of Object.entries(bindings)) {
            if (PADDINGS.includes(key as (typeof PADDINGS)[number])) continue;
            if (!isAlias(value)) continue;
            const field = SCALAR_FIELDS[key];
            if (!field) continue;
            const token = tokenFor(value.id);
            if (!token) continue;
            out.push({ field, tokenId: token.id });
          }

          bound += out.length;
          return out;
        }
      };
    },
    explicitModes(node: FigmaNode): { themeMode?: string; numberMode?: string } {
      const raw = node.explicitVariableModes;
      if (!raw || typeof raw !== "object") return {};
      let themeMode: string | undefined;
      let numberMode: string | undefined;
      for (const [collectionId, figmaModeId] of Object.entries(raw)) {
        if (typeof figmaModeId !== "string" || !figmaModeId) continue;
        const collection = collectionById.get(collectionId);
        if (!collection?.modes || collection.modes.length <= 1) continue;
        const mode = collection.modes.find((m) => m.modeId === figmaModeId);
        if (!mode) continue;
        const fishMode = figmaModeId === collection.defaultModeId ? DEFAULT_THEME : modeIdOf(mode);
        const axes = collectionAxes.get(collectionId);
        if (!axes) continue;
        if (axes.has("color") && !themeMode) themeMode = fishMode;
        if (axes.has("number") && !numberMode) numberMode = fishMode;
      }
      return {
        ...(themeMode ? { themeMode } : {}),
        ...(numberMode ? { numberMode } : {})
      };
    }
  };
}
