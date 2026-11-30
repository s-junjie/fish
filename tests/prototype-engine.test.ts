import { describe, it, expect } from "vitest";
import { INTERACTION_ATTRIBUTE, serializeInteractionsAttr } from "../src/core/dsl/interactions";
import { normalizeDesignDocument } from "../src/core/dsl/normalize";
import {
  findPresentationSlideIndex,
  overlayFrameById,
  overlayFrames,
  presentationFrames
} from "../src/core/presentation/frames";
import { overlayPaint } from "../src/core/presentation/animate";
import { planScrollTo } from "../src/core/presentation/scroll";
import { applyInstanceVariants, resolveChangeToTarget } from "../src/core/prototype/variant-change";
import { wrapLinkedElements } from "../src/core/export-links";
import { resolveInteractions, runInteractions } from "../src/core/prototype/engine";
import {
  createActiveOverlay,
  popHistoryEntry,
  pushHistoryEntry
} from "../src/core/prototype/session";
import versions from "../src/core/dsl/versions.json";
import type { Interaction } from "../src/core/dsl/types";

describe("prototype engine evaluation semantics", () => {
  it("runs side-effects in order and stops on the first matching terminal action", () => {
    const calls: string[] = [];
    const list: Interaction[] = [
      { trigger: "click", action: "change-to", variant: { State: "On" } },
      { trigger: "click", action: "navigate", frame: "f2", transition: "dissolve", durationMs: 200 },
      { trigger: "click", action: "url", url: "https://example.com/" }
    ];
    const resolved = resolveInteractions(list, "click");
    expect(resolved.map((i) => i.action)).toEqual(["change-to", "navigate"]);

    const handled = runInteractions(list, "click", {
      changeTo: () => {
        calls.push("change-to");
        return true;
      },
      navigate: (frame, slide) => {
        calls.push(`navigate:${frame}:${slide?.transition}`);
        return true;
      },
      openUrl: (u) => {
        calls.push(`url:${u}`);
        return true;
      }
    });
    expect(handled).toBe(true);
    expect(calls).toEqual(["change-to", "navigate:f2:dissolve"]);
  });

  it("continues evaluation when a side-effect returns false and stops after terminal host match", () => {
    const calls: string[] = [];
    const list: Interaction[] = [
      { trigger: "click", action: "scroll-to", target: "missing" },
      { trigger: "click", action: "open-overlay", frame: "login_modal" }
    ];
    const handled = runInteractions(list, "click", {
      scrollTo: () => false,
      openOverlay: (id) => {
        calls.push(`overlay:${id}`);
        return true;
      }
    });
    expect(handled).toBe(true);
    expect(calls).toEqual(["overlay:login_modal"]);
  });

  it("returns false when the host rejects unsupported actions", () => {
    const list: Interaction[] = [{ trigger: "click", action: "navigate", frame: "f2" }];
    expect(runInteractions(list, "click", { openUrl: () => true })).toBe(false);
  });

  it("dispatches swap-overlay as a terminal action", () => {
    const calls: string[] = [];
    const list: Interaction[] = [
      { trigger: "click", action: "swap-overlay", frame: "ov_next", transition: "dissolve", durationMs: 150 },
      { trigger: "click", action: "url", url: "https://example.com/" }
    ];
    const handled = runInteractions(list, "click", {
      swapOverlay: (frameId, interaction) => {
        calls.push(`swap:${frameId}:${interaction.transition}`);
        return true;
      },
      openUrl: () => {
        calls.push("url");
        return true;
      }
    });
    expect(handled).toBe(true);
    expect(calls).toEqual(["swap:ov_next:dissolve"]);
  });

  it("plans scroll-to targets inside scrollable containers and tall slides", () => {
    const { document } = normalizeDesignDocument({
      version: versions.current,
      activePageId: "p1",
      pages: [
        {
          id: "p1",
          name: "Scroll",
          canvas: { width: 800, height: 1600, unit: "px" },
          children: [
            {
              id: "f1",
              type: "frame",
              x: 0,
              y: 0,
              width: 400,
              height: 1600,
              children: [
                {
                  id: "box",
                  type: "frame",
                  x: 20,
                  y: 20,
                  width: 200,
                  height: 120,
                  overflowY: "auto",
                  children: [
                    { id: "item_far", type: "rect", x: 10, y: 260, width: 100, height: 40 }
                  ]
                },
                { id: "footer", type: "rect", x: 20, y: 1200, width: 300, height: 80 }
              ]
            }
          ]
        }
      ]
    });
    const f1 = document.pages![0].children[0]!;
    expect(
      planScrollTo({
        elements: [f1],
        doc: document,
        targetId: "item_far",
        offset: { y: -20 },
        slideBounds: { x: 0, y: 0, width: 400, height: 1600 },
        zoom: 1,
        maxSlideY: 700
      })
    ).toEqual({ kind: "container", id: "box", x: 0, y: 180 });

    expect(
      planScrollTo({
        elements: [f1],
        doc: document,
        targetId: "footer",
        offset: { y: -40 },
        slideBounds: { x: 0, y: 0, width: 400, height: 1600 },
        zoom: 1,
        maxSlideY: 700
      })
    ).toEqual({ kind: "slide", y: 700 });

    expect(
      planScrollTo({
        elements: [f1],
        doc: document,
        targetId: "missing",
        slideBounds: { x: 0, y: 0, width: 400, height: 1600 },
        zoom: 1,
        maxSlideY: 700
      })
    ).toBeNull();
  });

  it("resolves and applies ComponentSet change-to variant switches", () => {
    const { document } = normalizeDesignDocument({
      version: versions.current,
      activePageId: "p1",
      pages: [
        {
          id: "p1",
          name: "Flow",
          canvas: { width: 800, height: 600, unit: "px" },
          children: [
            {
              id: "sw_set",
              type: "componentSet",
              x: 400,
              y: 0,
              width: 200,
              height: 120,
              children: [
                {
                  id: "sw_off",
                  type: "component",
                  setId: "sw_set",
                  variantProperties: { State: "Off" },
                  x: 0,
                  y: 0,
                  width: 60,
                  height: 30,
                  children: [{ id: "thumb_off", type: "rect", x: 2, y: 2, width: 26, height: 26 }]
                },
                {
                  id: "sw_on",
                  type: "component",
                  setId: "sw_set",
                  variantProperties: { State: "On" },
                  x: 80,
                  y: 0,
                  width: 60,
                  height: 30,
                  children: [{ id: "thumb_on", type: "rect", x: 32, y: 2, width: 26, height: 26 }]
                }
              ]
            },
            {
              id: "f1",
              type: "frame",
              x: 0,
              y: 0,
              width: 300,
              height: 400,
              children: [
                { id: "inst_sw", type: "instance", componentId: "sw_off", x: 20, y: 20, width: 60, height: 30 }
              ]
            }
          ]
        }
      ]
    });
    const pageEls = document.pages![0].children;
    const res = resolveChangeToTarget(
      document,
      pageEls,
      {},
      { trigger: "click", action: "change-to", variant: { State: "On" } },
      "inst_sw_thumb_off"
    );
    expect(res).toEqual({
      instanceId: "inst_sw",
      prevComponentId: "sw_off",
      nextComponentId: "sw_on"
    });
    const updated = applyInstanceVariants(pageEls, { [res!.instanceId]: res!.nextComponentId });
    const f1 = updated.find((el) => el.id === "f1") as { children: Array<{ id: string; componentId: string }> };
    expect(f1.children[0].componentId).toBe("sw_on");

    const withOverrides = pageEls.map((el) =>
      el.id === "f1"
        ? {
            ...el,
            children: [
              { ...(el as { children: any[] }).children[0], overrides: [{ targetId: "thumb_off", property: "opacity", value: 0.5 }] }
            ]
          }
        : el
    );
    const updatedWithOverrides = applyInstanceVariants(
      withOverrides as typeof pageEls,
      { [res!.instanceId]: res!.nextComponentId },
      document
    );
    const f1WithOv = updatedWithOverrides.find((el) => el.id === "f1") as {
      children: Array<{ componentId: string; overrides?: Array<{ targetId: string }> }>;
    };
    expect(f1WithOv.children[0].overrides?.[0]?.targetId).toBe("thumb_on");

    const dissolveMid = applyInstanceVariants(pageEls, { inst_sw: "sw_on" }, document, {
      inst_sw: { fromComponentId: "sw_off", toComponentId: "sw_on", transition: "dissolve", progress: 0.5 }
    });
    const dissolveF1 = dissolveMid.find((el) => el.id === "f1") as {
      children: Array<{ type: string; children: Array<{ opacity?: number }> }>;
    };
    expect(dissolveF1.children[0].type).toBe("frame");
    expect(dissolveF1.children[0].children[0].opacity).toBeCloseTo(0.5, 4);
    expect(dissolveF1.children[0].children[1].opacity).toBeCloseTo(0.5, 4);

    const morphMid = applyInstanceVariants(pageEls, { inst_sw: "sw_on" }, document, {
      inst_sw: { fromComponentId: "sw_off", toComponentId: "sw_on", transition: "morph", progress: 0.5 }
    });
    const morphF1 = morphMid.find((el) => el.id === "f1") as {
      children: Array<{ type: string; children: Array<{ opacity?: number }> }>;
    };
    expect(morphF1.children[0].type).toBe("frame");
    expect(morphF1.children[0].children.length).toBeGreaterThan(0);

    const setRes = resolveChangeToTarget(
      document,
      pageEls,
      {},
      { trigger: "click", action: "change-to", variant: { State: "On" } },
      "thumb_off"
    );
    expect(setRes).toEqual({
      instanceId: "sw_off",
      prevComponentId: "sw_off",
      nextComponentId: "sw_on"
    });
    const swappedSet = applyInstanceVariants(pageEls, { sw_off: "sw_on" }, document);
    const setNode = swappedSet.find((el) => el.id === "sw_set") as {
      children: Array<{ id: string; type: string; componentId?: string }>;
    };
    expect(setNode.children[0].type).toBe("instance");
    expect(setNode.children[0].componentId).toBe("sw_on");
  });
});

