const SVG_NS = "http://www.w3.org/2000/svg";
const MAX_USE_DEPTH = 16;

const DEFINITION_HOSTS = new Set([
  "defs",
  "clippath",
  "mask",
  "symbol",
  "marker",
  "pattern",
  "lineargradient",
  "radialgradient",
  "filter"
]);

const SKIPPED_USE_ATTRS = new Set(["href", "xlink:href", "x", "y", "width", "height", "id"]);

export function insideDefinitionHost(el: Element, svg: Element): boolean {
  let current = el.parentElement;
  while (current) {
    if (DEFINITION_HOSTS.has(current.tagName.toLowerCase())) return true;
    if (current === svg) return false;
    current = current.parentElement;
  }
  return false;
}

function elementById(svg: Element, id: string): Element | null {
  for (const el of Array.from(svg.querySelectorAll("[id]"))) {
    if (el.getAttribute("id") === id) return el;
  }
  return svg.ownerDocument?.getElementById(id) ?? null;
}

function stripIds(root: Element): void {
  root.removeAttribute("id");
  for (const child of Array.from(root.querySelectorAll("[id]"))) {
    child.removeAttribute("id");
  }
}

function copyAttributes(from: Element, to: Element, skip: ReadonlySet<string>): void {
  for (const attr of Array.from(from.attributes)) {
    if (skip.has(attr.name.toLowerCase())) continue;
    to.setAttribute(attr.name, attr.value);
  }
}

function numAttr(el: Element, name: string): number {
  const raw = el.getAttribute(name);
  const parsed = raw === null ? NaN : Number.parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

function buildUseReplacement(
  useEl: Element,
  svg: SVGSVGElement,
  visited: Set<string>,
  depth: number
): Element | null {
  if (depth >= MAX_USE_DEPTH) return null;
  if (typeof getComputedStyle === "function" && getComputedStyle(useEl).display === "none") return null;

  const rawHref = (useEl.getAttribute("href") ?? useEl.getAttribute("xlink:href") ?? "").trim();
  if (!rawHref.startsWith("#")) return null;
  const targetId = rawHref.slice(1);
  if (!targetId || visited.has(targetId)) return null;

  const target = elementById(svg, targetId);
  if (!target) return null;

  const doc = useEl.ownerDocument;
  const outer = doc.createElementNS(SVG_NS, "g");
  copyAttributes(useEl, outer, SKIPPED_USE_ATTRS);

  const nextVisited = new Set(visited);
  nextVisited.add(targetId);

  const tag = target.tagName.toLowerCase();
  const x = numAttr(useEl, "x");
  const y = numAttr(useEl, "y");

  if (tag === "symbol" || tag === "svg") {
    const inner = doc.createElementNS(SVG_NS, "svg");
    copyAttributes(target, inner, new Set(["id"]));
    if (x !== 0) inner.setAttribute("x", String(x));
    if (y !== 0) inner.setAttribute("y", String(y));
    for (const attrName of ["width", "height"] as const) {
      const val = useEl.getAttribute(attrName) ?? target.getAttribute(attrName);
      if (val !== null) inner.setAttribute(attrName, val);
    }
    for (const child of Array.from(target.childNodes)) {
      const clone = child.cloneNode(true);
      if (clone instanceof Element) stripIds(clone);
      inner.appendChild(clone);
    }
    outer.appendChild(inner);
  } else {
    const clone = target.cloneNode(true) as Element;
    stripIds(clone);
    if (x !== 0 || y !== 0) {
      const offsetGroup = doc.createElementNS(SVG_NS, "g");
      offsetGroup.setAttribute("transform", `translate(${x} ${y})`);
      offsetGroup.appendChild(clone);
      outer.appendChild(offsetGroup);
    } else {
      outer.appendChild(clone);
    }
  }

  expandNestedUses(outer, svg, nextVisited, depth + 1);
  return outer;
}

function expandNestedUses(root: Element, svg: SVGSVGElement, visited: Set<string>, depth: number): void {
  for (const nested of Array.from(root.querySelectorAll("use"))) {
    if (insideDefinitionHost(nested, root)) continue;
    const replacement = buildUseReplacement(nested, svg, visited, depth);
    if (replacement && nested.parentNode) {
      nested.parentNode.replaceChild(replacement, nested);
    }
  }
}

export function withExpandedSvgUses<T>(svg: SVGSVGElement, fn: () => T): T {
  const swaps: Array<{ parent: Node; original: Element; replacement: Element }> = [];

  for (const useEl of Array.from(svg.querySelectorAll("use"))) {
    if (insideDefinitionHost(useEl, svg)) continue;
    const replacement = buildUseReplacement(useEl, svg, new Set(), 0);
    const parent = useEl.parentNode;
    if (replacement && parent) {
      parent.replaceChild(replacement, useEl);
      swaps.push({ parent, original: useEl, replacement });
    }
  }

  try {
    return fn();
  } finally {
    for (let i = swaps.length - 1; i >= 0; i--) {
      const { parent, original, replacement } = swaps[i];
      if (replacement.parentNode === parent) {
        parent.replaceChild(original, replacement);
      }
    }
  }
}
