import { canonicalKey, isPlainObject } from "./shared";

const ROOT_FONT_SIZE = 16;

const FOREIGN_SOURCE_ROOTS = new Set(["assets", "htmlSources", "shaders"]);
const FOREIGN_SOURCE_KEYS = new Set(["srcdoc"]);

const LENGTH_KEYS = new Set([
  "width",
  "height",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
  "gap",
  "row-gap",
  "column-gap",
  "column-width-min",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "padding-inline",
  "padding-block",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "margin-inline",
  "margin-block",
  "border-radius",
  "corner-radius",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius",
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
  "stroke-width",
  "letter-spacing",
  "line-height",
  "font-size",
  "x",
  "y",
  "offset-x",
  "offset-y",
  "blur"
]);

const BOX_SHAPE_KEYS = new Set(["padding", "margin", "border-radius", "corner-radius"]);
const TRACK_LIST_KEYS = new Set(["grid-template-columns", "grid-template-rows"]);
const UNITLESS_NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

export type Variables = Record<string, string | number>;

export interface VarModeContext {
  theme?: string;
  numberMode?: string;
}

export type TokenVarFallback = (name: string, modes?: VarModeContext) => string | number | undefined;

export interface ResolveValuesHelpers {
  evalConstantPx: (input: string, rootRem?: number) => number | undefined;
  simplifyLengthExpr: (input: string, rootRem?: number) => string | undefined;
  splitTopLevelWhitespace: (raw: string) => string[];
}

export interface UnresolvedVar {
  path: string;
  text: string;
}

export interface ResolvedValues {
  value: unknown;
  unresolved: UnresolvedVar[];
}

export const normalizeVarName = (name: string): string => {
  const trimmed = name.trim();
  return trimmed.startsWith("--") ? trimmed.slice(2) : trimmed;
};

export function collectVariables(raw: unknown): Variables {
  const vars: Variables = {};
  if (!isPlainObject(raw)) return vars;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string" || typeof value === "number") vars[normalizeVarName(key)] = value;
  }
  return vars;
}

export function splitTopComma(inner: string): { name: string; fallback?: string } {
  let depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) return { name: inner.slice(0, i), fallback: inner.slice(i + 1) };
  }
  return { name: inner };
}

export function hasVarCall(input: string): boolean {
  if (!input.includes("(")) return false;
  return input.toLowerCase().includes("var(");
}

export function hasVarCallInValue(value: unknown): boolean {
  if (typeof value === "string") return hasVarCall(value);
  if (Array.isArray(value)) return value.some(hasVarCallInValue);
  if (isPlainObject(value)) return Object.values(value).some(hasVarCallInValue);
  return false;
}

function substituteOnce(
  input: string,
  vars: Variables,
  tokenFallback?: TokenVarFallback,
  modes?: VarModeContext
): string {
  const lower = input.toLowerCase();
  let result = "";
  let cursor = 0;
  for (;;) {
    const idx = lower.indexOf("var(", cursor);
    if (idx === -1) {
      result += input.slice(cursor);
      return result;
    }
    result += input.slice(cursor, idx);
    const open = idx + 4;
    let depth = 1;
    let j = open;
    for (; j < input.length; j++) {
      const ch = input[j];
      if (ch === "(") depth++;
      else if (ch === ")" && --depth === 0) break;
    }
    if (depth !== 0) {
      result += input.slice(idx);
      return result;
    }
    const { name, fallback } = splitTopComma(input.slice(open, j));
    const key = normalizeVarName(name);
    const value = Object.prototype.hasOwnProperty.call(vars, key)
      ? vars[key]
      : tokenFallback?.(key, modes);
    if (value !== undefined) {
      result += String(value);
    } else if (fallback !== undefined && fallback.trim() !== "") {
      result += substituteOnce(fallback.trim(), vars, tokenFallback, modes);
    } else {
      result += input.slice(idx, j + 1);
    }
    cursor = j + 1;
  }
}

function resolveVars(
  input: string,
  vars: Variables,
  tokenFallback?: TokenVarFallback,
  modes?: VarModeContext
): string {
  if (!hasVarCall(input)) return input;
  let out = input;
  for (let i = 0; i < 10; i++) {
    const next = substituteOnce(out, vars, tokenFallback, modes);
    if (next === out) return out;
    out = next;
  }
  return out;
}

