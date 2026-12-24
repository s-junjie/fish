import {
  ColorToken,
  ColorTokenValue,
  DesignDocument,
  DesignElement,
  DesignToken,
  DocumentMode,
  InstanceElement,
  NumberToken,
  NumberTokenValue
} from "../dsl/types";
import { getActivePage } from "../dsl/document-ops";
import { composeColorAlpha, parseColorAlpha } from "../geometry/color-utils";
import { isContainer } from "../geometry/tree-ops";
import { relayoutDocumentTree } from "../layout/auto-layout";
import { findMasterComponent } from "./component-inventory";
import {
  cascadeTokensIntoStyles,
  resolveColorTokenHex,
  resolveNumberTokenVal,
  syncCanvasBackground,
  syncDualStorage,
  syncPaintTokens
} from "./style-sync";
import { styleTables, StyleTables } from "./style-tables";
import { DEFAULT_THEME, isTokenAliasRef, numberModeOf, themeOf, TokenLookup } from "../dsl/token-value";

export { DEFAULT_THEME };

export const DEFAULT_MODES: DocumentMode[] = [
  { id: "default", name: "Default" }
];

export const DEFAULT_NUMBER_MODES: DocumentMode[] = [
  { id: "default", name: "Default" }
];

type ModeAxis = "color" | "number";

const AXES: Record<
  ModeAxis,
  { list: "modes" | "numberModes"; active: "activeTheme" | "activeNumberMode"; defaults: DocumentMode[]; field: "themeMode" | "numberMode" }
> = {
  color: { list: "modes", active: "activeTheme", defaults: DEFAULT_MODES, field: "themeMode" },
  number: { list: "numberModes", active: "activeNumberMode", defaults: DEFAULT_NUMBER_MODES, field: "numberMode" }
};

function axisModes(doc: DesignDocument, axis: ModeAxis): DocumentMode[] {
  const declared = doc[AXES[axis].list];
  return declared && declared.length > 0 ? declared : AXES[axis].defaults;
}

export function getActiveTheme(doc: DesignDocument): string {
  return themeOf(doc);
}

export function getActiveNumberMode(doc: DesignDocument): string {
  return numberModeOf(doc);
}

export function getDocumentModes(doc: DesignDocument): DocumentMode[] {
  return axisModes(doc, "color");
}

export function getDocumentNumberModes(doc: DesignDocument): DocumentMode[] {
  return axisModes(doc, "number");
}

