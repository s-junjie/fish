import { afterEach, describe, expect, it, vi } from "vitest";
import {
  blendModeIsLive,
  deviceMatrix,
  extractBackdropTargets,
  hasLiveBlendInTree,
  insertBakedBackdropForTarget,
  insertBakedBackdrops,
  parseTransform,
  scaledCanvasFilter,
  type BackdropPlan,
  type BackdropTarget
} from "../src/core/export-backdrop";
import { convertForeignObjectsToSvg } from "../src/core/export-text";

describe("backdrop export", () => {
  // The chain the renderer writes resolves lengths in SVG user space; `ctx.filter`
  // resolves them in destination canvas pixels. Nothing in the canvas pipeline
  // scales, so the export scale is the entire difference — and getting it wrong
  // makes a 2x export carry a 1x blur, which reads as "the blur got weaker when
  // I asked for a sharper image".
  it("restates a filter chain's lengths in destination pixels", () => {
    expect(scaledCanvasFilter("blur(16px) saturate(1.8) brightness(1.08)", 1)).toBe(
      "blur(16px) saturate(1.8) brightness(1.08)"
    );
    expect(scaledCanvasFilter("blur(16px) saturate(1.8)", 3)).toBe(
      "blur(48px) saturate(1.8)"
    );
    expect(scaledCanvasFilter("blur(7.5px)", 2)).toBe("blur(15px)");
  });

  it("leaves the unitless arguments of a colour function alone", () => {
    // `saturate(1.8)` has no px to scale, and rewriting it would change the
    // saturation rather than the radius.
    expect(scaledCanvasFilter("blur(10px) saturate(1.8) brightness(1.08)", 2)).toBe(
      "blur(20px) saturate(1.8) brightness(1.08)"
    );
  });

  // The renderer writes `mix-blend-mode: normal` on every single element group, so
  // reading that as a live blend marks the whole tree as unsplittable. Every
  // frosted panel below the top level then loses its blur in the export while the
  // top-level ones keep working, which is why this is asserted directly rather
  // than left to a pixel check that only covers the top level.
  it("treats the default blend mode as no blend", () => {
    expect(blendModeIsLive("mix-blend-mode: normal;")).toBe(false);
    expect(blendModeIsLive("mix-blend-mode:normal")).toBe(false);
    expect(blendModeIsLive("mix-blend-mode:  NORMAL ;")).toBe(false);
    expect(blendModeIsLive("mix-blend-mode: inherit")).toBe(false);
    expect(blendModeIsLive("mix-blend-mode: unset; fill: red")).toBe(false);
    expect(blendModeIsLive(null)).toBe(false);
    expect(blendModeIsLive("pointer-events: none;")).toBe(false);
  });

  it("recognises a blend that actually composites against the canvas", () => {
    expect(blendModeIsLive("mix-blend-mode: multiply;")).toBe(true);
    expect(blendModeIsLive("mix-blend-mode: screen")).toBe(true);
    expect(blendModeIsLive("opacity: 1; mix-blend-mode: plus-lighter;")).toBe(true);
  });
});

// The renderer grows the backdrop div past the element box so the glass lens has
// backdrop to sample outside the panel, and re-anchors the div's clip-path to the
// margin box, which is the element's own box again. `extractBackdropTargets`
// replays the frost from what it reads off that div, so a clip it cannot parse
// silently degrades every frosted panel to a rectangle — visible only in the
// export, and only where the shape is not one. There is no DOM in this runner;
// the function asks an element for five things, which this stub answers.
function fakeFo(style: string, attrs: Record<string, string>, id: string) {
  const div = { getAttribute: (n: string) => (n === "style" ? style : null) };
  const group = { getAttribute: (n: string) => (n === "data-element-id" ? id : null) };
  return {
    firstElementChild: div,
    closest: (sel: string) => (sel.includes("data-element-id") ? group : null),
    getAttribute: (n: string) => attrs[n] ?? null,
    remove: () => {}
  };
}
const fakeClone = (fos: unknown[]) => ({ querySelectorAll: (sel: string) => (sel === "foreignObject" ? fos : []) });
const D = "M24,0 H276 A24,24 0 0 1 300,24 V196 A24,24 0 0 1 276,220 H24 A24,24 0 0 1 0,196 V24 A24,24 0 0 1 24,0 Z";

