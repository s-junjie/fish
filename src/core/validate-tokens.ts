
import type { CompileDiagnostic } from "./compile";
import { getActivePage } from "./dsl/document-ops";
import {
  isTokenAliasRef,
  resolveColorTokenValue,
  resolveNumberTokenValue
} from "./dsl/token-value";
import type { DesignDocument, DesignElement, DesignStyle, DesignToken, Effect, ElementStateStyle, InstanceElement, TextElement } from "./dsl/types";
import { STYLE_BINDING_FIELDS } from "./dsl/constants";
import { flattenElements } from "./geometry/tree-ops";

const BASE_MODE = "default";

type Ref = { id: string; where: string };
type RefKind = "token" | "style";

const paintRefs = (paint: unknown, where: string): Ref[] => {
  if (!paint || typeof paint !== "object") return [];
  const refs: Ref[] = [];
  const own = (paint as { tokenId?: unknown }).tokenId;
  if (typeof own === "string" && own) refs.push({ id: own, where });
  const stops = (paint as { stops?: unknown }).stops;
  if (Array.isArray(stops)) {
    stops.forEach((stop, i) => {
      const id = stop && typeof stop === "object" ? (stop as { tokenId?: unknown }).tokenId : undefined;
      if (typeof id === "string" && id) refs.push({ id, where: `${where} stop ${i + 1}` });
    });
  }
  return refs;
};

const effectTokens = (effect: Effect): string[] => {
  const tokens: string[] = [];
  const id = (effect as { tokenId?: string }).tokenId;
  if (typeof id === "string" && id) tokens.push(id);
  for (const bound of Object.values(((effect as { tokenBindings?: Record<string, string> }).tokenBindings) ?? {})) {
    if (typeof bound === "string" && bound) tokens.push(bound);
  }
  return tokens;
};

function collectStateRefs(
  state: ElementStateStyle | undefined,
  prefix: string,
  refs: Array<Ref & { kind: RefKind }>
): void {
  if (!state) return;
  (state.fills ?? []).forEach((paint, i) => {
    for (const ref of paintRefs(paint, `${prefix} Fill ${i + 1}`)) refs.push({ ...ref, kind: "token" });
  });
  (state.strokes ?? []).forEach((stroke, i) => {
    for (const ref of paintRefs(stroke, `${prefix} Stroke ${i + 1}`)) refs.push({ ...ref, kind: "token" });
    for (const ref of paintRefs(stroke.paint, `${prefix} Stroke ${i + 1}`)) refs.push({ ...ref, kind: "token" });
  });
  (state.effects ?? []).forEach((effect, i) => {
    for (const id of effectTokens(effect)) refs.push({ id, where: `${prefix} Effect ${i + 1}`, kind: "token" });
  });
  for (const field of STYLE_BINDING_FIELDS) {
    const id = (state as Record<string, unknown>)[field];
    if (typeof id === "string" && id) refs.push({ id, where: `${prefix}.${field}`, kind: "style" });
  }
  for (const [prop, id] of Object.entries(state.style?.tokenBindings ?? {})) {
    if (typeof id === "string" && id) refs.push({ id, where: `${prefix}.style.${prop}`, kind: "token" });
  }
}

