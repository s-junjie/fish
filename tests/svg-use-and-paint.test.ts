import { describe, it, expect } from "vitest";
import { resolveSvgPaint } from "../src/plugins/_shared/html-import/svg-paint";
import { ancestorSvgGroup, findSvgClipPath, resolveSvgFilter, svgClipPathRef, svgMaskMode, svgMaskRef } from "../src/plugins/_shared/html-import/svg-effects";
import { withExpandedSvgUses } from "../src/plugins/_shared/html-import/svg-use";

interface AttrMap {
  [key: string]: string;
}

class MiniNode {
  parentNode: MiniElement | null = null;
  childNodes: MiniNode[] = [];
  get parentElement(): MiniElement | null {
    return this.parentNode;
  }
  appendChild<T extends MiniNode>(child: T): T {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this as unknown as MiniElement;
    this.childNodes.push(child);
    return child;
  }
  removeChild<T extends MiniNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
  replaceChild<T extends MiniNode>(next: T, prev: MiniNode): MiniNode {
    const idx = this.childNodes.indexOf(prev);
    if (idx < 0) return prev;
    if (next.parentNode) next.parentNode.removeChild(next);
    next.parentNode = this as unknown as MiniElement;
    prev.parentNode = null;
    this.childNodes[idx] = next;
    return prev;
  }
  get children(): MiniElement[] {
    return this.childNodes.filter((n): n is MiniElement => n instanceof MiniElement);
  }
}

