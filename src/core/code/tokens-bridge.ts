import type { CodeModuleDef, ColorToken, DesignDocument, DesignToken, NumberToken } from "../dsl/types";
import { numberModeOf, themeOf, tryColorTokenValue, tryNumberTokenValue } from "../dsl/token-value";

export interface ResolvedCodeTokens {
  theme: string;
  numberMode: string;
  tokens: Record<string, string | number>;
  cssVars: Record<string, string>;
}

function tokenSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function codePropTokenRef(name: string): string {
  return `$${tokenSlug(name)}`;
}

export function parseCodeTokenRef(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith("$") && trimmed.length > 1) {
    const slug = tokenSlug(trimmed.slice(1));
    return slug || null;
  }
  const varMatch = /^var\(\s*--(?:fish-token-)?([A-Za-z0-9_-]+)(?:\s*,\s*([^)]+))?\s*\)$/.exec(trimmed);
  if (varMatch) {
    const slug = tokenSlug(varMatch[1]);
    return slug || null;
  }
  return null;
}

export function findBoundCodeToken(
  doc: Pick<DesignDocument, "tokens" | "activeTheme" | "activeNumberMode">,
  raw: unknown,
  kind: "color"
): { token: ColorToken; value: string } | undefined;
export function findBoundCodeToken(
  doc: Pick<DesignDocument, "tokens" | "activeTheme" | "activeNumberMode">,
  raw: unknown,
  kind: "number"
): { token: NumberToken; value: number } | undefined;
export function findBoundCodeToken(
  doc: Pick<DesignDocument, "tokens" | "activeTheme" | "activeNumberMode">,
  raw: unknown,
  kind: "color" | "number"
): { token: DesignToken; value: string | number } | undefined {
  const slug = parseCodeTokenRef(raw);
  if (!slug) return undefined;
  const list = doc.tokens ?? [];
  if (kind === "color") {
    const colorToken = list.find(
      (tok): tok is ColorToken => Boolean(tok && tok.type === "color" && tokenSlug(tok.name) === slug)
    );
    if (!colorToken) return undefined;
    const val = tryColorTokenValue(colorToken, themeOf(doc), list);
    return val !== undefined ? { token: colorToken, value: val } : undefined;
  }
  const numberToken = list.find(
    (tok): tok is NumberToken => Boolean(tok && tok.type === "number" && tokenSlug(tok.name) === slug)
  );
  if (!numberToken) return undefined;
  const val = tryNumberTokenValue(numberToken, numberModeOf(doc), list);
  return val !== undefined ? { token: numberToken, value: val } : undefined;
}

export function resolveDocCodeTokens(
  doc: Pick<DesignDocument, "tokens" | "activeTheme" | "activeNumberMode">,
  overrides?: { theme?: string; numberMode?: string }
): ResolvedCodeTokens {
  const theme = overrides?.theme || themeOf(doc);
  const numberMode = overrides?.numberMode || numberModeOf(doc);
  const tokens: Record<string, string | number> = {};
  const cssVars: Record<string, string> = {};
  const list = doc.tokens ?? [];
  for (let i = 0; i < list.length; i++) {
    const tok = list[i];
    if (!tok || !tok.name) continue;
    const slug = tokenSlug(tok.name);
    if (!slug) continue;
    if (tok.type === "color") {
      const value = tryColorTokenValue(tok, theme, list);
      if (value !== undefined) {
        tokens[slug] = value;
        cssVars[`--fish-token-${slug}`] = value;
      }
    } else if (tok.type === "number") {
      const value = tryNumberTokenValue(tok, numberMode, list);
      if (value !== undefined) {
        tokens[slug] = value;
        cssVars[`--fish-token-${slug}`] = `${value}`;
      }
    }
  }
  return { theme, numberMode, tokens, cssVars };
}

export function resolveCodePropValue(
  raw: string | number | boolean,
  tokens: Record<string, string | number>
): string | number | boolean {
  if (typeof raw !== "string") return raw;
  const trimmed = raw.trim();
  if (trimmed.startsWith("$") && trimmed.length > 1) {
    const slug = tokenSlug(trimmed.slice(1));
    if (slug in tokens) return tokens[slug];
  }
  const varMatch = /^var\(\s*--(?:fish-token-)?([A-Za-z0-9_-]+)(?:\s*,\s*([^)]+))?\s*\)$/.exec(trimmed);
  if (varMatch) {
    const slug = tokenSlug(varMatch[1]);
    if (slug in tokens) return tokens[slug];
    if (varMatch[2] !== undefined) return varMatch[2].trim();
  }
  return raw;
}

export function resolveCodeProps(
  mod: Pick<CodeModuleDef, "props"> | undefined,
  instanceProps: Record<string, string | number | boolean> | undefined,
  tokens: Record<string, string | number>
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (mod?.props) {
    for (const def of mod.props) {
      out[def.name] = resolveCodePropValue(def.default, tokens);
    }
  }
  if (instanceProps) {
    for (const [k, v] of Object.entries(instanceProps)) {
      out[k] = resolveCodePropValue(v, tokens);
    }
  }
  return out;
}

export function resolveDocCodeAssets(
  doc: Pick<DesignDocument, "assets">,
  mod: Pick<CodeModuleDef, "source"> | undefined,
  instanceProps: Record<string, string | number | boolean> | undefined
): Record<string, string> {
  const list = doc.assets ?? [];
  if (list.length === 0) return {};
  const haystacks: string[] = [];
  if (mod?.source) haystacks.push(mod.source);
  if (instanceProps) {
    for (const v of Object.values(instanceProps)) {
      if (typeof v === "string" && v) haystacks.push(v);
    }
  }
  if (haystacks.length === 0) return {};
  const text = haystacks.join("\n");
  const out: Record<string, string> = {};
  for (const asset of list) {
    if (!asset?.id || !asset.uri || asset.id.length < 2) continue;
    if (text.includes(asset.id)) out[asset.id] = asset.uri;
  }
  return out;
}

export function formatTokenCssBlock(cssVars: Record<string, string>, theme: string): string {
  const lines = Object.entries(cssVars).map(([k, v]) => `${k}: ${v};`);
  const scheme = theme === "dark" ? "dark" : "light";
  lines.push(`color-scheme: ${scheme};`);
  return `:root{${lines.join("")}}`;
}