function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (depth === 0 && ch === ",") {
      parts.push(input.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(input.slice(start));
  return parts;
}

export function createResolveValues(h: ResolveValuesHelpers) {
  const toPx = (expr: string, root: number): number | undefined => h.evalConstantPx(expr.trim(), root);

  function rewriteLengthToken(token: string, root: number): string | undefined {
    const whole = toPx(token, root);
    if (whole !== undefined) return `${whole}px`;
    return h.simplifyLengthExpr(token, root);
  }

  function rewriteLengthString(input: string, root: number): string {
    const whole = rewriteLengthToken(input, root);
    if (whole !== undefined) return whole;
    const parts = h.splitTopLevelWhitespace(input.trim());
    if (parts.length < 2) return input;
    const rewritten = parts.map((p) => (p === "/" ? "/" : rewriteLengthToken(p, root)));
    if (rewritten.some((p) => p === undefined)) return input;
    return rewritten.join(" ");
  }

  function rewriteTrackToken(token: string, root: number): string {
    const whole = toPx(token, root);
    if (whole !== undefined) return `${whole}px`;
    const call = /^([a-z-]+)\(([\s\S]*)\)$/i.exec(token.trim());
    if (!call) return token;
    const name = call[1].toLowerCase();
    const inner = call[2];
    if (name === "repeat") {
      const parts = splitTopLevelCommas(inner);
      if (parts.length < 2) return token;
      const trackList = parts.slice(1).join(",");
      return `repeat(${parts[0].trim()}, ${rewriteTrackList(trackList, root)})`;
    }
    if (name === "minmax" || name === "fit-content") {
      return `${call[1]}(${splitTopLevelCommas(inner).map((part) => rewriteTrackToken(part.trim(), root)).join(", ")})`;
    }
    return token;
  }

  function rewriteTrackList(input: string, root: number): string {
    const parts = h.splitTopLevelWhitespace(input.trim());
    if (parts.length === 0) return input;
    return parts.map((part) => rewriteTrackToken(part, root)).join(" ");
  }

  function walk(
    value: unknown,
    key: string | undefined,
    vars: Variables,
    path: string,
    unresolved: UnresolvedVar[],
    forceLength = false,
    tokenFallback?: TokenVarFallback,
    modes?: VarModeContext
  ): unknown {
    if (typeof value === "string") {
      if (key !== undefined && FOREIGN_SOURCE_KEYS.has(canonicalKey(key))) return value;
      let out = resolveVars(value, vars, tokenFallback, modes);
      if (hasVarCall(out)) unresolved.push({ path, text: value });
      const canon = key !== undefined ? canonicalKey(key) : undefined;
      if (canon !== undefined && TRACK_LIST_KEYS.has(canon)) {
        out = rewriteTrackList(out, ROOT_FONT_SIZE);
      } else if (forceLength || (canon !== undefined && LENGTH_KEYS.has(canon))) {
        if (!(canon === "line-height" && UNITLESS_NUMBER_RE.test(out.trim()))) {
          out = rewriteLengthString(out, ROOT_FONT_SIZE);
        }
      }
      return out;
    }
    if (Array.isArray(value)) {
      return value.map((entry, index) =>
        walk(entry, key, vars, `${path}/${index}`, unresolved, forceLength, tokenFallback, modes)
      );
    }
    if (isPlainObject(value)) {
      const nextTheme = typeof value.themeMode === "string" && value.themeMode ? value.themeMode : modes?.theme;
      const nextNumberMode =
        typeof value.numberMode === "string" && value.numberMode ? value.numberMode : modes?.numberMode;
      const childModes =
        nextTheme !== modes?.theme || nextNumberMode !== modes?.numberMode
          ? { theme: nextTheme, numberMode: nextNumberMode }
          : modes;
      const forceChildren = key !== undefined && BOX_SHAPE_KEYS.has(canonicalKey(key));
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) {
        if (path === "" && FOREIGN_SOURCE_ROOTS.has(k)) {
          out[k] = v;
          continue;
        }
        out[k] = walk(v, k, vars, `${path}/${k}`, unresolved, forceChildren, tokenFallback, childModes);
      }
      return out;
    }
    return value;
  }

  function resolveValueTokens(
    input: unknown,
    vars: Variables,
    tokenFallback?: TokenVarFallback
  ): ResolvedValues {
    const unresolved: UnresolvedVar[] = [];
    const value = walk(input, undefined, vars, "", unresolved, false, tokenFallback);
    return { value, unresolved };
  }

  return { resolveValueTokens };
}
