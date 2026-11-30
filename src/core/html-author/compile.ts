import type { AutoLayout, DesignDocument, DesignElement, TextSpan } from "../dsl/types";
import { AUTHORED_NORMALIZE_HOOKS } from "../dsl/normalize/authored-hooks";
import { normalizeElement } from "../dsl/normalize/element";
import { applyTokenShorthandsToElement } from "../dsl/normalize/token-shorthand";
import type { NormalizationRepair } from "../dsl/normalize/shared";
import { FLAT_TEXT_KEYS } from "../dsl/normalize/css-absorb";
import { parseHtml, type HtmlAstNode, type HtmlElementNode } from "./parser";
import { buildTokenNameIndex, collectElementStyles } from "./style-resolve";

export interface CompileHtmlOptions {
  doc?: DesignDocument;
  parentLayout?: AutoLayout | null;
  parentBox?: { width: number; height: number };
  idPrefix?: string;
}

export interface CompileHtmlResult {
  nodes: DesignElement[];
  variables: Record<string, string>;
  repairs: NormalizationRepair[];
}

const CONTAINER_TAGS = new Set([
  "div", "section", "header", "footer", "nav", "main", "aside", "article", "button", "form", "ul", "ol", "li", "a"
]);
const TEXT_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "p", "span", "label", "strong", "em", "b", "i", "small", "code"]);
const HEADING_DEFAULTS: Record<string, number> = { h1: 32, h2: 24, h3: 20, h4: 18, h5: 16, h6: 14 };