describe("the export reads a backdrop div's clip", () => {
  const read = (clipPath: string) => {
    const style = `backdrop-filter: blur(2px) url(#lg_refract_p1); clip-path: ${clipPath}; pointer-events: none`;
    const [target] = extractBackdropTargets(
      fakeClone([fakeFo(style, { x: "60", y: "60", width: "300", height: "220" }, "panel")]) as never
    );
    return target;
  };

  it("takes the shape path off the unadorned form", () => {
    expect(read(`path('${D}')`).clipPathD).toBe(D);
  });

  it("takes it off the margin-box form the grown div writes", () => {
    // The suffix is what re-anchors the path to the element's own box, so the
    // box recorded off the foreignObject below stays the right one.
    expect(read(`path('${D}') margin-box`).clipPathD).toBe(D);
  });

  it("refuses a geometry box that would move the path elsewhere", () => {
    // A grown div's BORDER box starts `pad` up-left of the shape; a path read as
    // relative to it lands off the panel. An unclipped frost is wrong, but a
    // shifted one is wrong in a way no test downstream can see.
    expect(read(`path('${D}') border-box`).clipPathD).toBeNull();
    expect(read(`path('${D}') view-box`).clipPathD).toBeNull();
  });

  it("leaves an unclipped div unclipped", () => {
    expect(read("none").clipPathD).toBeNull();
    expect(read("").clipPathD).toBeNull();
  });

  it("keeps the foreignObject's box and drops the lens from the chain", () => {
    const t = read(`path('${D}') margin-box`);
    expect([t.x, t.y, t.width, t.height]).toEqual([60, 60, 300, 220]);
    expect(t.filter).toBe("blur(2px)");
  });
});

