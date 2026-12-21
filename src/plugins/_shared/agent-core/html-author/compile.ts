import type { AutoLayout, ComponentOverride, DesignDocument, DesignElement, TextSpan } from "../../../../core/dsl/types";
import { applyTokenShorthandsToElement } from "../token-shorthand";
import type { NormalizationRepair } from "../../../../core/dsl/normalize/shared";
import { FLAT_TEXT_KEYS } from "../../../../core/dsl/normalize/flat-text-keys";
import { AGENT_AUTHORED_HOOKS } from "../authored-hooks";
import { normalizeElement } from "../../../_host";
import { parseHtml, type HtmlAstNode, type HtmlElementNode } from "./parser";
import { buildTokenNameIndex, collectElementStyles } from "./style-resolve";

export interface CompileHtmlOptions {
  doc?: DesignDocument;
  parentLayout?: AutoLayout | null;
  parentBox?: { width: number; height: number };
  idPrefix?: string;
}

export interface PendingIconAsset {
  elementId: string;
  icon: string;
  color?: string;
}

export interface PendingPhotoAsset {
  elementId: string;
  query: string;
}

export interface CompileHtmlResult {
  nodes: DesignElement[];
  variables: Record<string, string>;
  repairs: NormalizationRepair[];
  pendingIcons?: PendingIconAsset[];
  pendingPhotos?: PendingPhotoAsset[];
}

const CONTAINER_TAGS = new Set([
  "div", "section", "header", "footer", "nav", "main", "aside", "article", "button", "form", "ul", "ol", "li", "a", "figure", "figcaption"
]);
const TEXT_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "p", "span", "label", "strong", "em", "b", "i", "small", "code", "time", "mark"]);
const HEADING_DEFAULTS: Record<string, number> = { h1: 32, h2: 24, h3: 20, h4: 18, h5: 16, h6: 14 };
const LEAF_LAYOUT_STRIPS = ["display", "flex-direction", "justify-content", "align-items", "align-content", "flex-wrap", "gap", "row-gap", "column-gap"];

function svgElPathData(node: HtmlElementNode): string {
  const numAttr = (k: string, d = 0) => {
    const v = Number(node.attrs[k]);
    return Number.isFinite(v) ? v : d;
  };
  switch (node.tag) {
    case "path":
      return node.attrs.d ?? "";
    case "rect": {
      const x = numAttr("x"), y = numAttr("y"), w = numAttr("width"), h = numAttr("height");
      return w > 0 && h > 0 ? `M${x} ${y}H${x + w}V${y + h}H${x}Z` : "";
    }
    case "circle": {
      const cx = numAttr("cx"), cy = numAttr("cy"), r = numAttr("r");
      return r > 0 ? `M${cx - r} ${cy}A${r} ${r} 0 1 0 ${cx + r} ${cy}A${r} ${r} 0 1 0 ${cx - r} ${cy}Z` : "";
    }
    case "ellipse": {
      const cx = numAttr("cx"), cy = numAttr("cy"), rx = numAttr("rx"), ry = numAttr("ry");
      return rx > 0 && ry > 0 ? `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z` : "";
    }
    case "line": {
      return `M${numAttr("x1")} ${numAttr("y1")}L${numAttr("x2")} ${numAttr("y2")}`;
    }
    case "polyline":
    case "polygon": {
      const pts = (node.attrs.points ?? "").trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
      if (pts.length < 4) return "";
      const cmds = [`M${pts[0]} ${pts[1]}`];
      for (let i = 2; i + 1 < pts.length; i += 2) cmds.push(`L${pts[i]} ${pts[i + 1]}`);
      if (node.tag === "polygon") cmds.push("Z");
      return cmds.join(" ");
    }
    default:
      return "";
  }
}

function collectSvgPrimitives(nodes: readonly HtmlAstNode[]): HtmlElementNode[] {
  const out: HtmlElementNode[] = [];
  for (const child of nodes) {
    if (child.kind !== "element") continue;
    if (child.tag === "g" || child.tag === "svg") out.push(...collectSvgPrimitives(child.children));
    else if (svgElPathData(child)) out.push(child);
  }
  return out;
}

function stripLeafLayoutProps(raw: Record<string, unknown>): void {
  for (const k of LEAF_LAYOUT_STRIPS) delete raw[k];
}

