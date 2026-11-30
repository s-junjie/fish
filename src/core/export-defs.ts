
import { DesignDocument, FontSpec } from "./dsl/types";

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

export function injectFontFaces(clone: SVGSVGElement, doc: DesignDocument): void {
  const fonts = (doc.fonts ?? []).filter((f) => f && f.src && f.family);
  if (fonts.length === 0) return;
  if (clone.querySelector("style[data-export-fonts]")) return;

  const style = clone.ownerDocument.createElementNS(SVG_NS, "style");
  style.setAttribute("data-export-fonts", "true");
  style.setAttribute("type", "text/css");
  style.textContent = fonts.map(fontFaceRule).join("\n");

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