class ShimDOMMatrix {
  a = 1;
  b = 0;
  c = 0;
  d = 1;
  e = 0;
  f = 0;
  constructor(init?: number[]) {
    if (init && init.length === 6) [this.a, this.b, this.c, this.d, this.e, this.f] = init;
  }
  get isInvertible(): boolean {
    return Math.abs(this.a * this.d - this.b * this.c) > 1e-12;
  }
  multiply(other: ShimDOMMatrix): ShimDOMMatrix {
    return new ShimDOMMatrix([
      this.a * other.a + this.c * other.b,
      this.b * other.a + this.d * other.b,
      this.a * other.c + this.c * other.d,
      this.b * other.c + this.d * other.d,
      this.a * other.e + this.c * other.f + this.e,
      this.b * other.e + this.d * other.f + this.f
    ]);
  }
  translate(tx = 0, ty = 0): ShimDOMMatrix {
    return this.multiply(new ShimDOMMatrix([1, 0, 0, 1, tx, ty]));
  }
  scale(sx = 1, sy = sx): ShimDOMMatrix {
    return this.multiply(new ShimDOMMatrix([sx, 0, 0, sy, 0, 0]));
  }
  rotate(deg = 0): ShimDOMMatrix {
    const rad = (deg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return this.multiply(new ShimDOMMatrix([cos, sin, -sin, cos, 0, 0]));
  }
  inverse(): ShimDOMMatrix {
    const det = this.a * this.d - this.b * this.c;
    return new ShimDOMMatrix([
      this.d / det,
      -this.b / det,
      -this.c / det,
      this.a / det,
      (this.c * this.f - this.d * this.e) / det,
      (this.b * this.e - this.a * this.f) / det
    ]);
  }
}

interface FakeSvgNode {
  tagName: string;
  attrs: Record<string, string>;
  children: FakeSvgNode[];
  parentElement: FakeSvgNode | null;
  readonly firstChild: FakeSvgNode | null;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  appendChild(child: FakeSvgNode): FakeSvgNode;
  insertBefore(child: FakeSvgNode, ref: FakeSvgNode | null): FakeSvgNode;
  querySelector(sel: string): FakeSvgNode | null;
}

function makeFakeSvgNode(tagName: string, attrs: Record<string, string> = {}): FakeSvgNode {
  const children: FakeSvgNode[] = [];
  const node: FakeSvgNode = {
    tagName,
    attrs: { ...attrs },
    children,
    parentElement: null,
    get firstChild() {
      return children[0] ?? null;
    },
    setAttribute(k: string, v: string) {
      this.attrs[k] = v;
    },
    getAttribute(k: string) {
      return this.attrs[k] ?? null;
    },
    appendChild(child: FakeSvgNode) {
      child.parentElement = node;
      children.push(child);
      return child;
    },
    insertBefore(child: FakeSvgNode, ref: FakeSvgNode | null) {
      child.parentElement = node;
      const idx = ref ? children.indexOf(ref) : -1;
      if (idx >= 0) children.splice(idx, 0, child);
      else children.push(child);
      return child;
    },
    querySelector(sel: string) {
      return children.find((c) => c.tagName === sel) ?? null;
    }
  };
  return node;
}

describe("backdrop export coordinate transforms and cleanup", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("scales relative to the export bounds origin in deviceMatrix", () => {
    if (typeof globalThis.DOMMatrix === "undefined") {
      vi.stubGlobal("DOMMatrix", ShimDOMMatrix);
    }
    const svg = makeFakeSvgNode("svg");
    const parent = makeFakeSvgNode("g", { transform: "translate(150, 80)" });
    const group = makeFakeSvgNode("g", { transform: "translate(20, 10)" });
    svg.appendChild(parent);
    parent.appendChild(group);

    const target: BackdropTarget = {
      group: group as unknown as Element,
      id: "glass",
      filter: "blur(8px)",
      refractFilterId: null,
      clipPathD: null,
      radius: null,
      x: 5,
      y: 15,
      width: 100,
      height: 60
    };

    const m = deviceMatrix(target, 100, 50, 2);
    expect(m.a).toBeCloseTo(2);
    expect(m.d).toBeCloseTo(2);
    expect(m.e).toBeCloseTo((150 + 20 + 5 - 100) * 2);
    expect(m.f).toBeCloseTo((80 + 10 + 15 - 50) * 2);
  });

  it("inserts baked backdrops without double-applying ancestor transforms", () => {
    if (typeof globalThis.DOMMatrix === "undefined") {
      vi.stubGlobal("DOMMatrix", ShimDOMMatrix);
    }
    const defs = makeFakeSvgNode("defs");
    const parent = makeFakeSvgNode("g", { transform: "translate(100, 40)" });
    const group = makeFakeSvgNode("g", { transform: "translate(30, 20) rotate(90)" });
    const svg = makeFakeSvgNode("svg");
    (svg as { ownerDocument?: unknown }).ownerDocument = {
      createElementNS: (_ns: string, tag: string) => makeFakeSvgNode(tag)
    };
    svg.appendChild(defs);
    svg.appendChild(parent);
    parent.appendChild(group);

    const target: BackdropTarget = {
      group: group as unknown as Element,
      id: "card",
      filter: "blur(8px)",
      refractFilterId: null,
      clipPathD: null,
      radius: null,
      x: 10,
      y: 5,
      width: 80,
      height: 40
    };
    const plan: BackdropPlan = { targets: [target], buckets: new Map([["card", 1]]), layerCount: 2 };
    const patch = { uri: "data:image/png;base64,AA==", x: 40, y: 10, width: 40, height: 80 };

    insertBakedBackdrops(
      svg as unknown as SVGSVGElement,
      plan,
      new Map([["card", patch]]),
      50,
      20
    );

    const holder = group.children[0];
    expect(holder.getAttribute("transform")).toBe("translate(10 5)");
    const image = holder.children[0];
    expect(image.getAttribute("x")).toBe("40");
    expect(image.getAttribute("y")).toBe("10");

    const matAttr = /matrix\(([^)]+)\)/.exec(image.getAttribute("transform")!)![1].split(" ").map(Number);
    const inv = new ShimDOMMatrix(matAttr);
    const worldChain = new ShimDOMMatrix()
      .translate(100, 40)
      .translate(30, 20)
      .rotate(90)
      .translate(10, 5)
      .multiply(inv);

    const outX = worldChain.a * patch.x + worldChain.c * patch.y + worldChain.e;
    const outY = worldChain.b * patch.x + worldChain.d * patch.y + worldChain.f;
    expect(outX).toBeCloseTo(50 + patch.x);
    expect(outY).toBeCloseTo(20 + patch.y);
    expect(worldChain.a).toBeCloseTo(1);
    expect(worldChain.b).toBeCloseTo(0);
    expect(worldChain.c).toBeCloseTo(0);
    expect(worldChain.d).toBeCloseTo(1);
  });


