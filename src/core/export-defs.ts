
import { DesignDocument, DesignElement, FontSpec, TextElement, TextStyleDefinition } from "./dsl/types";
import { getActivePage } from "./dsl/document-ops";
import { flattenElements } from "./geometry/tree-ops";
import { firstNamedFamily } from "./font-stack";
import { canonicalWebFamily } from "./fonts/google-catalog";
import { webFontCssUrl } from "./fonts/google-css";

const SVG_NS = "http://www.w3.org/2000/svg";

const URL_REF = /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/g;
const HASH_HREF = /^\s*#([^'"\s]+)\s*$/;

const DEF_TAGS = new Set([
  "clipPath",
  "filter",
  "linearGradient",
  "marker",
  "mask",
  "pattern",
  "radialGradient"
]);

export function pruneUnusedDefs(clone: SVGSVGElement): void {
  const defs = clone.querySelector("defs");
  if (!defs) return;

  for (let round = 0; round < 10; round++) {
    const live = collectReferencedIds(clone);
    const doomed = Array.from(defs.querySelectorAll("*")).filter((el) => {
      if (!DEF_TAGS.has(el.tagName)) return false;
      const id = el.getAttribute("id");
      return !id || !live.has(id);
    });
    if (doomed.length === 0) break;
    doomed.forEach((el) => el.remove());
  }

  for (let round = 0; round < 10; round++) {
    const empties = Array.from(defs.querySelectorAll("g")).filter(
      (g) => !g.firstElementChild && !g.textContent
    );
    if (empties.length === 0) return;
    empties.forEach((g) => g.remove());
  }
}

function collectReferencedIds(clone: SVGSVGElement): Set<string> {
  const ids = new Set<string>();
  for (const el of Array.from(clone.querySelectorAll("*"))) {
    for (const attr of Array.from(el.attributes)) {
      URL_REF.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = URL_REF.exec(attr.value)) !== null) ids.add(m[1]);
      const href = HASH_HREF.exec(attr.value);
      if (href && (attr.name === "href" || attr.name.endsWith(":href"))) ids.add(href[1]);
    }
  }
  return ids;
}

interface WebUse {
  family: string;
  weights: number[];
}

function webFamiliesUsed(doc: DesignDocument): WebUse[] {
  const found = new Map<string, WebUse>();

  const note = (stack: string | undefined, weight: number | "normal" | "bold" | undefined) => {
    const named = firstNamedFamily(stack);
    if (!named || !canonicalWebFamily(named)) return;
    const key = named.toLowerCase();
    const entry = found.get(key) ?? { family: named, weights: [] };
    const numeric = typeof weight === "number" ? weight : weight === "bold" ? 700 : 400;
    if (!entry.weights.includes(numeric)) entry.weights.push(numeric);
    found.set(key, entry);
  };

  const roots: DesignElement[] = doc.pages?.length
    ? doc.pages.flatMap((page) => page.children ?? [])
    : getActivePage(doc).children ?? [];

  for (const el of flattenElements(roots)) {
    if (el.type !== "text") continue;
    const text = el as TextElement;
    note(text.style?.fontFamily, text.style?.fontWeight);
    for (const span of text.spans ?? []) note(span.style?.fontFamily, span.style?.fontWeight);
  }
  for (const style of doc.styles ?? []) {
    if (style.styleType !== "text") continue;
    const textStyle = style as TextStyleDefinition;
    note(textStyle.style?.fontFamily, textStyle.style?.fontWeight);
  }
  return [...found.values()];
}

export function webFontImports(doc: DesignDocument): string[] {
  const declared = new Set(
    (doc.fonts ?? [])
      .filter((font) => font && font.src && font.family)
      .map((font) => firstNamedFamily(font.family).toLowerCase())
  );
  return webFamiliesUsed(doc)
    .filter((entry) => !declared.has(entry.family.toLowerCase()))
    .map((entry) => `@import url("${webFontCssUrl(entry.family, entry.weights)}");`);
}

export function injectFontFaces(clone: SVGSVGElement, doc: DesignDocument): void {
  const fonts = (doc.fonts ?? []).filter((f) => f && f.src && f.family);
  const imports = webFontImports(doc);
  if (fonts.length === 0 && imports.length === 0) return;
  if (clone.querySelector("style[data-export-fonts]")) return;

  const style = clone.ownerDocument.createElementNS(SVG_NS, "style");
  style.setAttribute("data-export-fonts", "true");
  style.setAttribute("type", "text/css");
  style.textContent = [...imports, ...fonts.map(fontFaceRule)].join("\n");

  const defs = clone.querySelector("defs");
  if (defs) defs.appendChild(style);
  else clone.insertBefore(style, clone.firstChild);
}

function fontFaceRule(font: FontSpec): string {
  const parts = [
    `font-family: ${JSON.stringify(font.family)}`,
    `src: url(${JSON.stringify(font.src)})`
  ];
  if (font.weight !== undefined) parts.push(`font-weight: ${font.weight}`);
  if (font.style !== undefined) parts.push(`font-style: ${font.style}`);
  return `@font-face { ${parts.join("; ")}; }`;
}