function elementRefs(el: DesignElement): Array<Ref & { kind: RefKind }> {
  const refs: Array<Ref & { kind: RefKind }> = [];

  (el.fills ?? []).forEach((paint, i) => {
    for (const ref of paintRefs(paint, `Fill ${i + 1}`)) refs.push({ ...ref, kind: "token" });
  });

  (el.strokes ?? []).forEach((stroke, i) => {
    for (const ref of paintRefs(stroke, `Stroke ${i + 1}`)) refs.push({ ...ref, kind: "token" });
    for (const ref of paintRefs(stroke.paint, `Stroke ${i + 1}`)) refs.push({ ...ref, kind: "token" });
  });

  (el.effects ?? []).forEach((effect, i) => {
    for (const id of effectTokens(effect)) refs.push({ id, where: `Effect ${i + 1}`, kind: "token" });
  });

  for (const [prop, id] of Object.entries(el.tokenBindings ?? {})) {
    if (typeof id === "string" && id) refs.push({ id, where: prop, kind: "token" });
  }

  for (const field of STYLE_BINDING_FIELDS) {
    const id = (el as unknown as Record<string, unknown>)[field];
    if (typeof id === "string" && id) refs.push({ id, where: field, kind: "style" });
  }
  if (el.type === "text") {
    const text = el as TextElement;
    for (const [prop, id] of Object.entries(text.style?.tokenBindings ?? {})) {
      if (typeof id === "string" && id) refs.push({ id, where: `style.${prop}`, kind: "token" });
    }
  }

  collectStateRefs(el.hover, "hover", refs);
  collectStateRefs(el.pressed, "pressed", refs);

  if (el.type === "instance") {
    for (const ov of (el as InstanceElement).overrides ?? []) {
      const where = `override(${ov.targetId}).${ov.property}`;
      if (ov.property === "fills" && Array.isArray(ov.value)) {
        ov.value.forEach((paint, i) => {
          for (const ref of paintRefs(paint, `${where} ${i + 1}`)) refs.push({ ...ref, kind: "token" });
        });
      } else if (ov.property === "strokes" && Array.isArray(ov.value)) {
        ov.value.forEach((stroke, i) => {
          for (const ref of paintRefs(stroke, `${where} ${i + 1}`)) refs.push({ ...ref, kind: "token" });
          const paint = stroke && typeof stroke === "object" ? (stroke as { paint?: unknown }).paint : undefined;
          for (const ref of paintRefs(paint, `${where} ${i + 1}`)) refs.push({ ...ref, kind: "token" });
        });
      } else if (ov.property === "effects" && Array.isArray(ov.value)) {
        ov.value.forEach((effect, i) => {
          if (effect && typeof effect === "object") {
            for (const id of effectTokens(effect as Effect)) refs.push({ id, where: `${where} ${i + 1}`, kind: "token" });
          }
        });
      } else if (ov.property === "tokenBindings" && ov.value && typeof ov.value === "object") {
        for (const [prop, id] of Object.entries(ov.value as Record<string, unknown>)) {
          if (typeof id === "string" && id) refs.push({ id, where: `${where}.${prop}`, kind: "token" });
        }
      } else if (ov.property === "style" && ov.value && typeof ov.value === "object") {
        const tb = (ov.value as { tokenBindings?: Record<string, unknown> }).tokenBindings;
        for (const [prop, id] of Object.entries(tb ?? {})) {
          if (typeof id === "string" && id) refs.push({ id, where: `${where}.${prop}`, kind: "token" });
        }
      } else if ((STYLE_BINDING_FIELDS as readonly string[]).includes(ov.property) && typeof ov.value === "string" && ov.value) {
        refs.push({ id: ov.value, where, kind: "style" });
      }
    }
  }

  return refs;
}

function styleRefs(style: DesignStyle): Ref[] {
  const refs: Ref[] = [];

  if (style.styleType === "paint") {
    style.paints.forEach((paint, i) => {
      for (const ref of paintRefs(paint, `paint ${i + 1}`)) refs.push(ref);
    });
  } else if (style.styleType === "stroke") {
    style.strokes.forEach((stroke, i) => {
      for (const ref of paintRefs(stroke, `stroke ${i + 1}`)) refs.push(ref);
      for (const ref of paintRefs(stroke.paint, `stroke ${i + 1}`)) refs.push(ref);
    });
  } else if (style.styleType === "effect") {
    style.effects.forEach((effect, i) => {
      for (const id of effectTokens(effect)) refs.push({ id, where: `effect ${i + 1}` });
    });
  } else if (style.styleType === "text") {
    for (const [prop, id] of Object.entries(style.style?.tokenBindings ?? {})) {
      if (typeof id === "string" && id) refs.push({ id, where: `style.${prop}` });
    }
  }

  return refs;
}