describe("prototype session helpers and frame filtering", () => {
  it("manages history stack push/pop and overlay defaults", () => {
    let stack = pushHistoryEntry([], "f1", { transition: "push", direction: "left" });
    stack = pushHistoryEntry(stack, "f2", { transition: "dissolve" });
    const popped = popHistoryEntry(stack);
    expect(popped.entry).toEqual({ frameId: "f2", slide: { transition: "dissolve" } });
    expect(popped.rest).toHaveLength(1);
    expect(popHistoryEntry([])).toEqual({ entry: null, rest: [] });

    const ov = createActiveOverlay("modal", { position: "bottom-center" }, { transition: "dissolve" }, 1);
    expect(ov.overlay).toEqual({
      position: "bottom-center",
      backdrop: "dim",
      closeOn: ["outside", "escape"]
    });
  });

  it("automatically excludes overlay-only targets from slide deck and honors page startFrameId", () => {
    const { document } = normalizeDesignDocument({
      version: versions.current,
      activePageId: "p1",
      pages: [
        {
          id: "p1",
          name: "Flow",
          canvas: { width: 1200, height: 800, unit: "px" },
          startFrameId: "f2",
          children: [
            {
              id: "f1",
              type: "frame",
              x: 0,
              y: 0,
              width: 300,
              height: 600,
              children: [
                {
                  id: "r1",
                  type: "rect",
                  x: 10,
                  y: 10,
                  width: 40,
                  height: 40,
                  interactions: [{ trigger: "click", action: "open-overlay", frame: "ov" }]
                }
              ]
            },
            { id: "f2", type: "frame", x: 400, y: 0, width: 300, height: 600, children: [] },
            { id: "ov", type: "frame", x: 800, y: 0, width: 240, height: 180, children: [] }
          ]
        }
      ]
    });

    const page = document.pages![0];
    const slides = presentationFrames(document, page);
    expect(slides.map((s) => s.id)).toEqual(["f1", "f2"]);
    expect(overlayFrames(page.children).map((o) => o.id)).toEqual(["f1", "f2", "ov"]);
    expect(overlayFrameById(page.children, "ov")?.id).toBe("ov");
    expect(overlayFrameById(page.children, "f1")?.id).toBe("f1");
    expect(overlayFrameById(page.children, "r1")).toBeNull();
    expect(findPresentationSlideIndex(slides, document, null, page)).toBe(1);
    expect(findPresentationSlideIndex(slides, document, "r1", page)).toBe(0);
  });

  it("computes overlay enter/exit paint motion across transitions and positions", () => {
    expect(overlayPaint("dissolve", "right", "center", 0.25, 300, 200, 1200, 800)).toEqual({
      opacity: 0.25,
      backdropOpacity: 0.25,
      shift: { x: 0, y: 0 },
      scale: 1
    });

    const bottomSheetStart = overlayPaint("slide", "down", "bottom-center", 0, 320, 240, 1200, 800);
    expect(bottomSheetStart.shift).toEqual({ x: 0, y: 240 });
    expect(bottomSheetStart.backdropOpacity).toBe(0);

    const morphMid = overlayPaint("morph", "right", "center", 0.5, 300, 200, 1200, 800);
    expect(morphMid.scale).toBeCloseTo(0.97, 5);
    expect(morphMid.opacity).toBe(0.5);

    expect(overlayPaint("none", "right", "center", 0.1, 300, 200, 1200, 800)).toEqual({
      opacity: 1,
      backdropOpacity: 1,
      shift: { x: 0, y: 0 },
      scale: 1
    });

    const customStart = overlayPaint("slide", "down", "custom", 0, 200, 120, 1200, 800);
    expect(customStart.shift).toEqual({ x: 0, y: 800 });
    expect(customStart.backdropOpacity).toBe(0);
  });
});

