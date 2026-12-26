import { parseSelectorToken, splitCommaListOutsideQuotes, unquote } from "./lexer";
import { parseLiquidGlassBackdropFilter, parseTearShorthand } from "./effect-shorthands";
import type { DslDeclaration, DslDiagnostic } from "./types";

export const BENIGN_CSS_INERTIA_KEYS: ReadonlySet<string> = new Set([
  "flex-shrink",
  "flex-basis",
  "cursor",
  "user-select",
  "-webkit-user-select",
  "pointer-events",
  "appearance",
  "-webkit-appearance",
  "will-change",
  "font-smoothing",
  "-webkit-font-smoothing",
  "-moz-osx-font-smoothing"
]);

export function isBenignCssInertiaProp(key: string, value: unknown): boolean {
  const lowerKey = key.toLowerCase();
  if (BENIGN_CSS_INERTIA_KEYS.has(lowerKey)) return true;
  if (lowerKey === "box-sizing" || lowerKey === "boxsizing") {
    return typeof value === "string" && value.trim().toLowerCase() === "border-box";
  }
  return false;
}

const NUMERIC_VALUE_KEYS = new Set([
  "x",
  "y",
  "left",
  "top",
  "width",
  "height",
  "gap",
  "row-gap",
  "column-gap",
  "opacity",
  "rotation",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "border-radius",
  "size",
  "stroke-width",
  "sides",
  "points",
  "inner-radius",
  "innerradius",
  "sweep",
  "start-angle",
  "startangle",
  "corner-smoothing",
  "cornersmoothing",
  "max-lines",
  "maxlines",
  "perspective",
  "skew-x",
  "skewx",
  "skew-y",
  "skewy",
  "index"
]);

export function coerceDeclarationValue(name: string, raw: string): unknown {
  const lowerName = name.toLowerCase();
  const trimmed = raw.trim();
  if (trimmed === "unset") return null;
  if (lowerName === "componentid") {
    const unq =
      (trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))
        ? unquote(trimmed)
        : trimmed;
    return unq.startsWith("#") ? unq.slice(1) : unq;
  }
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return unquote(trimmed);
  }
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      return JSON.parse(trimmed);
    } catch {
    }
  }
  if (NUMERIC_VALUE_KEYS.has(lowerName)) {
    const px = /^(-?\d+(?:\.\d+)?)px$/i.exec(trimmed);
    if (px) {
      if (lowerName === "line-height") return trimmed;
      return Number(px[1]);
    }
    if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  }
  return trimmed;
}

export function expandFontShorthand(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match =
    /^(?:(italic|oblique|normal)\s+)?(?:(\d{3}|bold|normal|medium|semibold|light|thin|black)\s+)?(\d+(?:\.\d+)?(?:px)?)(?:\s*\/\s*(\d+(?:\.\d+)?(?:px|%)?))?\s+(.+)$/i.exec(
      trimmed
    );
  if (!match) return null;
  const [, styleTok, weightTok, sizeTok, lhTok, familyTok] = match;
  const out: Record<string, unknown> = {};
  if (styleTok && styleTok.toLowerCase() !== "normal") {
    const style = styleTok.toLowerCase();
    out["font-style"] = style === "oblique" ? "italic" : style;
  }
  if (weightTok) {
    const w = weightTok.toLowerCase();
    const map: Record<string, number> = {
      thin: 100,
      light: 300,
      normal: 400,
      medium: 500,
      semibold: 600,
      bold: 700,
      black: 900
    };
    out["font-weight"] = map[w] ?? Number(weightTok);
  }
  out["font-size"] = Number(sizeTok.replace(/px$/i, ""));
  if (lhTok) {
    out["line-height"] = /(?:px|%)$/i.test(lhTok) ? lhTok : Number(lhTok);
  }
  out["font-family"] = familyTok.trim();
  return out;
}

export function applyClearingSugar(name: string, raw: string, target: Record<string, unknown>): boolean {
  const lowerKey = name.toLowerCase();
  const lower = raw.trim().toLowerCase();
  if (lower === "unset") {
    target[name] = null;
    return true;
  }
  if (lower === "none") {
    if (lowerKey === "background" || lowerKey === "background-color") {
      target.fills = [];
      return true;
    }
    if (lowerKey === "border" || lowerKey === "stroke") {
      target.strokes = [];
      return true;
    }
    if (lowerKey === "box-shadow") {
      target.effects = [];
      return true;
    }
    if (lowerKey === "display") {
      target.display = "none";
      return true;
    }
  }
  return false;
}