function modeIdFor(name: string, taken: readonly DocumentMode[]): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  if (slug && /^[a-z]/.test(slug) && !taken.some((m) => m.id === slug)) return slug;
  return `mode_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function addAxisMode(
  doc: DesignDocument,
  axis: ModeAxis,
  name: string
): { doc: DesignDocument; mode: DocumentMode } {
  const currentModes = axisModes(doc, axis);
  const cleanName = name.trim() || `Mode ${currentModes.length + 1}`;
  const newMode: DocumentMode = { id: modeIdFor(cleanName, currentModes), name: cleanName };
  const nextModes = [...currentModes, newMode];
  return {
    doc: axis === "color" ? { ...doc, modes: nextModes } : { ...doc, numberModes: nextModes },
    mode: newMode
  };
}

function renameAxisMode(
  doc: DesignDocument,
  axis: ModeAxis,
  modeId: string,
  name: string
): DesignDocument {
  const cleanName = name.trim();
  if (!cleanName) return doc;
  const nextModes = axisModes(doc, axis).map((m) => (m.id === modeId ? { ...m, name: cleanName } : m));
  return axis === "color" ? { ...doc, modes: nextModes } : { ...doc, numberModes: nextModes };
}

export function addDocumentMode(
  doc: DesignDocument,
  name: string
): { doc: DesignDocument; mode: DocumentMode } {
  return addAxisMode(doc, "color", name);
}

export function addDocumentNumberMode(
  doc: DesignDocument,
  name: string
): { doc: DesignDocument; mode: DocumentMode } {
  return addAxisMode(doc, "number", name);
}

export function renameDocumentMode(
  doc: DesignDocument,
  modeId: string,
  name: string
): DesignDocument {
  return renameAxisMode(doc, "color", modeId, name);
}

export function renameDocumentNumberMode(
  doc: DesignDocument,
  modeId: string,
  name: string
): DesignDocument {
  return renameAxisMode(doc, "number", modeId, name);
}

function deleteAxisMode(doc: DesignDocument, axis: ModeAxis, modeId: string): DesignDocument {
  const currentModes = axisModes(doc, axis);
  if (currentModes.length <= 1) return doc;
  const nextModes = currentModes.filter((m) => m.id !== modeId);
  const newBaseMode = nextModes[0];
  const isDeletingBase = currentModes[0]?.id === modeId;

  let nextDoc = doc;
  if (activeOf(doc, axis) === modeId) {
    nextDoc = switchAxisMode(doc, axis, newBaseMode.id);
  }

  const ownsToken = (token: DesignToken): boolean =>
    axis === "color" ? token.type === "color" : token.type === "number";

  const cleanedTokens = (nextDoc.tokens || []).map((token): DesignToken => {
    if (!ownsToken(token)) return token;
    const promoted = isDeletingBase && token.modes?.[newBaseMode.id] !== undefined;
    if (!promoted && (!token.modes || !(modeId in token.modes))) return token;
    const nextModesMap = { ...(token.modes ?? {}) };
    const nextValue = promoted ? (nextModesMap[newBaseMode.id] as never) : token.value;
    delete nextModesMap[modeId];
    delete nextModesMap[newBaseMode.id];
    const modes = Object.keys(nextModesMap).length > 0 ? nextModesMap : undefined;
    return { ...token, value: nextValue, modes } as DesignToken;
  });

  const withList: DesignDocument =
    axis === "color" ? { ...nextDoc, modes: nextModes } : { ...nextDoc, numberModes: nextModes };

  return cascadeDocumentForMode({ ...withList, tokens: cleanedTokens });
}

export function deleteDocumentMode(doc: DesignDocument, modeId: string): DesignDocument {
  return deleteAxisMode(doc, "color", modeId);
}

export function deleteDocumentNumberMode(doc: DesignDocument, modeId: string): DesignDocument {
  return deleteAxisMode(doc, "number", modeId);
}

function activeOf(doc: DesignDocument, axis: ModeAxis): string {
  const declared = doc[AXES[axis].list];
  if (!declared || declared.length === 0) return AXES[axis].defaults[0].id;
  const active = doc[AXES[axis].active];
  return active || declared[0].id;
}

function cascadeDocumentForMode(doc: DesignDocument): DesignDocument {
  const activeTheme = getActiveTheme(doc);
  const activeNumberMode = getActiveNumberMode(doc);
  const tokens = doc.tokens ?? [];
  const styles = cascadeTokensIntoStyles(doc.styles || [], tokens, activeTheme, undefined, activeNumberMode);
  const tables = styleTables({ tokens, styles });
  const syncTree = (children: DesignElement[]) =>
    children.map((el) => syncDualStorage(el, tables, activeTheme, activeNumberMode));

  const nextDocCanvas = syncCanvasBackground(doc.canvas, tokens, activeTheme);
  return {
    ...doc,
    ...(nextDocCanvas !== undefined ? { canvas: nextDocCanvas } : {}),
    styles,
    pages: (doc.pages || []).map((page) => {
      const nextCanvas = syncCanvasBackground(page.canvas, tokens, activeTheme);
      const nextBg = syncPaintTokens(page.background, tokens, activeTheme);
      const nextBackdrop = syncPaintTokens(page.presentBackdrop, tokens, activeTheme);
      return {
        ...page,
        ...(nextBg !== undefined ? { background: nextBg } : {}),
        ...(nextBackdrop !== undefined ? { presentBackdrop: nextBackdrop } : {}),
        ...(nextCanvas !== undefined ? { canvas: nextCanvas } : {}),
        children: relayoutDocumentTree(syncTree(page.children || []))
      };
    })
  };
}

export function getColorTokenModeColor(
  token: ColorToken,
  theme?: string,
  tokens?: TokenLookup
): string {
  return resolveColorTokenHex(token, theme, tokens);
}

export function getNumberTokenModeValue(
  token: NumberToken,
  mode?: string,
  tokens?: TokenLookup
): number {
  return resolveNumberTokenVal(token, mode, tokens);
}

export interface ColorModePatch {
  color: string;
  opacity?: number;
}

export function updateColorTokenWithModes(
  token: ColorToken,
  name: string,
  baseColor: ColorTokenValue,
  modesOrOverrides?:
    | ColorTokenValue
    | Record<string, ColorTokenValue | ColorModePatch | undefined>,
  description?: string,
  baseOpacity?: number,
  baseModeId?: string
): ColorToken {
  const encode = (color: string, opacity?: number): string => {
    const parsed = parseColorAlpha(color);
    if (typeof opacity !== "number") return color;
    return opacity < 1
      ? composeColorAlpha(parsed.hex6, Math.round(opacity * 100))
      : parsed.hex6;
  };

  let nextModes: Record<string, ColorTokenValue> | undefined = token.modes ? { ...token.modes } : undefined;
  const patches =
    typeof modesOrOverrides === "string" || isTokenAliasRef(modesOrOverrides)
      ? { dark: modesOrOverrides }
      : modesOrOverrides;

  if (patches && typeof patches === "object") {
    nextModes = nextModes ? { ...nextModes } : {};
    for (const [modeId, value] of Object.entries(patches)) {
      if (baseModeId ? modeId === baseModeId : (modeId === DEFAULT_THEME || modeId === "light")) {
        delete nextModes[modeId];
        continue;
      }
      if (value === undefined || value === null) {
        delete nextModes[modeId];
      } else if (isTokenAliasRef(value)) {
        nextModes[modeId] = { ref: value.ref };
      } else if (typeof value === "string") {
        if (value.trim()) nextModes[modeId] = value.trim();
        else delete nextModes[modeId];
      } else if (typeof value === "object" && value.color && value.color.trim()) {
        nextModes[modeId] = encode(value.color.trim(), value.opacity);
      }
    }
    if (baseModeId && baseModeId in nextModes) delete nextModes[baseModeId];
    if (Object.keys(nextModes).length === 0) nextModes = undefined;
  }

  const nextBaseValue: ColorTokenValue = isTokenAliasRef(baseColor)
    ? { ref: baseColor.ref }
    : encode(baseColor, baseOpacity);

  return {
    ...token,
    name: name.trim() || token.name,
    description: description !== undefined ? description.trim() : token.description,
    value: nextBaseValue,
    ...(nextModes ? { modes: nextModes } : { modes: undefined })
  };
}

export function updateNumberTokenWithModes(
  token: NumberToken,
  name: string,
  category: NumberToken["category"],
  baseValue: NumberTokenValue,
  modesOrBase?: NumberTokenValue | Record<string, NumberTokenValue | undefined>,
  description?: string,
  baseModeId?: string
): NumberToken {
  let nextModes: Record<string, NumberTokenValue> | undefined = token.modes ? { ...token.modes } : undefined;
  const patches =
    typeof modesOrBase === "number" || isTokenAliasRef(modesOrBase)
      ? { dark: modesOrBase }
      : modesOrBase;

  if (patches && typeof patches === "object") {
    nextModes = nextModes ? { ...nextModes } : {};
    for (const [modeId, numVal] of Object.entries(patches)) {
      if (baseModeId ? modeId === baseModeId : (modeId === DEFAULT_THEME || modeId === "light")) {
        delete nextModes[modeId];
        continue;
      }
      if (isTokenAliasRef(numVal)) {
        nextModes[modeId] = { ref: numVal.ref };
      } else if (typeof numVal === "number" && !Number.isNaN(numVal)) {
        nextModes[modeId] = numVal;
      } else if (modeId in nextModes) {
        delete nextModes[modeId];
      }
    }
    if (baseModeId && baseModeId in nextModes) delete nextModes[baseModeId];
    if (Object.keys(nextModes).length === 0) nextModes = undefined;
  }

  return {
    ...token,
    name: name.trim() || token.name,
    category,
    value: isTokenAliasRef(baseValue) ? { ref: baseValue.ref } : baseValue,
    description: description !== undefined ? description.trim() : token.description,
    ...(nextModes ? { modes: nextModes } : { modes: undefined })
  };
}

function switchAxisMode(doc: DesignDocument, axis: ModeAxis, target: string): DesignDocument {
  if (activeOf(doc, axis) === target) return doc;

  const activeTheme = axis === "color" ? target : getActiveTheme(doc);
  const activeNumberMode = axis === "number" ? target : getActiveNumberMode(doc);

  const nextTokens = doc.tokens ?? [];
  const nextStyles = cascadeTokensIntoStyles(doc.styles || [], nextTokens, activeTheme, undefined, activeNumberMode);
  const tables = styleTables({ tokens: nextTokens, styles: nextStyles });

  const nextPages = (doc.pages || []).map((page) => {
    const nextCanvas = syncCanvasBackground(page.canvas, nextTokens, activeTheme);
    const nextBg = syncPaintTokens(page.background, nextTokens, activeTheme);
    const nextBackdrop = syncPaintTokens(page.presentBackdrop, nextTokens, activeTheme);
    const children = page.children || [];
    let elementsChanged = false;
    const updatedChildren = children.map((el) => {
      const next = syncDualStorage(el, tables, activeTheme, activeNumberMode);
      if (next !== el) elementsChanged = true;
      return next;
    });
    return {
      ...page,
      ...(nextBg !== undefined ? { background: nextBg } : {}),
      ...(nextBackdrop !== undefined ? { presentBackdrop: nextBackdrop } : {}),
      ...(nextCanvas !== undefined ? { canvas: nextCanvas } : {}),
      children: elementsChanged ? relayoutDocumentTree(updatedChildren) : updatedChildren
    };
  });

  const nextDocCanvas = syncCanvasBackground(doc.canvas, nextTokens, activeTheme);
  const next: DesignDocument = {
    ...doc,
    ...(nextDocCanvas !== undefined ? { canvas: nextDocCanvas } : {}),
    styles: nextStyles,
    pages: nextPages
  };
  if (axis === "color") next.activeTheme = target;
  else next.activeNumberMode = target;
  return next;
}

export function switchDocumentTheme(doc: DesignDocument, targetTheme: string): DesignDocument {
  return switchAxisMode(doc, "color", targetTheme);
}

export function switchDocumentNumberMode(doc: DesignDocument, targetNumberMode: string): DesignDocument {
  return switchAxisMode(doc, "number", targetNumberMode);
}

function getElementInheritedMode(doc: DesignDocument, elementId: string, axis: ModeAxis): string {
  const activePage = (doc.pages || []).find((p) => p.id === doc.activePageId) || doc.pages?.[0];
  const roots = activePage?.children || getActivePage(doc).children || [];
  const fallback = axis === "color" ? getActiveTheme(doc) : getActiveNumberMode(doc);
  const field = AXES[axis].field;

  function findInherited(elements: DesignElement[], parentMode: string): string | null {
    for (const el of elements) {
      if (el.id === elementId) {
        if (el.type !== "instance") return parentMode;
        const master = findMasterComponent(doc, (el as InstanceElement).componentId);
        return master?.[field] || parentMode;
      }
      if (isContainer(el) && el.children && el.children.length > 0) {
        const nextMode = el[field] || parentMode;
        const found = findInherited(el.children, nextMode);
        if (found !== null) return found;
      }
    }
    return null;
  }

  const result = findInherited(roots, fallback);
  return result ?? fallback;
}

export function getElementInheritedTheme(doc: DesignDocument, elementId: string): string {
  return getElementInheritedMode(doc, elementId, "color");
}

export function getElementInheritedNumberMode(doc: DesignDocument, elementId: string): string {
  return getElementInheritedMode(doc, elementId, "number");
}

function setElementMode(
  element: DesignElement,
  axis: ModeAxis,
  mode: string | undefined,
  tables: StyleTables,
  inheritedTheme: string,
  inheritedNumberMode: string
): DesignElement {
  const field = AXES[axis].field;
  const next = { ...element };
  const clean = mode?.trim();
  if (clean) next[field] = clean;
  else delete next[field];

  const effectiveTheme = next.themeMode || inheritedTheme;
  const effectiveNumberMode = next.numberMode || inheritedNumberMode || effectiveTheme;
  const synced = syncDualStorage(next, tables, effectiveTheme, effectiveNumberMode);
  return relayoutDocumentTree([synced])[0] ?? synced;
}

export function setElementThemeMode(
  element: DesignElement,
  themeMode: string | undefined,
  tables: StyleTables,
  inheritedTheme: string,
  inheritedNumberMode?: string
): DesignElement {
  return setElementMode(element, "color", themeMode, tables, inheritedTheme, inheritedNumberMode ?? inheritedTheme);
}

export function setElementNumberMode(
  element: DesignElement,
  numberMode: string | undefined,
  tables: StyleTables,
  inheritedTheme: string,
  inheritedNumberMode: string
): DesignElement {
  return setElementMode(element, "number", numberMode, tables, inheritedTheme, inheritedNumberMode);
}