const TEXT_STYLE_PROPS: ReadonlySet<string> = new Set([
  "-webkit-line-clamp",
  ...Object.keys(FLAT_TEXT_KEYS).map((k) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`))
]);

const INHERITED_TEXT_PROPS: readonly string[] = [
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "text-align",
  "text-transform",
  "font-variant-numeric"
];

const SPECIAL_MAPPED_PROPS: ReadonlySet<string> = new Set(["left", "top", "object-fit"]);

type SpanStyle = NonNullable<TextSpan["style"]>;

function extractTextAndSpans(
  nodes: readonly HtmlAstNode[],
  rules: ReturnType<typeof parseHtml>["styles"][number]["rules"],
  cssVars: Record<string, string>,
  tokenNames: Map<string, string>,
  path: string,
  repairs: NormalizationRepair[],
  ancestors: readonly HtmlElementNode[] = []
): { content: string; spans: TextSpan[] } {
  let content = "";
  const spans: TextSpan[] = [];
  let hasStyled = false;

  const walk = (node: HtmlAstNode, inherited: SpanStyle, stack: readonly HtmlElementNode[]) => {
    if (node.kind === "text") {
      const normalized = node.text.replace(/\s+/g, " ");
      if (!normalized) return;
      content += normalized;
      const hasStyle = Object.keys(inherited).length > 0;
      if (hasStyle) hasStyled = true;
      spans.push(hasStyle ? { text: normalized, style: inherited } : { text: normalized });
      return;
    }
    if (node.tag === "br") {
      content += "\n";
      spans.push({ text: "\n" });
      return;
    }
    const next: SpanStyle = { ...inherited };
    if (node.tag === "b" || node.tag === "strong") next.fontWeight = 700;
    if (node.tag === "i" || node.tag === "em") next.fontStyle = "italic";
    if (node.tag === "u") next.textDecoration = ["underline"];
    if (node.tag === "s" || node.tag === "del") next.textDecoration = ["line-through"];

    const styles = collectElementStyles(node, rules, cssVars, tokenNames, path, repairs, stack);
    if (styles.color) next.color = styles.color;
    if (styles["font-weight"]) {
      const fw = Number(styles["font-weight"]);
      next.fontWeight = (Number.isFinite(fw) ? fw : styles["font-weight"]) as SpanStyle["fontWeight"];
    }
    if (styles["font-style"] === "italic" || styles["font-style"] === "normal") next.fontStyle = styles["font-style"];
    if (styles["font-size"]) {
      const fs = parseFloat(styles["font-size"]);
      if (Number.isFinite(fs)) next.fontSize = fs;
    }
    if (styles["font-family"]) next.fontFamily = styles["font-family"];

    const nextStack = [...stack, node];
    for (const child of node.children) walk(child, next, nextStack);
  };

  for (const n of nodes) walk(n, {}, ancestors);
  return { content: content.trim(), spans: hasStyled ? spans : [] };
}

function parseSizingAttr(rawAttr: string): unknown {
  const trimmed = rawAttr.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {
      return trimmed;
    }
  }
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return { width: parts[0], height: parts[0] };
  if (parts.length >= 2) return { width: parts[0], height: parts[1] };
  return trimmed;
}

function parseTearAttr(rawAttr: string): Record<string, unknown> {
  const trimmed = rawAttr.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { type: "tear", ...(parsed as Record<string, unknown>) };
      }
    } catch {
      return { type: "tear", side: trimmed };
    }
  }
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts[0] === "hole" || parts[0] === "scrap") {
    return { type: "tear", form: parts[0], ...(parts[1] ? { profile: parts[1] } : {}) };
  }
  return { type: "tear", side: parts[0], ...(parts[1] ? { profile: parts[1] } : {}) };
}

function applyFishAttrs(node: HtmlElementNode, raw: Record<string, unknown>): void {
  if (node.attrs.id) raw.id = node.attrs.id;
  const label = node.attrs["data-fish-name"] ?? node.attrs["aria-label"];
  if (label) raw.name = label;
  if (node.attrs["data-fish-corner-smoothing"] !== undefined) {
    const cs = Number(node.attrs["data-fish-corner-smoothing"]);
    if (Number.isFinite(cs)) raw.cornerSmoothing = cs;
  }
  if (node.attrs["data-fish-sizing"]) raw.sizing = parseSizingAttr(node.attrs["data-fish-sizing"]);
  if (node.attrs["data-fish-liquid-glass"] !== undefined) {
    raw.effects = [...(Array.isArray(raw.effects) ? raw.effects : []), { type: "liquid-glass" }];
  }
  if (node.attrs["data-fish-tear"]) {
    raw.effects = [...(Array.isArray(raw.effects) ? raw.effects : []), parseTearAttr(node.attrs["data-fish-tear"])];
  }
}

function compileNode(
  node: HtmlElementNode,
  ctx: {
    rules: ReturnType<typeof parseHtml>["styles"][number]["rules"];
    cssVars: Record<string, string>;
    tokenNames: Map<string, string>;
    repairs: NormalizationRepair[];
    nextId: () => string;
  },
  path: string,
  inheritedTextStyles: Record<string, string> = {},
  ancestors: HtmlElementNode[] = []
): Record<string, unknown> | null {
  const ownStyles = collectElementStyles(node, ctx.rules, ctx.cssVars, ctx.tokenNames, path, ctx.repairs, ancestors);
  const styles: Record<string, string> = { ...inheritedTextStyles, ...ownStyles };
  const nextInheritedText: Record<string, string> = { ...inheritedTextStyles };
  for (const prop of INHERITED_TEXT_PROPS) {
    if (ownStyles[prop] !== undefined) nextInheritedText[prop] = ownStyles[prop];
  }

  const raw: Record<string, unknown> = { id: node.attrs.id ?? ctx.nextId() };
  applyFishAttrs(node, raw);

  if (styles.left !== undefined) raw.x = styles.left;
  if (styles.top !== undefined) raw.y = styles.top;

  for (const [prop, val] of Object.entries(ownStyles)) {
    if (SPECIAL_MAPPED_PROPS.has(prop) || TEXT_STYLE_PROPS.has(prop)) continue;
    raw[prop] = val;
  }

  if (node.tag === "fish-instance") {
    raw.type = "instance";
    if (node.attrs.component) raw.componentId = node.attrs.component;
    return raw;
  }

  if (node.tag === "hr") {
    raw.type = "rect";
    if (raw.height === undefined) raw.height = 1;
    if (
      raw.background === undefined &&
      raw.fills === undefined &&
      raw.border === undefined &&
      raw["border-top"] === undefined &&
      raw["border-color"] === undefined
    ) {
      raw.fills = ["#E2E8F0"];
    }
    return raw;
  }

  if (node.tag === "input" || node.tag === "textarea") {
    raw.type = "frame";
    if (raw.display === undefined && raw.position !== "absolute") {
      raw.display = "flex";
      raw["flex-direction"] = "column";
    }
    const bodyText =
      node.tag === "textarea"
        ? extractTextAndSpans(node.children, ctx.rules, ctx.cssVars, ctx.tokenNames, path, ctx.repairs, [...ancestors, node]).content
        : node.attrs.value;
    const displayText = bodyText || node.attrs.placeholder || "";
    const isPlaceholder = !bodyText && Boolean(node.attrs.placeholder);
    if (displayText) {
      const textChild: Record<string, unknown> = {
        id: ctx.nextId(),
        type: "text",
        content: displayText
      };
      for (const prop of TEXT_STYLE_PROPS) {
        if (styles[prop] !== undefined) {
          textChild[prop === "-webkit-line-clamp" ? "line-clamp" : prop] = styles[prop];
        }
      }
      if (isPlaceholder && ownStyles.color === undefined) {
        textChild.color = "#94A3B8";
      }
      raw.children = [textChild];
    } else {
      raw.children = [];
    }
    return raw;
  }

  if (node.tag === "img") {
    raw.type = "rect";
    const src = node.attrs.src ?? "";
    const assetId = node.attrs["data-fish-asset-id"];
    raw.fills = [
      {
        type: "image",
        ...(assetId ? { assetId } : { src }),
        fit: styles["object-fit"] ?? "cover"
      }
    ];
    return raw;
  }

  if (node.tag === "svg") {
    raw.type = "path";
    if (node.attrs.viewbox) raw.viewBox = node.attrs.viewbox;
    const paths = node.children.filter((c): c is HtmlElementNode => c.kind === "element" && c.tag === "path");
    const dList = paths.map((p) => p.attrs.d).filter(Boolean);
    raw.d = dList.join(" ") || "M 0 0";
    const resolveColor = (val: string | undefined): string | undefined => {
      if (!val) return undefined;
      return /^currentcolor$/i.test(val.trim()) ? (styles.color ?? "#000000") : val;
    };
    const fill = resolveColor(paths[0]?.attrs.fill ?? node.attrs.fill ?? styles.color);
    if (fill && fill !== "none") raw.fills = [fill];
    const stroke = resolveColor(paths[0]?.attrs.stroke ?? node.attrs.stroke);
    if (stroke && stroke !== "none") {
      raw.strokes = [{ width: Number(paths[0]?.attrs["stroke-width"] ?? node.attrs["stroke-width"] ?? 2), color: stroke }];
    }
    return raw;
  }

  if (TEXT_TAGS.has(node.tag)) {
    raw.type = "text";
    const { content, spans } = extractTextAndSpans(node.children, ctx.rules, ctx.cssVars, ctx.tokenNames, path, ctx.repairs, [...ancestors, node]);
    raw.content = content;
    if (spans.length > 0) raw.spans = spans;
    for (const prop of TEXT_STYLE_PROPS) {
      if (styles[prop] !== undefined) {
        const key = prop === "-webkit-line-clamp" ? "line-clamp" : prop;
        raw[key] = styles[prop];
      }
    }
    if (HEADING_DEFAULTS[node.tag]) {
      if (ownStyles["font-size"] === undefined) raw["font-size"] = HEADING_DEFAULTS[node.tag];
      if (ownStyles["font-weight"] === undefined) raw["font-weight"] = 700;
    }
    if ((node.tag === "b" || node.tag === "strong") && ownStyles["font-weight"] === undefined) raw["font-weight"] = 700;
    if ((node.tag === "i" || node.tag === "em") && ownStyles["font-style"] === undefined) raw["font-style"] = "italic";
    return raw;
  }

  if (!CONTAINER_TAGS.has(node.tag)) {
    ctx.repairs.push({
      kind: "element",
      path,
      message: `line ${node.line}: unsupported HTML tag <${node.tag}>`
    });
    return null;
  }

  raw.type = "frame";
  if (raw.display === undefined && raw.position !== "absolute") {
    raw.display = "flex";
    raw["flex-direction"] = "column";
  }

  const elementChildren = node.children.filter((c): c is HtmlElementNode => c.kind === "element");
  const hasDirectText = node.children.some((c) => c.kind === "text" && c.text.trim().length > 0);
  const nextAncestors = [...ancestors, node];

  const children: Record<string, unknown>[] = [];
  if (elementChildren.length === 0 && hasDirectText) {
    const { content, spans } = extractTextAndSpans(node.children, ctx.rules, ctx.cssVars, ctx.tokenNames, `${path}/children/0`, ctx.repairs, nextAncestors);
    if (content) {
      const textChild: Record<string, unknown> = {
        id: ctx.nextId(),
        type: "text",
        content,
        ...(spans.length > 0 ? { spans } : {})
      };
      for (const prop of TEXT_STYLE_PROPS) {
        if (styles[prop] !== undefined) {
          textChild[prop === "-webkit-line-clamp" ? "line-clamp" : prop] = styles[prop];
        }
      }
      children.push(textChild);
    }
  } else {
    node.children.forEach((child, idx) => {
      if (child.kind === "element") {
        const compiled = compileNode(child, ctx, `${path}/children/${idx}`, nextInheritedText, nextAncestors);
        if (compiled) children.push(compiled);
      } else if (child.text.trim()) {
        const textChild: Record<string, unknown> = {
          id: ctx.nextId(),
          type: "text",
          content: child.text.trim()
        };
        for (const prop of TEXT_STYLE_PROPS) {
          if (styles[prop] !== undefined) {
            textChild[prop === "-webkit-line-clamp" ? "line-clamp" : prop] = styles[prop];
          }
        }
        children.push(textChild);
      }
    });
  }

  raw.children = children;
  return raw;
}

export function compileHtmlToFish(html: string, options: CompileHtmlOptions = {}): CompileHtmlResult {
  const { roots, styles } = parseHtml(html);
  const repairs: NormalizationRepair[] = [];
  const cssVars: Record<string, string> = {};
  const rules: ReturnType<typeof parseHtml>["styles"][number]["rules"] = [];

  for (const sheet of styles) {
    Object.assign(cssVars, sheet.variables);
    rules.push(...sheet.rules);
    for (const bad of sheet.unsupportedSelectors) {
      repairs.push({
        kind: "dropped-property",
        path: `/style/${bad.selector}`,
        message: `line ${bad.line}: unsupported CSS selector "${bad.selector}" cannot be compiled losslessly`
      });
    }
  }

  const tokenNames = buildTokenNameIndex(options.doc?.tokens);
  let seq = 1;
  const prefix = options.idPrefix ?? "html_";
  const nextId = () => `${prefix}${seq++}`;

  const rawNodes: Record<string, unknown>[] = [];
  roots.forEach((root, i) => {
    if (root.kind === "element") {
      const compiled = compileNode(root, { rules, cssVars, tokenNames, repairs, nextId }, `/html/${i}`);
      if (compiled) rawNodes.push(compiled);
    } else if (root.text.trim()) {
      rawNodes.push({ id: nextId(), type: "text", content: root.text.trim() });
    }
  });

  const nodes: DesignElement[] = [];

  rawNodes.forEach((raw, idx) => {
    const pre = options.doc?.tokens
      ? applyTokenShorthandsToElement(raw, options.doc.tokens, options.doc, `/html/${idx}`, repairs)
      : raw;
    const norm = normalizeElement(
      pre,
      "/html",
      idx,
      repairs,
      prefix,
      options.parentLayout ?? null,
      false,
      undefined,
      undefined,
      undefined,
      options.parentBox,
      AUTHORED_NORMALIZE_HOOKS
    );
    if (norm) nodes.push(norm);
  });

  return { nodes, variables: cssVars, repairs };
}
