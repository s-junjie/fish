import type { DesignToken } from "../../../../core/dsl/types";
import type { NormalizationRepair } from "../../../../core/dsl/normalize/shared";
import { ELEMENT_PROPERTY_REGISTRY } from "../../../../core/dsl/property-registry";
import { FLAT_TEXT_KEYS } from "../../../../core/dsl/normalize/flat-text-keys";
import { FLAT_LAYOUT_KEYS } from "../../../../core/dsl/layout-flat";
import { parseInlineDeclarations, type CssDeclaration, type CssRule, type HtmlElementNode } from "./parser";

const toKebab = (key: string): string => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

const BOX_SIDE_INDEX: Record<string, { box: "margin" | "padding"; idx: 0 | 1 | 2 | 3 }> = {
  "margin-top": { box: "margin", idx: 0 },
  "margin-right": { box: "margin", idx: 1 },
  "margin-bottom": { box: "margin", idx: 2 },
  "margin-left": { box: "margin", idx: 3 },
  "padding-top": { box: "padding", idx: 0 },
  "padding-right": { box: "padding", idx: 1 },
  "padding-bottom": { box: "padding", idx: 2 },
  "padding-left": { box: "padding", idx: 3 }
};

export const SUPPORTED_CSS_PROPS: ReadonlySet<string> = new Set([
  "left",
  "top",
  "-webkit-line-clamp",
  ...Object.keys(BOX_SIDE_INDEX),
  ...FLAT_LAYOUT_KEYS,
  ...Object.keys(FLAT_TEXT_KEYS).map(toKebab),
  ...ELEMENT_PROPERTY_REGISTRY.filter((p) => p.category === "css").flatMap((p) => {
    const out = [toKebab(p.key)];
    if (p.publishedKey && p.publishedKey !== "(flattened)") out.push(p.publishedKey);
    for (const s of p.patchSpellings ?? []) out.push(s);
    return out;
  })
]);

const BENIGN_CSS_HINTS: ReadonlySet<string> = new Set([
  "appearance",
  "-webkit-appearance",
  "animation",
  "caret-color",
  "cursor",
  "flex-basis",
  "flex-shrink",
  "font-smoothing",
  "-webkit-font-smoothing",
  "-moz-osx-font-smoothing",
  "list-style",
  "list-style-type",
  "order",
  "overflow-wrap",
  "pointer-events",
  "resize",
  "text-decoration-thickness",
  "text-rendering",
  "text-underline-offset",
  "touch-action",
  "transition",
  "user-select",
  "-webkit-user-select",
  "will-change",
  "word-break"
]);

function matchesSimpleSelector(node: HtmlElementNode, selector: string): boolean {
  const tagMatch = /^([a-zA-Z*][\w-]*)/.exec(selector);
  if (tagMatch) {
    const tag = tagMatch[1].toLowerCase();
    if (tag !== "*" && node.tag !== tag) return false;
  }
  const rest = tagMatch ? selector.slice(tagMatch[1].length) : selector;
  const classes = (node.attrs.class ?? "").split(/\s+/).filter(Boolean);
  const tokenRe = /([.#])([a-zA-Z_-][\w-]*)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(rest)) !== null) {
    if (m[1] === "." && !classes.includes(m[2])) return false;
    if (m[1] === "#" && node.attrs.id !== m[2]) return false;
  }
  return true;
}

function matchesSelector(node: HtmlElementNode, selector: string, ancestors: readonly HtmlElementNode[]): boolean {
  const parts = selector.trim().split(/\s+/);
  if (!matchesSimpleSelector(node, parts[parts.length - 1])) return false;
  if (parts.length === 1) return true;
  let ancIdx = ancestors.length - 1;
  for (let i = parts.length - 2; i >= 0; i--) {
    let matched = false;
    while (ancIdx >= 0) {
      if (matchesSimpleSelector(ancestors[ancIdx], parts[i])) {
        matched = true;
        ancIdx--;
        break;
      }
      ancIdx--;
    }
    if (!matched) return false;
  }
  return true;
}

function expandBoxShorthand(val: string): [string, string, string, string] | null {
  const parts = val.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return [parts[0], parts[0], parts[0], parts[0]];
  if (parts.length === 2) return [parts[0], parts[1], parts[0], parts[1]];
  if (parts.length === 3) return [parts[0], parts[1], parts[2], parts[1]];
  if (parts.length === 4) return [parts[0], parts[1], parts[2], parts[3]];
  return null;
}

function resolveCssVars(
  value: string,
  cssVars: Record<string, string>,
  tokenNames: Map<string, string>
): string {
  const exactVar = /^var\(\s*(--[a-zA-Z0-9_-]+)(?:\s*,\s*([^)]+))?\s*\)$/.exec(value.trim());
  if (exactVar) {
    const varName = exactVar[1];
    const stripped = varName.slice(2);
    const token = tokenNames.get(varName) ?? tokenNames.get(stripped);
    if (token) return `$${token}`;
    if (cssVars[varName] !== undefined) return resolveCssVars(cssVars[varName], cssVars, tokenNames);
    if (exactVar[2] !== undefined) return exactVar[2].trim();
  }
  return value.replace(/var\(\s*(--[a-zA-Z0-9_-]+)(?:\s*,\s*([^)]+))?\s*\)/g, (full, varName: string, fallback?: string) => {
    const stripped = varName.slice(2);
    const token = tokenNames.get(varName) ?? tokenNames.get(stripped);
    if (token) return `$${token}`;
    if (cssVars[varName] !== undefined) return resolveCssVars(cssVars[varName], cssVars, tokenNames);
    if (fallback !== undefined) return fallback.trim();
    return full;
  });
}

