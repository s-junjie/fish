
import type {
  ColorToken,
  DesignStyle,
  DesignToken,
  DocumentMode,
  NumberToken,
  NumberTokenCategory
} from "../dsl/types";
import { createNumberToken } from "../interactions/number-token-ops";
import { createColorToken } from "../interactions/token-ops";
import { composeColorAlpha } from "../geometry/color-utils";
import { absolutePx, parseCssColor } from "./css-values";

export const DARK_MODE: DocumentMode = { id: "dark", name: "Dark" };

export interface CustomProperty {
  base?: string;
  dark?: string;
}

export type CustomPropertyTable = Map<string, CustomProperty>;

export type AuthoredLookup = (property: string) => string | undefined;

export interface TokenLookup {
  name: (property: string | readonly string[]) => string | undefined;
  color: (property: string | readonly string[], computed: string) => string | undefined;
  number: (property: string | readonly string[], computed: number) => string | undefined;
}

const GLOBAL_SCOPE = /^(?::host\b|:host\(|:root\b|html\b|body\b|\*)/;
const DARK_MEDIA = /prefers-color-scheme\s*:\s*dark/i;
const VAR_RE = /var\(\s*(--[\w-]+)/;

const isDarkScope = (selector: string): boolean => /dark/i.test(selector) && !/light/i.test(selector);

function varNameOf(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const match = VAR_RE.exec(raw);
  return match ? match[1] : undefined;
}

export function tokenNameOf(cssName: string): string {
  const raw = cssName.replace(/^--/, "").trim();
  const at = raw.indexOf("-");
  if (at <= 0 || at === raw.length - 1) return raw || "token";
  return `${raw.slice(0, at)}/${raw.slice(at + 1)}`;
}

export function customPropertiesOf(shadow: ShadowRoot): CustomPropertyTable {
  const table: CustomPropertyTable = new Map();
  for (const sheet of Array.from(shadow.styleSheets ?? [])) {
    try {
      visitRules(sheet.cssRules, false, table);
    } catch {
      continue;
    }
  }
  return table;
}

function visitRules(rules: CSSRuleList | undefined, dark: boolean, table: CustomPropertyTable): void {
  if (!rules || typeof rules.length !== "number") return;
  for (const rule of Array.from(rules)) {
    const selectorText = (rule as CSSStyleRule).selectorText;
    if (typeof selectorText === "string") {
      const scopes = selectorText
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean);
      const global = scopes.some((part) => GLOBAL_SCOPE.test(part));
      const scoped = scopes.some(isDarkScope);
      if (!global && !scoped) continue;
      writeDeclarations((rule as CSSStyleRule).style, table, dark || scoped);
      continue;
    }
    const nested = (rule as CSSGroupingRule).cssRules;
    if (!nested || typeof nested.length !== "number") continue;
    const condition = (rule as CSSConditionRule).conditionText;
    visitRules(nested, dark || (typeof condition === "string" && DARK_MEDIA.test(condition)), table);
  }
}

function writeDeclarations(
  style: CSSStyleDeclaration | undefined,
  table: CustomPropertyTable,
  dark: boolean
): void {
  if (!style || typeof style.length !== "number") return;
  for (let i = 0; i < style.length; i += 1) {
    const name = style[i];
    if (typeof name !== "string" || !name.startsWith("--")) continue;
    const value = style.getPropertyValue(name).trim();
    if (!value) continue;
    const entry = table.get(name) ?? {};
    if (dark) entry.dark = value;
    else entry.base = value;
    table.set(name, entry);
  }
}

function declaredLength(raw: string): number | undefined {
  const value = raw.trim();
  if (!value) return undefined;
  const absolute = absolutePx(value);
  if (absolute !== undefined) return absolute;
  return /^-?\d*\.?\d+$/.test(value) ? Number(value) : undefined;
}

function isColorTokenWith(token: DesignToken, hex: string): token is ColorToken {
  return token.type === "color" && token.value === hex;
}

function tokenHex(color: { color: string; opacity?: number }): string {
  const hex6 = color.color.slice(0, 7);
  return typeof color.opacity === "number" && color.opacity < 1
    ? composeColorAlpha(hex6, Math.round(color.opacity * 100))
    : color.color;
}

export interface HtmlTokensOptions {
  tokens?: readonly DesignToken[];
}

export interface HtmlTokens {
  readonly tokens: DesignToken[];
  readonly modes: DocumentMode[];
  readonly numberModes: DocumentMode[];
  readonly bound: number;
  lookup: (authored: AuthoredLookup) => TokenLookup;
}

export function createHtmlTokens(table: CustomPropertyTable, options: HtmlTokensOptions = {}): HtmlTokens {
  const minted: DesignToken[] = [];
  const byName = new Map<string, DesignToken>();
  let usedDarkColor = false;
  let usedDarkNumber = false;
  let bound = 0;

  const declarationsFor = (cssName: string, authored: AuthoredLookup): CustomProperty => {
    const scoped = authored(cssName);
    if (scoped && !VAR_RE.test(scoped)) return { base: scoped, dark: table.get(cssName)?.dark };
    return table.get(cssName) ?? {};
  };

  const reuse = (cssName: string, matches: (token: DesignToken) => boolean): DesignToken | undefined => {
    for (const token of options.tokens ?? []) {
      if (token.name === tokenNameOf(cssName) && matches(token)) return token;
    }
    return undefined;
  };

  const colorToken = (cssName: string, computed: string, declared: CustomProperty): string => {
    const known = byName.get(cssName);
    if (known) {
      bound += 1;
      return known.id;
    }
    const dark = declared.dark ? parseCssColor(declared.dark) : undefined;
    const base =
      dark && dark.color === computed && declared.base
        ? parseCssColor(declared.base)?.color ?? computed
        : computed;

    const existing = reuse(cssName, (entry) => isColorTokenWith(entry, base));
    if (existing) {
      byName.set(cssName, existing);
      bound += 1;
      return existing.id;
    }

    const token = createColorToken(tokenNameOf(cssName), base);
    if (dark) {
      token.modes = { [DARK_MODE.id]: tokenHex(dark) };
      usedDarkColor = true;
    }
    minted.push(token);
    byName.set(cssName, token);
    bound += 1;
    return token.id;
  };

  const numberToken = (
    cssName: string,
    computed: number,
    declared: CustomProperty,
    category: NumberTokenCategory
  ): string => {
    const known = byName.get(cssName);
    if (known) {
      bound += 1;
      return known.id;
    }
    const dark = declared.dark ? declaredLength(declared.dark) : undefined;
    const base =
      dark !== undefined && Math.abs(dark - computed) < 0.01 && declared.base
        ? declaredLength(declared.base) ?? computed
        : computed;

    const existing = reuse(
      cssName,
      (entry): entry is NumberToken => entry.type === "number" && entry.value === base
    );
    if (existing) {
      byName.set(cssName, existing);
      bound += 1;
      return existing.id;
    }

    const token = createNumberToken(tokenNameOf(cssName), base, category);
    if (dark !== undefined) {
      token.modes = { [DARK_MODE.id]: dark };
      usedDarkNumber = true;
    }
    minted.push(token);
    byName.set(cssName, token);
    bound += 1;
    return token.id;
  };

  const nameFor = (property: string | readonly string[], authored: AuthoredLookup): string | undefined => {
    for (const candidate of typeof property === "string" ? [property] : property) {
      const name = varNameOf(authored(candidate));
      if (name) return name;
    }
    return undefined;
  };

  return {
    tokens: minted,
    get modes(): DocumentMode[] {
      return usedDarkColor ? [DARK_MODE] : [];
    },
    get numberModes(): DocumentMode[] {
      return usedDarkNumber ? [DARK_MODE] : [];
    },
    get bound(): number {
      return bound;
    },
    lookup(authored: AuthoredLookup): TokenLookup {
      return {
        name: (property) => nameFor(property, authored),
        color: (property, computed) => {
          const cssName = nameFor(property, authored);
          return cssName ? colorToken(cssName, computed, declarationsFor(cssName, authored)) : undefined;
        },
        number: (property, computed) => {
          const cssName = nameFor(property, authored);
          return cssName
            ? numberToken(cssName, computed, declarationsFor(cssName, authored), categoryFor(property, cssName))
            : undefined;
        }
      };
    }
  };
}

export function categoryFor(property: string | readonly string[], cssName: string): NumberTokenCategory {
  const first = typeof property === "string" ? property : property[0] ?? "";
  if (first.startsWith("border-") && first.endsWith("-radius")) return "radius";
  if (first === "gap" || first === "row-gap" || first === "column-gap") return "spacing";
  if (first.startsWith("padding")) return "spacing";
  if (first === "font-size" || first === "letter-spacing" || first === "line-height") return "typography";
  if (first.endsWith("-width")) return "stroke";

  const name = cssName.replace(/^--/, "").toLowerCase();
  if (name.includes("radius")) return "radius";
  if (/space|spacing|gap|pad|margin|inset/.test(name)) return "spacing";
  if (/font|text|type|leading|tracking/.test(name)) return "typography";
  if (/border|stroke|outline|ring/.test(name)) return "stroke";
  if (/shadow|blur|elevation/.test(name)) return "effect";
  return "size";
}