export function validateTokenRefs(doc: DesignDocument): CompileDiagnostic[] {
  const out: CompileDiagnostic[] = [];
  const styles = doc.styles ?? [];
  const tokens = doc.tokens ?? [];
  const styleIds = new Set(styles.map((style) => style.id));
  const tokenIds = new Set(tokens.map((token) => token.id));
  const colorModeIds = new Set((doc.modes && doc.modes.length > 0 ? doc.modes : [{ id: BASE_MODE }]).map((mode) => mode.id));
  const numberModeIds = new Set(
    (doc.numberModes && doc.numberModes.length > 0 ? doc.numberModes : [{ id: BASE_MODE }]).map((mode) => mode.id)
  );
  const listing = (ids: Set<string>) => [...ids].map((id) => `"${id}"`).join(", ");

  const group = (refs: Array<Ref & { kind: RefKind }>): Map<string, { kind: RefKind; where: string }> => {
    const byId = new Map<string, { kind: RefKind; where: string }>();
    for (const { id, where, kind } of refs) {
      const hit = byId.get(id);
      if (!hit) byId.set(id, { kind, where });
      else if (!hit.where.split(" and ").includes(where)) hit.where = `${hit.where} and ${where}`;
    }
    return byId;
  };

  const crossTable = (
    id: string,
    where: string,
    owner: string,
    kind: RefKind,
    elementId?: string
  ) => {
    const expected = kind === "token" ? "tokens" : "styles";
    const actual = kind === "token" ? "styles" : "tokens";
    const what = kind === "token" ? "a token reference" : "a style reference";
    out.push({
      level: "error",
      message: `${where} of "${owner}" references "${id}", which exists — but in doc.${actual}[], not doc.${expected}[]. ${what} only ever resolves against doc.${expected}[], so the layer keeps the value written beside it and no edit of that entry reaches it. Move the entry to doc.${expected}[] and point the reference there, or clear it.`,
      ...(elementId ? { elementId } : {})
    });
  };

  const dangling = (id: string, where: string, owner: string, kind: RefKind, elementId?: string) => {
    const table = kind === "token" ? "tokens" : "styles";
    out.push({
      level: "warning",
      message: `${where} of "${owner}" references "${id}", which no entry in doc.${table}[] backs. The layer keeps the value already written beside it, but editing that token will not reach it — add the entry, or clear the reference so the value is honestly local.`,
      ...(elementId ? { elementId } : {})
    });
  };

  const resolve = (refs: Array<Ref & { kind: RefKind }>, owner: string, elementId?: string) => {
    for (const [id, { kind, where }] of group(refs)) {
      const own = kind === "token" ? tokenIds : styleIds;
      const other = kind === "token" ? styleIds : tokenIds;
      if (own.has(id)) continue;
      if (other.has(id)) crossTable(id, where, owner, kind, elementId);
      else dangling(id, where, owner, kind, elementId);
    }
  };

  if (doc.activeTheme && !colorModeIds.has(doc.activeTheme)) {
    out.push({
      level: "warning",
      message: `activeTheme is "${doc.activeTheme}", which doc.modes[] does not declare (it has ${listing(colorModeIds)}). Every colour token falls back to its base value, so the document renders as one mode while claiming another.`
    });
  }

  if (doc.activeNumberMode && !numberModeIds.has(doc.activeNumberMode)) {
    out.push({
      level: "warning",
      message: `activeNumberMode is "${doc.activeNumberMode}", which doc.numberModes[] does not declare (it has ${listing(numberModeIds)}). Every number token falls back to its base value, so the document renders as one density while claiming another.`
    });
  }

  const tokensById = new Map<string, DesignToken>(tokens.map((token) => [token.id, token]));

  const validateTokenAliasSlot = (
    token: DesignToken,
    slotLabel: string,
    modeForResolve: string | undefined,
    raw: unknown
  ) => {
    if (!isTokenAliasRef(raw)) return;
    const targetId = raw.ref;
    const owner = token.name || token.id;
    const target = tokensById.get(targetId);
    if (!target) {
      if (styleIds.has(targetId)) {
        crossTable(targetId, slotLabel, owner, "token");
      } else {
        dangling(targetId, slotLabel, owner, "token");
      }
      return;
    }
    if (target.type !== token.type) {
      out.push({
        level: "error",
        message: `${slotLabel} of token "${owner}" aliases "${target.name || target.id}", which is a ${target.type} token, not a ${token.type} token.`
      });
      return;
    }
    const resolution =
      token.type === "color"
        ? resolveColorTokenValue(token, modeForResolve, tokensById)
        : resolveNumberTokenValue(token, modeForResolve, tokensById);
    if (!resolution.ok && resolution.error === "cycle") {
      out.push({
        level: "error",
        message: `${slotLabel} of token "${owner}" forms a circular alias chain (${resolution.chain.join(" -> ")}).`
      });
    }
  };

  for (const token of tokens) {
    if (styleIds.has(token.id)) {
      out.push({
        level: "error",
        message: `"${token.id}" is declared in BOTH doc.tokens[] and doc.styles[] ("${token.name}"). Every reference to it becomes ambiguous, so whichever table a reader consults decides what the document means. Give one of the two a new id.`
      });
    }
    const isColor = token.type === "color";
    const axisIds = isColor ? colorModeIds : numberModeIds;
    const axisName = isColor ? "doc.modes[]" : "doc.numberModes[]";
    validateTokenAliasSlot(token, "base value", undefined, token.value);
    for (const [mode, modeVal] of Object.entries(token.modes ?? {})) {
      if (axisIds.has(mode)) {
        validateTokenAliasSlot(token, `mode "${mode}"`, mode, modeVal);
        continue;
      }
      out.push({
        level: "warning",
        message: `Token "${token.name || token.id}" has a value for mode "${mode}", which ${axisName} does not declare (it has ${listing(axisIds)}). Nothing can select that mode, so the value is unreachable.`
      });
    }
  }

  for (const style of styles) {
    resolve(
      styleRefs(style).map((ref) => ({ ...ref, kind: "token" as const })),
      style.name || style.id
    );
  }

  if (doc.canvas?.background) {
    resolve(
      paintRefs(doc.canvas.background, "canvas.background").map((ref) => ({ ...ref, kind: "token" as const })),
      "document"
    );
  }

  const pages = doc.pages && doc.pages.length > 0 ? doc.pages : [getActivePage(doc)];
  for (const page of pages) {
    const owner = page.name || page.id || "page";
    if (page.background) {
      resolve(
        paintRefs(page.background, "background").map((ref) => ({ ...ref, kind: "token" as const })),
        owner
      );
    }
    if (page.presentBackdrop) {
      resolve(
        paintRefs(page.presentBackdrop, "presentBackdrop").map((ref) => ({ ...ref, kind: "token" as const })),
        owner
      );
    }
    if (page.canvas?.background) {
      resolve(
        paintRefs(page.canvas.background, "canvas.background").map((ref) => ({ ...ref, kind: "token" as const })),
        owner
      );
    }
    for (const el of flattenElements(page.children ?? [])) {
      resolve(elementRefs(el), el.name || el.id, el.id);
      if (el.themeMode && !colorModeIds.has(el.themeMode)) {
        out.push({
          level: "warning",
          message: `"${el.name || el.id}" sets themeMode "${el.themeMode}", which doc.modes[] does not declare, so its subtree renders the base colour values.`,
          elementId: el.id
        });
      }
      if (el.numberMode && !numberModeIds.has(el.numberMode)) {
        out.push({
          level: "warning",
          message: `"${el.name || el.id}" sets numberMode "${el.numberMode}", which doc.numberModes[] does not declare, so its subtree renders the base number values.`,
          elementId: el.id
        });
      }
    }
  }

  return out;
}