export function buildTokenNameIndex(tokens: readonly DesignToken[] | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!tokens) return map;
  for (const tok of tokens) {
    map.set(tok.name, tok.name);
    map.set(`--${tok.name}`, tok.name);
    const kebab = tok.name.replace(/[/. ]+/g, "-").toLowerCase();
    map.set(kebab, tok.name);
    map.set(`--${kebab}`, tok.name);
  }
  return map;
}

export function collectElementStyles(
  node: HtmlElementNode,
  rules: readonly CssRule[],
  cssVars: Record<string, string>,
  tokenNames: Map<string, string>,
  path: string,
  repairs: NormalizationRepair[],
  ancestors: readonly HtmlElementNode[] = []
): Record<string, string> {
  const decls: CssDeclaration[] = [];
  for (const rule of rules) {
    if (matchesSelector(node, rule.selector, ancestors)) {
      decls.push(...rule.declarations);
    }
  }
  if (node.attrs.style) {
    decls.push(...parseInlineDeclarations(node.attrs.style, node.line));
  }

  const resolved: Record<string, string> = {};
  const boxSides: Record<"margin" | "padding", [string, string, string, string] | null> = {
    margin: null,
    padding: null
  };
  const boxSideDirty: Record<"margin" | "padding", boolean> = {
    margin: false,
    padding: false
  };

  for (const d of decls) {
    if (d.prop.startsWith("--")) continue;
    const rawVal = d.value.replace(/\s*!important\s*$/i, "").trim();
    const prop = d.prop === "-webkit-backdrop-filter" ? "backdrop-filter" : d.prop;
    if (prop === "outline" && /^(none|0)$/i.test(rawVal)) continue;
    if (!SUPPORTED_CSS_PROPS.has(prop)) {
      if (BENIGN_CSS_HINTS.has(prop)) continue;
      repairs.push({
        kind: "dropped-property",
        path: `${path}/${d.prop}`,
        message: `line ${d.line}: unsupported CSS property "${d.prop}: ${d.value}" cannot be compiled losslessly`
      });
      continue;
    }
    if (prop === "backdrop-filter" && /saturate|contrast|brightness|hue-rotate|sepia|invert|grayscale/i.test(rawVal)) {
      repairs.push({
        kind: "dropped-property",
        path: `${path}/backdrop-filter`,
        message: `line ${d.line}: unsupported backdrop-filter function in "${d.value}" (only blur(...) is supported)`
      });
      continue;
    }
    if (prop === "position" && !/^(relative|absolute|static)$/i.test(rawVal)) {
      repairs.push({
        kind: "dropped-property",
        path: `${path}/position`,
        message: `line ${d.line}: unsupported CSS position "${d.value}" (use relative | absolute)`
      });
      continue;
    }
    const val = resolveCssVars(rawVal, cssVars, tokenNames);
    const sideSpec = BOX_SIDE_INDEX[prop];
    if (sideSpec) {
      const sides = boxSides[sideSpec.box] ?? ["0", "0", "0", "0"];
      sides[sideSpec.idx] = val;
      boxSides[sideSpec.box] = sides;
      boxSideDirty[sideSpec.box] = true;
      continue;
    }
    if (prop === "margin" || prop === "padding") {
      const expanded = expandBoxShorthand(val);
      if (expanded) {
        boxSides[prop] = expanded;
        boxSideDirty[prop] = false;
      }
    }
    if (d.prop === "-webkit-backdrop-filter" && resolved["backdrop-filter"] !== undefined) continue;
    resolved[prop] = val;
  }

  for (const box of ["margin", "padding"] as const) {
    if (boxSideDirty[box] && boxSides[box]) {
      resolved[box] = boxSides[box]!.join(" ");
    }
  }
  return resolved;
}
