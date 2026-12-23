
import { collectAssets, type AssetStore } from "./html-assets";
import { authoredFromAttribute } from "./html-authored";
import { materializePseudoElements, suppressPseudos, type Materialized } from "./html-pseudo";
import { customPropertiesOf, type CustomPropertyTable } from "./html-tokens";

export interface MountedHtml {
  documentElement: HTMLElement;
  body: HTMLElement;
  origin: { x: number; y: number };
  pseudos: Materialized;
  assets: AssetStore;
  measureNormalLineHeight(font: NormalLineHeightQuery): number | undefined;
  authored: (el: Element, property: string) => string | undefined;
  customProperties: () => CustomPropertyTable;
  dispose: () => void;
}

export interface NormalLineHeightQuery {
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  fontStyle: string;
  fontVariantNumeric: string;
}

const HOST_OFFSET = -100000;

const SKIP_TAGS = new Set([
  "script",
  "style",
  "link",
  "meta",
  "title",
  "base",
  "noscript",
  "template",
  "option",
  "optgroup"
]);

export function shouldSkipTag(tagName: string): boolean {
  return SKIP_TAGS.has(tagName.toLowerCase());
}

const DEFAULT_SVG_SIZE = { width: 300, height: 150 };

const SVG_UNITS_PX: Record<string, number> = {
  px: 1,
  pt: 96 / 72,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 25.4 / 4,
  em: 16,
  rem: 16,
  ex: 8
};

function svgLength(raw: string | null): number | null {
  if (!raw) return null;
  const text = raw.trim().toLowerCase();
  const value = Number.parseFloat(text);
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = text.slice(String(value).length).trim() || "px";
  const perPx = SVG_UNITS_PX[unit];
  return perPx ? value * perPx : null;
}