const JSON_LITERAL_KEYS = new Set([
  "effects",
  "network",
  "spans",
  "fills",
  "strokes",
  "interactions",
  "guides",
  "layoutguides",
  "hover",
  "pressed",
  "statetransition",
  "slide",
  "sizing",
  "adjust",
  "onpath",
  "overrides",
  "variantproperties",
  "inputs"
]);

const STYLE_BINDING_PROP_MAP: Readonly<Record<string, "text" | "paint" | "stroke" | "effect">> = {
  "text-style": "text",
  textstyle: "text",
  "fill-style": "paint",
  fillstyle: "paint",
  "paint-style": "paint",
  paintstyle: "paint",
  "stroke-style": "stroke",
  strokestyle: "stroke",
  "effect-style": "effect",
  effectstyle: "effect"
};

export function extractStyleBindingOps(
  props: Record<string, unknown>,
  targetIds: string[]
): Array<Record<string, unknown>> {
  const ops: Array<Record<string, unknown>> = [];
  for (const key of Object.keys(props)) {
    const styleType = STYLE_BINDING_PROP_MAP[key.toLowerCase()];
    if (!styleType) continue;
    const rawVal = props[key];
    delete props[key];
    if (rawVal === null || (typeof rawVal === "string" && (rawVal.trim() === "" || rawVal.trim().toLowerCase() === "none"))) {
      ops.push({ op: "unbind-style", styleType, targetIds });
    } else if (typeof rawVal === "string") {
      ops.push({ op: "apply-style", style: rawVal.trim(), targetIds });
    }
  }
  return ops;
}

const CLEARING_STACK_TARGET: Readonly<Record<string, "fills" | "strokes" | "effects">> = {
  background: "fills",
  "background-color": "fills",
  border: "strokes",
  stroke: "strokes",
  "box-shadow": "effects"
};