function hasBoxContainerStyle(node: HtmlElementNode, ownStyles: Record<string, string>): boolean {
  if (
    ownStyles.padding !== undefined ||
    ownStyles.gap !== undefined ||
    ownStyles["flex-direction"] !== undefined ||
    ownStyles["align-items"] !== undefined ||
    ownStyles["justify-content"] !== undefined ||
    ownStyles.background !== undefined ||
    ownStyles["background-color"] !== undefined ||
    ownStyles.border !== undefined ||
    ownStyles["border-radius"] !== undefined ||
    ownStyles["box-shadow"] !== undefined
  ) {
    return true;
  }
  const disp = ownStyles.display?.trim().toLowerCase();
  if (disp === "flex" || disp === "inline-flex" || disp === "grid" || disp === "inline-grid" || disp === "block" || disp === "inline-block") {
    return true;
  }
  return node.children.some(
    (c) => c.kind === "element" && !TEXT_TAGS.has(c.tag) && c.tag !== "br" && c.tag !== "u" && c.tag !== "s" && c.tag !== "del"
  );
}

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
  const label = node.attrs["data-fish-name"] ?? node.attrs["data-slot"] ?? node.attrs["aria-label"];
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

interface CompileNodeContext {
  rules: ReturnType<typeof parseHtml>["styles"][number]["rules"];
  cssVars: Record<string, string>;
  tokenNames: Map<string, string>;
  repairs: NormalizationRepair[];
  nextId: () => string;
  componentsByName: Map<string, Record<string, unknown>>;
  pendingIcons: PendingIconAsset[];
  pendingPhotos: PendingPhotoAsset[];
}

function indexDocComponents(doc: DesignDocument | undefined, out: Map<string, Record<string, unknown>>): void {
  if (!doc) return;
  const walk = (els: readonly DesignElement[] | undefined) => {
    if (!els) return;
    for (const el of els) {
      if (el.type === "component") {
        const rec = el as unknown as Record<string, unknown>;
        out.set(el.id.toLowerCase(), rec);
        if (el.name) out.set(el.name.trim().toLowerCase(), rec);
      }
      if ("children" in el && Array.isArray(el.children)) walk(el.children);
    }
  };
  for (const p of doc.pages) walk(p.children);
  if (Array.isArray(doc.components)) walk(doc.components as readonly DesignElement[]);
}

function findMasterSlotTarget(master: Record<string, unknown> | undefined, slotKey: string): string | null {
  if (!master) return null;
  const key = slotKey.trim().toLowerCase();
  const walk = (els: unknown): string | null => {
    if (!Array.isArray(els)) return null;
    for (const item of els) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === "string" ? rec.id : "";
      const name = typeof rec.name === "string" ? rec.name.trim().toLowerCase() : "";
      if (id.toLowerCase() === key || name === key) return id;
      const nested = walk(rec.children);
      if (nested) return nested;
    }
    return null;
  };
  return walk(master.children);
}

