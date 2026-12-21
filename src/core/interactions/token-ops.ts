
import {
  ColorToken,
  ColorTokenValue,
  DesignDocument,
  DesignElement,
  DesignToken,
  GradientStop,
  Paint,
  Stroke
} from "../dsl/types";
import { isTokenAliasRef, TokenLookup } from "../dsl/token-value";
import { getActivePage } from "../dsl/document-ops";
import { STYLE_BINDING_FIELDS } from "../dsl/constants";
import { createId } from "../id";
import { parseColorAlpha } from "../geometry/color-utils";
import { resolveColorTokenHex } from "./style-sync";

export function colorTokensOf(tokens: readonly DesignToken[] | undefined): ColorToken[] {
  return (tokens ?? []).filter((token): token is ColorToken => token.type === "color");
}

export function colorTokenColor(
  token: ColorToken,
  theme?: string,
  tokens?: TokenLookup
): string {
  return resolveColorTokenHex(token, theme, tokens);
}

export function createColorToken(
  name: string,
  color: ColorTokenValue,
  description?: string
): ColorToken {
  return {
    id: createId("tok"),
    name: name.trim() || "Untitled Color Token",
    type: "color",
    value: color,
    ...(description?.trim() ? { description: description.trim() } : {})
  };
}

export function updateColorToken(
  token: ColorToken,
  name: string,
  color: ColorTokenValue,
  description?: string
): ColorToken {
  return {
    ...token,
    name: name.trim() || token.name,
    value: color,
    ...(description !== undefined
      ? description.trim()
        ? { description: description.trim() }
        : { description: undefined }
      : {})
  };
}

export function mergeTokenOrder(
  tokens: readonly DesignToken[],
  reordered: readonly ColorToken[]
): DesignToken[] {
  let cursor = 0;
  return tokens.map((token) => (token.type === "color" ? reordered[cursor++] ?? token : token));
}

const boundUses = (
  tokenId: string,
  own?: string,
  stops?: readonly GradientStop[]
): number => {
  let uses = own === tokenId ? 1 : 0;
  for (const stop of stops ?? []) if (stop.tokenId === tokenId) uses++;
  return uses;
};

const paintUses = (paint: Paint | undefined, tokenId: string): number => {
  if (!paint || typeof paint !== "object") return 0;
  const stops = "stops" in paint ? paint.stops : undefined;
  return boundUses(tokenId, paint.tokenId, stops);
};

const strokeUses = (stroke: Stroke, tokenId: string): number =>
  boundUses(tokenId, stroke.tokenId) + paintUses(stroke.paint, tokenId);

export function countTokenUses(doc: DesignDocument, tokenId: string): number {
  let count = 0;
  for (const token of doc.tokens ?? []) {
    if (token.id === tokenId) continue;
    if (isTokenAliasRef(token.value) && token.value.ref === tokenId) count++;
    if (token.modes) {
      for (const v of Object.values(token.modes)) {
        if (isTokenAliasRef(v) && v.ref === tokenId) count++;
      }
    }
  }
  for (const style of doc.styles ?? []) {
    if (style.styleType === "paint") {
      for (const paint of style.paints) count += paintUses(paint, tokenId);
    } else if (style.styleType === "stroke") {
      for (const stroke of style.strokes) count += strokeUses(stroke, tokenId);
    } else if (style.styleType === "effect") {
      for (const effect of style.effects) {
        if ((effect as { tokenId?: string }).tokenId === tokenId) count++;
        for (const bound of Object.values(effect.tokenBindings ?? {})) if (bound === tokenId) count++;
      }
    } else if (style.styleType === "text") {
      for (const bound of Object.values(style.style?.tokenBindings ?? {})) {
        if (bound === tokenId) count++;
      }
    }
  }
  const visit = (el: DesignElement): void => {
    for (const paint of el.fills ?? []) count += paintUses(paint, tokenId);
    for (const stroke of el.strokes ?? []) count += strokeUses(stroke, tokenId);
    for (const effect of el.effects ?? []) {
      if ((effect as { tokenId?: string }).tokenId === tokenId) count++;
      for (const bound of Object.values(effect.tokenBindings ?? {})) {
        if (bound === tokenId) count++;
      }
    }
    for (const bound of Object.values(el.tokenBindings ?? {})) {
      if (bound === tokenId) count++;
    }
    if (el.type === "text") {
      for (const bound of Object.values(el.style?.tokenBindings ?? {})) {
        if (bound === tokenId) count++;
      }
    }
    if (el.type === "instance" && Array.isArray(el.overrides)) {
      for (const override of el.overrides) {
        if (override.property === "fills" && Array.isArray(override.value)) {
          for (const paint of override.value as { tokenId?: string }[]) {
            if (paint?.tokenId === tokenId) count++;
          }
        }
      }
    }
    if ("children" in el && Array.isArray(el.children)) {
      for (const child of el.children) visit(child);
    }
  };

  if (doc.pages && doc.pages.length > 0) {
    for (const page of doc.pages) for (const el of page.children ?? []) visit(el);
  } else {
    for (const el of getActivePage(doc).children ?? []) visit(el);
  }
  return count;
}

export function countStyleUses(doc: DesignDocument, styleId: string): number {
  let count = 0;

  const visit = (el: DesignElement): void => {
    for (const field of STYLE_BINDING_FIELDS) {
      if ((el as unknown as Record<string, unknown>)[field] === styleId) count++;
    }
    if (el.type === "instance" && Array.isArray(el.overrides)) {
      for (const override of el.overrides) {
        if (
          (override.property === "fillStyleId" ||
            override.property === "strokeStyleId" ||
            override.property === "textStyleId" ||
            override.property === "effectStyleId") &&
          override.value === styleId
        ) {
          count++;
        }
      }
    }
    if ("children" in el && Array.isArray(el.children)) {
      for (const child of el.children) visit(child);
    }
  };

  if (doc.pages && doc.pages.length > 0) {
    for (const page of doc.pages) for (const el of page.children ?? []) visit(el);
  } else {
    for (const el of getActivePage(doc).children ?? []) visit(el);
  }
  return count;
}

export function reorderColorTokens(
  tokens: readonly ColorToken[],
  fromRow: number,
  insertBeforeRow: number
): ColorToken[] {
  const next = tokens.slice();
  if (fromRow < 0 || fromRow >= next.length) return next;
  const [moved] = next.splice(fromRow, 1);
  const target = insertBeforeRow > fromRow ? insertBeforeRow - 1 : insertBeforeRow;
  next.splice(Math.max(0, Math.min(next.length, target)), 0, moved);
  return next;
}

export function tokenAlphaPct(token: ColorToken, theme?: string, tokens?: TokenLookup): number {
  return parseColorAlpha(colorTokenColor(token, theme, tokens)).alphaPct;
}