class MiniElement extends MiniNode {
  tagName: string;
  attributesList: Array<{ name: string; value: string }> = [];
  ownerDocument: MiniDoc;
  constructor(tagName: string, ownerDocument: MiniDoc, attrs: AttrMap = {}) {
    super();
    this.tagName = tagName;
    this.ownerDocument = ownerDocument;
    for (const [k, v] of Object.entries(attrs)) this.setAttribute(k, v);
  }
  get attributes() {
    return this.attributesList;
  }
  getAttribute(name: string): string | null {
    const hit = this.attributesList.find((a) => a.name === name);
    return hit ? hit.value : null;
  }
  hasAttribute(name: string): boolean {
    return this.attributesList.some((a) => a.name === name);
  }
  setAttribute(name: string, value: string): void {
    const hit = this.attributesList.find((a) => a.name === name);
    if (hit) hit.value = value;
    else this.attributesList.push({ name, value });
  }
  removeAttribute(name: string): void {
    this.attributesList = this.attributesList.filter((a) => a.name !== name);
  }
  cloneNode(deep = false): MiniElement {
    const attrs: AttrMap = {};
    for (const a of this.attributesList) attrs[a.name] = a.value;
    const copy = new MiniElement(this.tagName, this.ownerDocument, attrs);
    if (deep) {
      for (const child of this.children) copy.appendChild(child.cloneNode(true));
    }
    return copy;
  }
  querySelector(selector: string): MiniElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  querySelectorAll(selector: string): MiniElement[] {
    const out: MiniElement[] = [];
    const wantId = selector === "[id]";
    const tags = wantId
      ? null
      : new Set(selector.split(",").map((s) => s.trim().toLowerCase()));
    const walk = (node: MiniElement) => {
      for (const child of node.children) {
        if (wantId ? child.hasAttribute("id") : tags!.has(child.tagName.toLowerCase())) {
          out.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return out;
  }
}

class MiniDoc {
  root: MiniElement | null = null;
  createElementNS(_ns: string, tag: string): MiniElement {
    return new MiniElement(tag, this);
  }
  getElementById(id: string): MiniElement | null {
    if (!this.root) return null;
    return this.root.querySelectorAll("[id]").find((el) => el.getAttribute("id") === id) ?? null;
  }
  querySelectorAll(selector: string): MiniElement[] {
    return this.root ? this.root.querySelectorAll(selector) : [];
  }
}

function makeEl(doc: MiniDoc, tag: string, attrs: AttrMap = {}, children: MiniElement[] = []): MiniElement {
  const el = new MiniElement(tag, doc, attrs);
  for (const c of children) el.appendChild(c);
  return el;
}

describe("resolveSvgPaint", () => {
  it("resolves linearGradient with stops, offsets, and stop-opacity", () => {
    const doc = new MiniDoc();
    const svg = makeEl(doc, "svg", { width: "100", height: "100" }, [
      makeEl(doc, "defs", {}, [
        makeEl(doc, "linearGradient", { id: "g1", x1: "0.15", y1: "0", x2: "0.7", y2: "1" }, [
          makeEl(doc, "stop", { offset: "0", "stop-color": "#b8bdc5" }),
          makeEl(doc, "stop", { offset: "0.5", "stop-color": "#626b7b", "stop-opacity": "0.5" }),
          makeEl(doc, "stop", { offset: "1", "stop-color": "#8a8b8e", "stop-opacity": "0" })
        ])
      ])
    ]);
    doc.root = svg;

    const paint = resolveSvgPaint(svg as unknown as Element, 'url("about:blank#g1")');
    expect(paint).toEqual({
      type: "linear-gradient",
      from: "#b8bdc5",
      to: "#8a8b8e00",
      angle: 151,
      start: { x: 0.15, y: 0 },
      end: { x: 0.7, y: 1 },
      stops: [
        { color: "#b8bdc5", offset: 0 },
        { color: "#626b7b80", offset: 0.5 },
        { color: "#8a8b8e00", offset: 1 }
      ]
    });
  });

  it("resolves radialGradient with center, radius, and href inheritance", () => {
    const doc = new MiniDoc();
    const svg = makeEl(doc, "svg", { width: "100", height: "100" }, [
      makeEl(doc, "defs", {}, [
        makeEl(doc, "linearGradient", { id: "base" }, [
          makeEl(doc, "stop", { offset: "0%", "stop-color": "#1c3b6b" }),
          makeEl(doc, "stop", { offset: "100%", "stop-color": "#0d131b" })
        ]),
        makeEl(doc, "radialGradient", { id: "rg", href: "#base", cx: "0.5", cy: "0.24", r: "0.72" })
      ])
    ]);
    doc.root = svg;

    const paint = resolveSvgPaint(svg as unknown as Element, "url(#rg)");
    expect(paint).toEqual({
      type: "radial-gradient",
      from: "#1c3b6b",
      to: "#0d131b",
      center: { x: 0.5, y: 0.24 },
      radius: 0.72,
      rx: 0.72,
      ry: 0.72,
      stops: [
        { color: "#1c3b6b", offset: 0 },
        { color: "#0d131b", offset: 1 }
      ]
    });
  });

  it("maps userSpaceOnUse gradients into the shape's local bounding box", () => {
    const doc = new MiniDoc();
    const svg = makeEl(doc, "svg", { viewBox: "0 0 200 200" }, [
      makeEl(doc, "defs", {}, [
        makeEl(
          doc,
          "linearGradient",
          { id: "us", gradientUnits: "userSpaceOnUse", x1: "50", y1: "50", x2: "150", y2: "50" },
          [
            makeEl(doc, "stop", { offset: "0", "stop-color": "#ff0000" }),
            makeEl(doc, "stop", { offset: "1", "stop-color": "#0000ff" })
          ]
        )
      ])
    ]);
    doc.root = svg;

    const paint = resolveSvgPaint(svg as unknown as Element, "url(#us)", {
      matrix: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
      postBox: { x: 50, y: 25, width: 100, height: 50 }
    });
    expect(paint).toMatchObject({
      type: "linear-gradient",
      start: { x: 0, y: 0.5 },
      end: { x: 1, y: 0.5 },
      angle: 90
    });
  });

  it("collapses flat gradients to solid and returns null for pattern", () => {
    const doc = new MiniDoc();
    const svg = makeEl(doc, "svg", {}, [
      makeEl(doc, "defs", {}, [
        makeEl(doc, "linearGradient", { id: "flat" }, [
          makeEl(doc, "stop", { offset: "0", "stop-color": "#abcdef" }),
          makeEl(doc, "stop", { offset: "1", "stop-color": "#abcdef" })
        ]),
        makeEl(doc, "pattern", { id: "pat" })
      ])
    ]);
    doc.root = svg;

    expect(resolveSvgPaint(svg as unknown as Element, "url(#flat)")).toEqual({
      type: "solid",
      color: "#abcdef"
    });
    expect(resolveSvgPaint(svg as unknown as Element, "url(#pat)")).toBeNull();
  });

  it("collapses an off-box userSpaceOnUse radialGradient with pad spread to its outer stop", () => {
    const doc = new MiniDoc();
    const svg = makeEl(doc, "svg", { viewBox: "0 0 1200 893" }, [
      makeEl(doc, "defs", {}, [
        makeEl(
          doc,
          "radialGradient",
          {
            id: "offbox",
            cx: "640",
            cy: "858",
            r: "165",
            gradientUnits: "userSpaceOnUse",
            gradientTransform: "translate(0 42) scale(1 0.56)"
          },
          [
            makeEl(doc, "stop", { offset: "0", "stop-color": "#3e7e88", "stop-opacity": "0.68" }),
            makeEl(doc, "stop", { offset: "1", "stop-color": "#091419", "stop-opacity": "0" })
          ]
        )
      ])
    ]);
    doc.root = svg;

    const paint = resolveSvgPaint(svg as unknown as Element, "url(#offbox)", {
      matrix: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
      postBox: { x: 474, y: 790, width: 336, height: 128 }
    });
    expect(paint).toEqual({ type: "solid", color: "#09141900" });
  });
});

describe("svg-effects", () => {
  it("resolves feGaussianBlur and feMerge SourceGraphic glow filters", () => {
    const doc = new MiniDoc();
    const blurTarget = makeEl(doc, "ellipse", { filter: "url(#b16)" });
    const glowTarget = makeEl(doc, "path", { filter: "url(#glow)" });
    const svg = makeEl(doc, "svg", {}, [
      makeEl(doc, "defs", {}, [
        makeEl(doc, "filter", { id: "b16" }, [makeEl(doc, "feGaussianBlur", { stdDeviation: "16" })]),
        makeEl(doc, "filter", { id: "glow" }, [
          makeEl(doc, "feGaussianBlur", { stdDeviation: "1.9", result: "b" }),
          makeEl(doc, "feMerge", {}, [
            makeEl(doc, "feMergeNode", { in: "b" }),
            makeEl(doc, "feMergeNode", { in: "SourceGraphic" })
          ])
        ])
      ]),
      blurTarget,
      glowTarget
    ]);
    doc.root = svg;

    expect(resolveSvgFilter(svg as unknown as Element, blurTarget as unknown as Element, 1)).toEqual({
      blur: 32,
      glow: false
    });
    expect(resolveSvgFilter(svg as unknown as Element, glowTarget as unknown as Element, 1)).toEqual({
      blur: 3.8,
      glow: true
    });
  });

  it("extracts mask references and resolves luminance vs alpha mask-type", () => {
    const doc = new MiniDoc();
    const g = makeEl(doc, "g", { mask: "url(#maskRailL)" });
    const defaultMask = makeEl(doc, "mask", { id: "maskRailL" });
    const alphaMask = makeEl(doc, "mask", { id: "alphaMask", "mask-type": "alpha" });
    expect(svgMaskRef(g as unknown as Element)).toBe("maskRailL");
    expect(svgMaskMode(defaultMask as unknown as Element)).toBe("luminance");
    expect(svgMaskMode(alphaMask as unknown as Element)).toBe("alpha");
  });

  it("extracts clip-path references, finds clipPath defs, and detects clip-path ancestor groups", () => {
    const doc = new MiniDoc();
    const clipPath = makeEl(doc, "clipPath", { id: "lensL" }, [
      makeEl(doc, "path", { d: "M0 0H10V10Z" })
    ]);
    const inner = makeEl(doc, "path", { d: "M0 0H20V20Z" });
    const g = makeEl(doc, "g", { "clip-path": "url(#lensL)" }, [inner]);
    const svg = makeEl(doc, "svg", {}, [makeEl(doc, "defs", {}, [clipPath]), g]);
    doc.root = svg;

    expect(svgClipPathRef(g as unknown as Element)).toBe("lensL");
    expect(findSvgClipPath(svg as unknown as Element, "lensL")).toBe(clipPath);
    expect(ancestorSvgGroup(inner as unknown as Element, svg as unknown as Element)).toBe(g);
  });
});

describe("withExpandedSvgUses", () => {
  it("expands <use> references with inherited styles and offsets, then restores DOM", () => {
    const doc = new MiniDoc();
    const useNode = makeEl(doc, "use", {
      href: "#emblem",
      fill: "url(#g)",
      stroke: "#111b2a",
      x: "12",
      y: "24"
    });
    const hostGroup = makeEl(doc, "g", { id: "layer" }, [useNode]);
    const svg = makeEl(doc, "svg", {}, [
      makeEl(doc, "defs", {}, [makeEl(doc, "path", { id: "emblem", d: "M0 0H10V10Z" })]),
      hostGroup
    ]);
    doc.root = svg;

    let seenDuring: { wrapperTag: string; fill: string | null; offsetTransform: string | null; pathD: string | null } | null = null;
    withExpandedSvgUses(svg as unknown as SVGSVGElement, () => {
      const wrapper = hostGroup.children[0];
      const offsetGroup = wrapper.children[0];
      const clonedPath = offsetGroup.children[0];
      seenDuring = {
        wrapperTag: wrapper.tagName,
        fill: wrapper.getAttribute("fill"),
        offsetTransform: offsetGroup.getAttribute("transform"),
        pathD: clonedPath.getAttribute("d")
      };
      expect(clonedPath.hasAttribute("id")).toBe(false);
    });

    expect(seenDuring).toEqual({
      wrapperTag: "g",
      fill: "url(#g)",
      offsetTransform: "translate(12 24)",
      pathD: "M0 0H10V10Z"
    });
    expect(hostGroup.children[0]).toBe(useNode);
  });

  it("guards against circular <use> references", () => {
    const doc = new MiniDoc();
    const cycleUse = makeEl(doc, "use", { href: "#a" });
    const svg = makeEl(doc, "svg", {}, [
      makeEl(doc, "defs", {}, [
        makeEl(doc, "g", { id: "a" }, [makeEl(doc, "use", { href: "#b" })]),
        makeEl(doc, "g", { id: "b" }, [makeEl(doc, "use", { href: "#a" }), makeEl(doc, "path", { d: "M0 0H5" })])
      ]),
      cycleUse
    ]);
    doc.root = svg;

    withExpandedSvgUses(svg as unknown as SVGSVGElement, () => {
      expect(svg.querySelectorAll("path").length).toBe(2);
    });
    expect(svg.children[1]).toBe(cycleUse);
  });
});