function compileNode(
  node: HtmlElementNode,
  ctx: CompileNodeContext,
  path: string,
  inheritedTextStyles: Record<string, string> = {},
  ancestors: HtmlElementNode[] = []
): Record<string, unknown> | null {
  if (node.tag === "br") return null;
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

  const iconAttr = node.attrs["data-fish-icon"]?.trim();
  if (iconAttr) {
    raw.type = "path";
    stripLeafLayoutProps(raw);
    if (!raw.name) raw.name = iconAttr;
    if (raw.width === undefined) raw.width = 24;
    if (raw.height === undefined) raw.height = 24;
    raw.d = "M12 5v14M5 12h14";
    raw.strokes = [{ width: 2, color: styles.color ?? "#111827", cap: "round", join: "round" }];
    ctx.pendingIcons.push({ elementId: String(raw.id), icon: iconAttr, color: styles.color });
    return raw;
  }

  const instanceAttr = (node.tag === "fish-instance" ? node.attrs.component : node.attrs["data-fish-instance"])?.trim();
  if (instanceAttr) {
    raw.type = "instance";
    const master = ctx.componentsByName.get(instanceAttr.toLowerCase());
    raw.componentId = master && typeof master.id === "string" ? master.id : instanceAttr;
    if (!raw.name) raw.name = instanceAttr;
    const overrides: ComponentOverride[] = [];
    for (const child of node.children) {
      if (child.kind !== "element") continue;
      const slot = child.attrs["data-slot"] ?? child.attrs["data-fish-name"] ?? child.attrs.id;
      if (!slot) continue;
      const targetId = findMasterSlotTarget(master, slot);
      if (!targetId) continue;
      const childText = extractTextAndSpans([child], ctx.rules, ctx.cssVars, ctx.tokenNames, path, ctx.repairs, [...ancestors, node]).content;
      if (childText) overrides.push({ targetId, property: "content", value: childText });
    }
    if (overrides.length > 0) raw.overrides = overrides;
    return raw;
  }

  const photoAttr = node.attrs["data-fish-photo"]?.trim();
  if (node.tag === "img" || photoAttr) {
    raw.type = "rect";
    stripLeafLayoutProps(raw);
    const src = node.attrs.src ?? "";
    const assetId = node.attrs["data-fish-asset-id"];
    if (photoAttr && !assetId && !src) {
      if (!raw.name) raw.name = photoAttr;
      raw.fills = [{ type: "solid", color: "#26282E" }];
      ctx.pendingPhotos.push({ elementId: String(raw.id), query: photoAttr });
      return raw;
    }
    raw.fills = [
      {
        type: "image",
        ...(assetId ? { assetId } : { src }),
        fit: styles["object-fit"] ?? "cover"
      }
    ];
    return raw;
  }

  if (node.tag === "hr") {
    raw.type = "rect";
    stripLeafLayoutProps(raw);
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

  if (node.tag === "svg") {
    raw.type = "path";
    stripLeafLayoutProps(raw);
    if (node.attrs.viewbox) raw.viewBox = node.attrs.viewbox;
    if (raw.width === undefined && node.attrs.width) raw.width = node.attrs.width;
    if (raw.height === undefined && node.attrs.height) raw.height = node.attrs.height;
    const primitives = collectSvgPrimitives(node.children);
    const dList = primitives.map(svgElPathData).filter(Boolean);
    raw.d = dList.join(" ") || "M 0 0";
    const resolveColor = (val: string | undefined): string | undefined => {
      if (!val) return undefined;
      return /^currentcolor$/i.test(val.trim()) ? (styles.color ?? "#000000") : val;
    };
    const fill = resolveColor(primitives[0]?.attrs.fill ?? node.attrs.fill ?? styles.color);
    if (fill && fill !== "none") raw.fills = [fill];
    const stroke = resolveColor(primitives[0]?.attrs.stroke ?? node.attrs.stroke);
    if (stroke && stroke !== "none") {
      raw.strokes = [{ width: Number(primitives[0]?.attrs["stroke-width"] ?? node.attrs["stroke-width"] ?? 2), color: stroke }];
    }
    return raw;
  }

  const isContainerTag = CONTAINER_TAGS.has(node.tag);
  if (TEXT_TAGS.has(node.tag) && !hasBoxContainerStyle(node, ownStyles)) {
    raw.type = "text";
    stripLeafLayoutProps(raw);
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

  if (!isContainerTag && !TEXT_TAGS.has(node.tag)) {
    ctx.repairs.push({
      kind: "element",
      path,
      message: `line ${node.line}: unsupported HTML tag <${node.tag}>`
    });
    return null;
  }

  const compAttr = node.attrs["data-fish-component"]?.trim();
  raw.type = compAttr ? "component" : "frame";
  if (compAttr && !raw.name) raw.name = compAttr;
  const disp = typeof raw.display === "string" ? raw.display.trim().toLowerCase() : "";
  if (disp === "block" || disp === "inline-block" || disp === "inline") {
    raw.display = "flex";
    if (raw["flex-direction"] === undefined) raw["flex-direction"] = "column";
  } else if (raw.display === undefined && raw.position !== "absolute") {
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
  if (compAttr) {
    ctx.componentsByName.set(compAttr.toLowerCase(), raw);
    ctx.componentsByName.set(String(raw.id).toLowerCase(), raw);
  }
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
  const componentsByName = new Map<string, Record<string, unknown>>();
  indexDocComponents(options.doc, componentsByName);
  const pendingIcons: PendingIconAsset[] = [];
  const pendingPhotos: PendingPhotoAsset[] = [];

  const compileCtx: CompileNodeContext = {
    rules,
    cssVars,
    tokenNames,
    repairs,
    nextId,
    componentsByName,
    pendingIcons,
    pendingPhotos
  };

  const rawNodes: Record<string, unknown>[] = [];
  roots.forEach((root, i) => {
    if (root.kind === "element") {
      const compiled = compileNode(root, compileCtx, `/html/${i}`);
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
      AGENT_AUTHORED_HOOKS
    );
    if (norm) nodes.push(norm);
  });

  return {
    nodes,
    variables: cssVars,
    repairs,
    ...(pendingIcons.length > 0 ? { pendingIcons } : {}),
    ...(pendingPhotos.length > 0 ? { pendingPhotos } : {})
  };
}
