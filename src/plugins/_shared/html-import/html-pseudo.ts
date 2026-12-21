
export const PSEUDO_ATTRIBUTE = "data-fish-pseudo";

export const PSEUDO_HOST_ATTRIBUTE = "data-fish-pseudo-host";

export interface PseudoDecoration {
  element: Element;
  pseudo: string;
  properties: string[];
}

export interface Materialized {
  count: number;
  unreproducible: Array<{ element: Element; pseudo: string; content: string }>;
  decorations: PseudoDecoration[];
}

const DECORATIVE_PSEUDOS = ["first-line", "first-letter", "placeholder"] as const;

const DECORATIVE_PROPERTIES = [
  "color",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "letter-spacing",
  "text-transform",
  "opacity"
] as const;

const XHTML = "http://www.w3.org/1999/xhtml";

function decorationsOf(el: Element): PseudoDecoration[] {
  const own = getComputedStyle(el);
  const tag = el.tagName.toLowerCase();
  const out: PseudoDecoration[] = [];
  if (el.namespaceURI && el.namespaceURI !== XHTML) return out;
  for (const pseudo of DECORATIVE_PSEUDOS) {
    if (pseudo === "placeholder" && tag !== "input" && tag !== "textarea") continue;
    const computed = getComputedStyle(el, `::${pseudo}`);
    const properties = DECORATIVE_PROPERTIES.filter((property) => {
      const value = computed.getPropertyValue(property);
      return value !== "" && value !== own.getPropertyValue(property);
    });
    if (properties.length > 0) out.push({ element: el, pseudo, properties: [...properties] });
  }
  return out;
}

const REPLACED = new Set([
  "img",
  "input",
  "textarea",
  "select",
  "br",
  "hr",
  "video",
  "audio",
  "canvas",
  "iframe",
  "object",
  "embed"
]);

const CONTENT = "content";

const isAnimated = (property: string): boolean =>
  property.startsWith("animation") || property.startsWith("transition") || property === "will-change";

export function suppressPseudos(shadow: ShadowRoot): void {
  const style = document.createElement("style");
  style.textContent = `[${PSEUDO_HOST_ATTRIBUTE}~="before"][${PSEUDO_HOST_ATTRIBUTE}~="before"]::before, [${PSEUDO_HOST_ATTRIBUTE}~="after"][${PSEUDO_HOST_ATTRIBUTE}~="after"]::after { content: none !important; }`;
  shadow.appendChild(style);
}

export function pseudoOf(el: Element): string | null {
  const value = el.getAttribute(PSEUDO_ATTRIBUTE);
  return value === "before" || value === "after" ? value : null;
}

export function isPseudoClone(el: Element): boolean {
  return pseudoOf(el) !== null;
}

export function materializePseudoElements(root: Element): Materialized {
  const hosts = Array.from(root.querySelectorAll("*")).filter((el) => !REPLACED.has(el.tagName.toLowerCase()));
  const unreproducible: Materialized["unreproducible"] = [];
  const decorations: PseudoDecoration[] = [];
  let count = 0;

  for (const host of hosts) {
    decorations.push(...decorationsOf(host));
    const suppressed: string[] = [];
    for (const pseudo of ["before", "after"] as const) {
      const computed = getComputedStyle(host, `::${pseudo}`);
      const content = computed.content;
      if (!content || content === "none" || content === "normal") continue;
      if (computed.display === "none") continue;

      const clone = cloneFrom(computed, content, pseudo);
      host.setAttribute(PSEUDO_HOST_ATTRIBUTE, [...suppressed, pseudo].join(" "));
      if (pseudo === "before") host.insertBefore(clone, host.firstChild);
      else host.appendChild(clone);

      if (getComputedStyle(host, `::${pseudo}`).content !== "none") {
        clone.remove();
        if (suppressed.length > 0) host.setAttribute(PSEUDO_HOST_ATTRIBUTE, suppressed.join(" "));
        else host.removeAttribute(PSEUDO_HOST_ATTRIBUTE);
        continue;
      }

      suppressed.push(pseudo);
      count++;
      if (textOf(content) === null) unreproducible.push({ element: host, pseudo, content });
    }
  }

  return { count, unreproducible, decorations };
}

function cloneFrom(computed: CSSStyleDeclaration, content: string, pseudo: string): HTMLElement {
  const clone = document.createElement("div");
  clone.setAttribute(PSEUDO_ATTRIBUTE, pseudo);
  for (let i = 0; i < computed.length; i++) {
    const property = computed[i];
    if (property === CONTENT || property.startsWith("--") || isAnimated(property)) continue;
    const value = computed.getPropertyValue(property);
    if (!value) continue;
    clone.style.setProperty(property, value, computed.getPropertyPriority(property));
  }
  const text = textOf(content);
  if (text) clone.textContent = text;
  return clone;
}

function textOf(content: string): string | null {
  const value = content.trim();
  const quote = value[0];
  if ((quote !== '"' && quote !== "'") || value[value.length - 1] !== quote) return null;
  return value.slice(1, -1).replace(/\\(["'\\])/g, "$1");
}