  it("preserves refractFilterId with and without frost", () => {
    const withFrost = `backdrop-filter: blur(4px) url(#lg_refract_p1); clip-path: path('${D}') margin-box;`;
    const [t1] = extractBackdropTargets(
      fakeClone([fakeFo(withFrost, { x: "0", y: "0", width: "100", height: "80" }, "p1")]) as never
    );
    expect(t1.refractFilterId).toBe("lg_refract_p1");
    expect(t1.filter).toBe("blur(4px)");

    const noFrost = `backdrop-filter: url(#lg_refract_p2); pointer-events: none`;
    const [t2] = extractBackdropTargets(
      fakeClone([fakeFo(noFrost, { x: "0", y: "0", width: "100", height: "80" }, "p2")]) as never
    );
    expect(t2.refractFilterId).toBe("lg_refract_p2");
    expect(t2.filter).toBe("");
  });

  it("parses matrix() and scale() transforms in order", () => {
    vi.stubGlobal("DOMMatrix", ShimDOMMatrix);
    const flipped = parseTransform("translate(100, 20) scale(-1, 1)")!;
    expect(flipped.a).toBeCloseTo(-1);
    expect(flipped.d).toBeCloseTo(1);
    expect(flipped.e).toBeCloseTo(100);
    expect(flipped.f).toBeCloseTo(20);

    const mat = parseTransform("matrix(2, 0, 0, 3, 10, 40)")!;
    expect([mat.a, mat.b, mat.c, mat.d, mat.e, mat.f]).toEqual([2, 0, 0, 3, 10, 40]);
  });

  it("detects live blend modes in a subtree", () => {
    const makeEl = (style: string | null, children: Array<{ getAttribute(n: string): string | null }> = []) => ({
      getAttribute: (n: string) => (n === "style" ? style : null),
      querySelectorAll: () => children
    });
    expect(hasLiveBlendInTree(makeEl("mix-blend-mode: normal;") as never)).toBe(false);
    expect(hasLiveBlendInTree(makeEl("mix-blend-mode: multiply;") as never)).toBe(true);
    expect(hasLiveBlendInTree(makeEl(null, [makeEl("mix-blend-mode: difference;")]) as never)).toBe(true);
    expect(hasLiveBlendInTree(makeEl(null, [makeEl("mix-blend-mode: plus-lighter;")]) as never)).toBe(true);
  });