export function buildPropsFromDeclarations(
  declarations: DslDeclaration[],
  diagnostics: DslDiagnostic[],
  blockId: string
): {
  props: Record<string, unknown>;
  childrenIds: string[];
  parentId?: string;
  index?: number;
} {
  const props: Record<string, unknown> = {};
  const explicitKeys = new Set<string>();
  const explicitStacks = new Set<string>();
  for (const d of declarations) {
    const k = d.name.trim().toLowerCase();
    if (k === "fills" || k === "strokes" || k === "effects") explicitStacks.add(k);
  }
  let fontExpanded: Record<string, unknown> | null = null;
  const childrenIds: string[] = [];
  let parentId: string | undefined;
  let index: number | undefined;

  for (const decl of declarations) {
    const rawKey = decl.name.trim();
    const key = rawKey.toLowerCase();
    if (key === "children") {
      for (const tok of splitCommaListOutsideQuotes(decl.value)) {
        const id = parseSelectorToken(tok);
        if (id) childrenIds.push(id);
        else {
          diagnostics.push({
            line: decl.line,
            blockId,
            severity: "error",
            message: `invalid child selector "${tok}" in children list`,
            hint: !tok.trim().startsWith("#")
              ? `Prefix child ids with "#", e.g. children: #${tok.trim()};`
              : `Use [A-Za-z0-9_$:-] or quote special ids as #'id'`
          });
        }
      }
      continue;
    }
    if (key === "parent") {
      const id = parseSelectorToken(decl.value);
      if (id) parentId = id;
      else
        diagnostics.push({
          line: decl.line,
          blockId,
          severity: "error",
          message: `invalid parent selector "${decl.value}"`,
          hint: !decl.value.trim().startsWith("#")
            ? `Prefix parent id with "#", e.g. parent: #${decl.value.trim()};`
            : `Use [A-Za-z0-9_$:-] or quote special ids as #'id'`
        });
      continue;
    }
    if (key === "index") {
      const n = Number(decl.value);
      if (Number.isFinite(n) && n >= 0) index = Math.floor(n);
      else {
        diagnostics.push({
          line: decl.line,
          blockId,
          severity: "error",
          message: `invalid index "${decl.value}"`,
          hint: "index must be a non-negative integer"
        });
      }
      continue;
    }
    if (key === "font") {
      fontExpanded = expandFontShorthand(decl.value);
      if (!fontExpanded) {
        diagnostics.push({
          line: decl.line,
          blockId,
          severity: "error",
          message: `could not parse font shorthand "${decl.value}"`,
          hint: `Use: font: 600 15px/1.2 Inter, sans-serif;`
        });
      }
      continue;
    }
    explicitKeys.add(key);
    if (key === "display") {
      const disp = decl.value.trim().toLowerCase();
      if (disp === "inline-flex" || disp === "inline-grid") {
        const mapped = disp === "inline-grid" ? "grid" : "flex";
        props[rawKey] = mapped;
        diagnostics.push({
          line: decl.line,
          blockId,
          severity: "info",
          message: `folded "${disp}" to "${mapped}"`
        });
        continue;
      }
    }
    if (isBenignCssInertiaProp(key, decl.value)) {
      diagnostics.push({
        line: decl.line,
        blockId,
        severity: "info",
        message: `ignored "${rawKey}" (no layout effect in FISH)`
      });
      continue;
    }
    const clearStack = decl.value.trim().toLowerCase() === "none" ? CLEARING_STACK_TARGET[key] : undefined;
    if (clearStack && explicitStacks.has(clearStack)) {
      diagnostics.push({
        line: decl.line,
        blockId,
        severity: "error",
        message: `conflicting declarations: "${rawKey}: none" clears "${clearStack}" in the same block`,
        hint: `Keep only "${clearStack}" or "${rawKey}: none", not both`
      });
      continue;
    }
    if (applyClearingSugar(rawKey, decl.value, props)) continue;
    const trimmedVal = decl.value.trim();
    if (key === "backdrop-filter") {
      const lg = parseLiquidGlassBackdropFilter(trimmedVal);
      if (lg) {
        if (lg.error) {
          diagnostics.push({
            line: decl.line,
            blockId,
            severity: "error",
            message: lg.error,
            hint: `Use: backdrop-filter: liquid-glass(frost 12, depth 10);`
          });
        } else {
          const prev = Array.isArray(props.effects) ? (props.effects as Array<Record<string, unknown>>) : [];
          props.effects = [...prev, ...lg.effects];
        }
        continue;
      }
    }
    if (key === "tear") {
      const parsedTear = parseTearShorthand(trimmedVal);
      if (parsedTear.error) {
        diagnostics.push({
          line: decl.line,
          blockId,
          severity: "error",
          message: parsedTear.error,
          hint: `Use: tear: edge(bottom, scale 150, roughness 0.6);`
        });
      } else {
        const prev = Array.isArray(props.effects) ? (props.effects as Array<Record<string, unknown>>) : [];
        props.effects = [...prev, ...parsedTear.effects];
      }
      continue;
    }
    if (JSON_LITERAL_KEYS.has(key) && (trimmedVal.startsWith("[") || trimmedVal.startsWith("{"))) {
      try {
        const parsedJson = JSON.parse(trimmedVal);
        if (key === "effects" && Array.isArray(parsedJson) && Array.isArray(props.effects)) {
          props.effects = [...(props.effects as unknown[]), ...parsedJson];
        } else {
          props[rawKey] = parsedJson;
        }
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        const shown = trimmedVal.length > 90 ? `${trimmedVal.slice(0, 87)}...` : trimmedVal;
        diagnostics.push({
          line: decl.line,
          blockId,
          severity: "error",
          message: `invalid inline JSON for "${rawKey}" (${detail}) — got: ${shown}`,
          hint: `Use strict JSON with double-quoted keys and strings, e.g. ${rawKey}: [{...}];`
        });
      }
      continue;
    }
    props[rawKey] = coerceDeclarationValue(rawKey, decl.value);
  }

  if (fontExpanded) {
    for (const [k, v] of Object.entries(fontExpanded)) {
      if (!explicitKeys.has(k)) props[k] = v;
    }
  }

  return { props, childrenIds, parentId, index };
}

export function extractFishDslFences(text: string): Array<{ page?: string; code: string }> {
  const out: Array<{ page?: string; code: string }> = [];
  const re = /```fish(?:[ \t]+page=(?:"([^"]+)"|'([^']+)'|([^\s`]+)))?[ \t]*\r?\n([\s\S]*?)```/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out.push({
      page: m[1] ?? m[2] ?? m[3],
      code: m[4]
    });
  }
  return out;
}