function svgIntrinsicSize(svg: SVGElement): { width: number; height: number } {
  const box = (svg.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const vbWidth = box.length === 4 && box[2] > 0 ? box[2] : null;
  const vbHeight = box.length === 4 && box[3] > 0 ? box[3] : null;
  return {
    width: Math.round(svgLength(svg.getAttribute("width")) ?? vbWidth ?? DEFAULT_SVG_SIZE.width),
    height: Math.round(svgLength(svg.getAttribute("height")) ?? vbHeight ?? DEFAULT_SVG_SIZE.height)
  };
}

export async function mountHtmlDocument(
  html: string,
  viewportWidth: number,
  viewportHeight: number,
  signal?: AbortSignal
): Promise<MountedHtml> {
  if (signal?.aborted) throw new DOMException("Import aborted", "AbortError");
  const parsed = new DOMParser().parseFromString(html, "text/html");
  stripActiveContent(parsed);
  rewriteRootSelectors(parsed);

  const host = document.createElement("div");
  host.setAttribute("data-fish-import-host", "");
  host.style.cssText = [
    "display: block",
    "position: absolute",
    `left: ${HOST_OFFSET}px`,
    "top: 0",
    `width: ${Math.max(1, Math.round(viewportWidth))}px`,
    `height: ${Math.max(1, Math.round(viewportHeight))}px`,
    "pointer-events: none",
    "contain: layout style"
  ].join("; ");

  const documentElement = parsed.documentElement;
  const body = documentElement.querySelector("body") ?? documentElement;

  const bodyChildren = Array.from(body.children);
  if (bodyChildren.length > 0 && bodyChildren.every((c) => c.tagName.toLowerCase() === "svg")) {
    for (const child of bodyChildren) {
      const svg = child as SVGElement;
      const box = svgIntrinsicSize(svg);
      svg.style.display = "block";
      svg.style.width = `${box.width}px`;
      svg.style.height = `${box.height}px`;
    }
    body.style.width = "fit-content";
  }

  const shadow = host.attachShadow({ mode: "open" });
  const reset = document.createElement("style");
  reset.textContent = ":host { all: initial; }";
  shadow.appendChild(reset);
  shadow.appendChild(documentElement);
  suppressPseudos(shadow);

  document.body.appendChild(host);

  try {
    if (signal?.aborted) throw new DOMException("Import aborted", "AbortError");
    await waitForReady(documentElement, signal);
    if (signal?.aborted) throw new DOMException("Import aborted", "AbortError");
    const pseudos = materializePseudoElements(documentElement);
    const assets = await collectAssets(documentElement, signal);
    if (signal?.aborted) throw new DOMException("Import aborted", "AbortError");
    const hostRect = host.getBoundingClientRect();
    return {
      documentElement,
      body,
      origin: { x: hostRect.left, y: hostRect.top },
      pseudos,
      assets,
      measureNormalLineHeight: (font) => probeLineHeight(shadow, font),
      authored: (el, property) => authoredDeclaration(shadow, el, property),
      customProperties: () => customPropertiesOf(shadow),
      dispose: () => host.remove()
    };
  } catch (err) {
    host.remove();
    throw err;
  }
}

function rewriteRootSelectors(doc: Document): void {
  for (const style of Array.from(doc.querySelectorAll("style"))) {
    const css = style.textContent ?? "";
    if (!css.includes(":root")) continue;
    style.textContent = css.replace(/:root\b/g, ":host");
  }
}

function authoredDeclaration(shadow: ShadowRoot, el: Element, property: string): string | undefined {
  const authoredAttr = authoredFromAttribute(el, property);
  if (authoredAttr !== undefined) return authoredAttr;

  const inline = (el as HTMLElement).style?.getPropertyValue(property);
  if (inline) return inline;

  let best: { weight: number; order: number; value: string } | undefined;
  let order = 0;
  const visit = (rules: CSSRuleList): void => {
    for (const rule of Array.from(rules)) {
      order += 1;
      const style = rule as CSSStyleRule;
      if (typeof style.selectorText === "string") {
        const value = style.style.getPropertyValue(property);
        if (!value) continue;
        let hit = false;
        try {
          hit = el.matches(style.selectorText);
        } catch {
          hit = false;
        }
        if (!hit) continue;
        const weight = specificity(style.selectorText);
        if (!best || weight > best.weight || (weight === best.weight && order > best.order)) {
          best = { weight, order, value };
        }
        continue;
      }
      const nested = (rule as CSSGroupingRule).cssRules;
      if (!nested || typeof nested.length !== "number") continue;
      const condition = (rule as CSSConditionRule).conditionText;
      if (typeof condition === "string" && !ruleMatches(rule, condition)) continue;
      visit(nested);
    }
  };

  for (const sheet of Array.from(shadow.styleSheets)) {
    try {
      visit(sheet.cssRules);
    } catch {
    }
  }
  return best?.value;
}

const RULE_MEDIA = 4;
const RULE_SUPPORTS = 12;

export const ruleMatches = (rule: CSSRule, condition: string): boolean => {
  try {
    if (rule.type === RULE_MEDIA) return window.matchMedia(condition).matches;
    if (rule.type === RULE_SUPPORTS) return CSS.supports(condition);
    return true;
  } catch {
    return false;
  }
};

function specificity(selector: string): number {
  const plain = selector.replace(/:where\([^()]*\)/g, "");
  const ids = (plain.match(/#[\w-]+/g) ?? []).length;
  const classes = (plain.match(/\.[\w-]+|\[[^\]]+\]|(?<!:)::?[\w-]+(?!\()/g) ?? []).length;
  const types = (plain.match(/(?:^|[\s>+~,])[a-zA-Z][\w-]*/g) ?? []).length;
  return ids * 10000 + classes * 100 + types;
}

function probeLineHeight(shadow: ShadowRoot, font: NormalLineHeightQuery): number | undefined {
  const probe = document.createElement("div");
  probe.style.cssText = [
    "all: initial",
    "display: block",
    "position: absolute",
    "left: -10000px",
    "top: 0",
    "white-space: pre",
    "margin: 0",
    "padding: 0",
    "border: 0",
    "line-height: normal",
    `font-family: ${font.fontFamily}`,
    `font-size: ${font.fontSize}`,
    `font-weight: ${font.fontWeight}`,
    `font-style: ${font.fontStyle}`,
    `font-variant-numeric: ${font.fontVariantNumeric || "normal"}`
  ].join("; ");
  probe.textContent = "Mg";
  shadow.appendChild(probe);
  try {
    const height = probe.getBoundingClientRect().height;
    return height > 0 ? Math.round(height * 100) / 100 : undefined;
  } finally {
    probe.remove();
  }
}

function stripActiveContent(doc: Document): void {
  for (const node of Array.from(doc.querySelectorAll("script"))) node.remove();
  for (const el of Array.from(doc.querySelectorAll("*"))) {
    for (const attr of Array.from(el.attributes)) {
      if (/^on/i.test(attr.name)) {
        el.removeAttribute(attr.name);
        continue;
      }
      const isUrl =
        attr.name === "href" || attr.name === "src" || attr.name === "xlink:href" || attr.name === "action";
      if (isUrl && /^\s*(javascript|vbscript|data:text\/html)/i.test(attr.value)) {
        el.removeAttribute(attr.name);
      }
    }
  }
}

async function waitForReady(root: HTMLElement, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
  const settleFonts = async () => {
    const ready = (document as Document & { fonts?: FontFaceSet }).fonts?.ready;
    if (ready) await ready;
  };
  root.offsetHeight;
  await settleFonts();
  if (signal?.aborted) return;
  root.offsetHeight;
  await settleFonts();
  if (signal?.aborted) return;

  const images = Array.from(root.querySelectorAll("img"));
  await Promise.all(
    images.map((img) => {
      if (signal?.aborted || typeof img.decode !== "function") return Promise.resolve();
      return img.decode().catch(() => undefined);
    })
  );
  for (const img of images) {
    if (img.naturalWidth !== 0) continue;
    img.alt = "";
    if (getComputedStyle(img).display === "inline") img.style.display = "inline-block";
  }
  root.offsetHeight;
}