  it("insertBakedBackdropForTarget resolves target group inside a cloned svg", () => {
    vi.stubGlobal("DOMMatrix", ShimDOMMatrix);
    const originalGroup = makeFakeSvgNode("g", { "data-element-id": "glass1", transform: "translate(20, 30)" });
    const clonedDefs = makeFakeSvgNode("defs");
    const clonedGroup = makeFakeSvgNode("g", { "data-element-id": "glass1", transform: "translate(20, 30)" });
    const clonedSvg = {
      ownerDocument: {
        createElementNS: (_ns: string, tag: string) => makeFakeSvgNode(tag)
      },
      contains: () => false,
      querySelector: (sel: string) => {
        if (sel === "defs") return clonedDefs;
        if (sel.includes('data-element-id="glass1"')) return clonedGroup;
        return null;
      }
    };
    const target: BackdropTarget = {
      group: originalGroup as unknown as Element,
      id: "glass1",
      filter: "blur(4px)",
      refractFilterId: "lg_refract_glass1",
      clipPathD: null,
      radius: null,
      x: 0,
      y: 0,
      width: 100,
      height: 80
    };
    insertBakedBackdropForTarget(
      clonedSvg as unknown as SVGSVGElement,
      target,
      { uri: "data:image/png;base64,AA==", x: 20, y: 30, width: 100, height: 80 },
      0,
      0,
      0
    );
    expect(originalGroup.children.length).toBe(0);
    expect(clonedGroup.children.length).toBe(1);
    expect(clonedDefs.children.length).toBe(1);
    expect(clonedDefs.children[0].getAttribute("id")).toBe("bd_clip_glass1_0");
  });

  it("converts text drop shadows to user-space SVG filters instead of unscaled CSS text-shadow", () => {
    const prevDoc = (globalThis as any).document;
    const makeDomNode = (tagName: string, attrs: Record<string, string> = {}) => {
      const node: any = {
        tagName,
        attrs: { ...attrs },
        children: [] as any[],
        textContent: "",
        get firstChild() {
          return this.children[0] ?? null;
        },
        setAttribute(k: string, v: string) {
          this.attrs[k] = v;
        },
        getAttribute(k: string) {
          return this.attrs[k] ?? null;
        },
        appendChild(ch: any) {
          this.children.push(ch);
          return ch;
        },
        insertBefore(ch: any, ref: any) {
          const i = ref ? this.children.indexOf(ref) : -1;
          if (i >= 0) this.children.splice(i, 0, ch);
          else this.children.push(ch);
          return ch;
        },
        replaceWith(next: any) {
          this.replacedBy = next;
        },
        remove() {},
        querySelector() {
          return null;
        },
        closest() {
          return { getAttribute: (n: string) => (n === "data-element-id" ? "t1" : null) };
        }
      };
      return node;
    };
    const fakeDoc = { createElementNS: (_ns: string, tag: string) => makeDomNode(tag) };
    (globalThis as any).document = fakeDoc;
    try {
      const defs = makeDomNode("defs");
      const fo = makeDomNode("foreignObject");
      const clone: any = {
        ownerDocument: fakeDoc,
        firstChild: defs,
        querySelector: (sel: string) => (sel === "defs" ? defs : null),
        querySelectorAll: (sel: string) => (sel === "foreignObject" ? [fo] : []),
        insertBefore: () => {}
      };
      const doc: any = {
        version: "0.1",
        activePageId: "p1",
        pages: [{
          id: "p1",
          name: "Page 1",
          children: [{
            id: "t1",
            type: "text",
            x: 20,
            y: 30,
            width: 200,
            height: 40,
            content: "Hello",
            style: { fontFamily: "Inter", fontSize: 24 },
            fills: [{ type: "solid", color: "#000000" }],
            effects: [{ type: "drop-shadow", color: "rgba(239,68,68,0.7)", offset: { x: 8, y: 8 }, blur: 4, enabled: true }]
          }]
        }]
      };
      convertForeignObjectsToSvg(clone, doc);
      expect(fo.replacedBy.getAttribute("filter")).toBe("url(#ts_filter_0)");
      expect(fo.replacedBy.getAttribute("style")).toBeNull();
      const filter = defs.children[0];
      expect(filter.tagName).toBe("filter");
      expect(filter.getAttribute("filterUnits")).toBe("userSpaceOnUse");
      expect(filter.children.some((c: any) => c.tagName === "feOffset" && c.getAttribute("dx") === "8" && c.getAttribute("dy") === "8")).toBe(true);
      expect(filter.children.some((c: any) => c.tagName === "feGaussianBlur" && c.getAttribute("stdDeviation") === "2")).toBe(true);
    } finally {
      (globalThis as any).document = prevDoc;
    }
  });
});