function createMockSvg() {
  type MockEl = {
    tagName: string;
    attrs: Map<string, string>;
    parentNode: MockEl | null;
    children: MockEl[];
    ownerDocument: unknown;
    setAttribute(k: string, v: string): void;
    getAttribute(k: string): string | null;
    removeAttribute(k: string): void;
    appendChild(child: MockEl): MockEl;
    insertBefore(child: MockEl, ref: MockEl): MockEl;
    querySelectorAll(sel: string): MockEl[];
    querySelector(sel: string): MockEl | null;
  };
  const makeEl = (tagName: string, ownerDocument: unknown): MockEl => {
    const el: MockEl = {
      tagName,
      attrs: new Map(),
      parentNode: null,
      children: [],
      ownerDocument,
      setAttribute(k, v) {
        this.attrs.set(k, v);
      },
      getAttribute(k) {
        return this.attrs.get(k) ?? null;
      },
      removeAttribute(k) {
        this.attrs.delete(k);
      },
      appendChild(child) {
        if (child.parentNode) {
          const i = child.parentNode.children.indexOf(child);
          if (i >= 0) child.parentNode.children.splice(i, 1);
        }
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      insertBefore(child, ref) {
        if (child.parentNode) {
          const i = child.parentNode.children.indexOf(child);
          if (i >= 0) child.parentNode.children.splice(i, 1);
        }
        child.parentNode = this;
        const idx = this.children.indexOf(ref);
        if (idx >= 0) this.children.splice(idx, 0, child);
        else this.children.push(child);
        return child;
      },
      querySelectorAll(sel) {
        const out: MockEl[] = [];
        const match = (n: MockEl) => {
          if (sel === "a") return n.tagName === "a";
          if (sel.startsWith("[") && sel.endsWith("]")) return n.attrs.has(sel.slice(1, -1));
          if (sel.startsWith("#")) return n.attrs.get("id") === sel.slice(1);
          return n.tagName === sel;
        };
        const walk = (n: MockEl) => {
          for (const c of n.children) {
            if (match(c)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] ?? null;
      }
    };
    return el;
  };
  const doc = { createElementNS: (_ns: string, tag: string) => makeEl(tag, doc) };
  const svg = makeEl("svg", doc);
  const g = (id: string) => {
    const el = makeEl("g", doc);
    el.setAttribute("id", id);
    svg.appendChild(el);
    return el;
  };
  return { svg, urlBtn: g("urlBtn"), navBtn: g("navBtn"), shadowedBtn: g("shadowedBtn") };
}

describe("static SVG export conversion for interactions", () => {
  it("wraps unconditional click->url in anchor and strips all other data-interactions", () => {
    const { svg, urlBtn, navBtn, shadowedBtn } = createMockSvg();

    urlBtn.setAttribute(
      INTERACTION_ATTRIBUTE,
      serializeInteractionsAttr([{ trigger: "click", action: "url", url: "https://example.com/" }])!
    );
    navBtn.setAttribute(
      INTERACTION_ATTRIBUTE,
      serializeInteractionsAttr([{ trigger: "click", action: "navigate", frame: "f2" }])!
    );
    shadowedBtn.setAttribute(
      INTERACTION_ATTRIBUTE,
      serializeInteractionsAttr([
        { trigger: "click", action: "navigate", frame: "f2" },
        { trigger: "click", action: "url", url: "https://example.com/" }
      ])!
    );

    wrapLinkedElements(svg as unknown as Element);

    expect(svg.querySelectorAll(`[${INTERACTION_ATTRIBUTE}]`)).toHaveLength(0);
    const anchors = svg.querySelectorAll("a");
    expect(anchors).toHaveLength(1);
    expect(anchors[0].getAttribute("href")).toBe("https://example.com/");
    expect(anchors[0].getAttribute("target")).toBe("_blank");
    expect(anchors[0].querySelector("#urlBtn")).not.toBeNull();
  });
});
