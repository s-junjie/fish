import { describe, it, expect } from "vitest";
import { getActivePage } from "../src/core/dsl/document-ops";
import {
  describeInteraction,
  hasPointerTrigger,
  interactionTriggersWithTerminal,
  nextTerminalFreeTrigger,
  normalizeInteraction,
  parseInteractionsAttr,
  resolveOverlaySpec,
  sameInteractions,
  serializeInteractionsAttr,
  staticExportUrlOf
} from "../src/core/dsl/interactions";
import { INTERACTION_TRIGGERS } from "../src/core/dsl/schema-enums";
import { normalizeDesignDocument } from "../src/core/dsl/normalize";
import {
  applyPreviewElementState,
  applyRuntimeElementStates,
  clearElementState,
  collectRuntimeStateMap,
  interpolateElementState,
  resolveInspectorElement,
  resolveRuntimeElementState,
  toggleFollowParentState,
  updateElementStateTransition,
  writeElementStatePatch
} from "../src/core/prototype/element-states";
import { findMasterComponent } from "../src/core/interactions/component-inventory";
import { resolveInstanceChildren } from "../src/core/interactions/instance-resolve";
import { commitInstanceOverrides, resolveInstanceSelection } from "../src/core/interactions/instance-write";
import { presetOverlayOffset, snapCustomOverlayOffset } from "../src/core/prototype/overlay-layout";
import { elementTransform } from "../src/core/geometry/transforms";
import { rectToPathData } from "../src/core/geometry/shape-path";
import versions from "../src/core/dsl/versions.json";
import type { ComponentElement, InstanceElement, Interaction } from "../src/core/dsl/types";

const makeDoc = (pages: Record<string, unknown>[]) =>
  ({
    version: versions.current,
    pages,
    activePageId: pages[0]?.id ?? "p1"
  }) as never;

describe("interactions normalization and folding", () => {
  it("defaults omitted trigger to click and validates all P1 flow actions", () => {
    expect(normalizeInteraction({ action: "navigate", frame: " f2 ", transition: "dissolve", durationMs: 250 })).toEqual({
      interaction: { trigger: "click", action: "navigate", frame: "f2", transition: "dissolve", durationMs: 250 }
    });
    expect(normalizeInteraction({ action: "back" })).toEqual({
      interaction: { trigger: "click", action: "back" }
    });
    expect(
      normalizeInteraction({
        action: "change-to",
        variant: { State: "Active" },
        transition: "morph",
        durationMs: 220,
        easing: "ease-out",
        direction: "left"
      })
    ).toEqual({
      interaction: {
        trigger: "click",
        action: "change-to",
        variant: { State: "Active" },
        transition: "morph",
        durationMs: 220,
        easing: "ease-out"
      }
    });
    expect(normalizeInteraction({ action: "change-to", variant: { State: "Active" }, transition: "push" })).toEqual({
      interaction: { trigger: "click", action: "change-to", variant: { State: "Active" } }
    });
    expect(normalizeInteraction({ action: "close-overlay" })).toEqual({
      interaction: { trigger: "click", action: "close-overlay" }
    });
    expect(normalizeInteraction({ action: "swap-overlay", frame: " ov2 ", transition: "dissolve", durationMs: 180 })).toEqual({
      interaction: { trigger: "click", action: "swap-overlay", frame: "ov2", transition: "dissolve", durationMs: 180 }
    });
    expect(normalizeInteraction({ action: "swap-overlay", frame: "" }).interaction).toBeUndefined();
    expect(
      normalizeInteraction({
        action: "open-overlay",
        frame: "modal",
        overlay: { position: "bottom", backdrop: "none", closeOn: ["escape"] }
      })
    ).toEqual({
      interaction: {
        trigger: "click",
        action: "open-overlay",
        frame: "modal",
        overlay: { position: "bottom-center", backdrop: "none", closeOn: ["escape"] }
      }
    });
  });

  it("drops invalid actions or unsafe urls with a reason", () => {
    expect(normalizeInteraction({ action: "unknown" }).interaction).toBeUndefined();
    expect(normalizeInteraction({ action: "url", url: "javascript:alert(1)" }).interaction).toBeUndefined();
    expect(normalizeInteraction({ action: "navigate", frame: "  " }).interaction).toBeUndefined();
    expect(normalizeInteraction({ trigger: "delay", delayMs: 999999, action: "back" }).interaction?.delayMs).toBe(60000);
  });

  it("normalizes page startFrameId", () => {
    const { document, repairs } = normalizeDesignDocument(
      makeDoc([
        {
          id: "p1",
          name: "Page 1",
          canvas: { width: 800, height: 600, unit: "px" },
          startFrameId: " f2 ",
          children: [
            { id: "f1", type: "frame", x: 0, y: 0, width: 300, height: 200, children: [] },
            { id: "modal", type: "frame", x: 400, y: 0, width: 200, height: 200, presentation: "overlay", children: [] }
          ]
        }
      ])
    );
    const page = getActivePage(document);
    expect(page.startFrameId).toBe("f2");
    expect((page.children[1] as { presentation?: string }).presentation).toBeUndefined();
    expect(repairs.some((r) => r.path.endsWith("/presentation"))).toBe(true);
  });

  it("folds legacy instance link override into interactions and preserves explicit clear []", () => {
    const docRaw = makeDoc([
      {
        id: "p1",
        name: "Page 1",
        canvas: { width: 800, height: 600, unit: "px" },
        children: [
          {
            id: "comp",
            type: "component",
            x: 0,
            y: 0,
            width: 100,
            height: 40,
            children: [
              {
                id: "btn",
                type: "rect",
                x: 0,
                y: 0,
                width: 100,
                height: 40,
                interactions: [{ trigger: "click", action: "navigate", frame: "f2" }]
              }
            ]
          },
          {
            id: "inst_link",
            type: "instance",
            componentId: "comp",
            x: 0,
            y: 60,
            width: 100,
            height: 40,
            overrides: [{ targetId: "btn", property: "interactions", value: [{ trigger: "click", action: "url", url: "https://example.com/" }] }]
          },
          {
            id: "inst_clear",
            type: "instance",
            componentId: "comp",
            x: 0,
            y: 120,
            width: 100,
            height: 40,
            overrides: []
          }
        ]
      }
    ]);
    const { document } = normalizeDesignDocument(docRaw);
    const page = getActivePage(document);
    const instLink = page.children[1] as InstanceElement;
    expect(instLink.overrides).toEqual([
      { targetId: "btn", property: "interactions", value: [{ trigger: "click", action: "url", url: "https://example.com/" }] }
    ]);

    const master = page.children[0] as ComponentElement;
    const sel = resolveInstanceSelection(document, "inst_clear_btn");
    expect(sel).not.toBeNull();
    const updated = commitInstanceOverrides(document, [sel!], (el) => ({ ...el, interactions: undefined }));
    expect(updated).not.toBeNull();
    const renormalized = normalizeDesignDocument(updated as never).document;
    const rePage = getActivePage(renormalized);
    const instClear = rePage.children[2] as InstanceElement;
    const instClearChildren = resolveInstanceChildren(instClear, master);
    expect(instClearChildren[0].interactions).toBeUndefined();
    const instLinkChildren = resolveInstanceChildren(rePage.children[1] as InstanceElement, master);
    expect(instLinkChildren[0].interactions).toEqual([
      { trigger: "click", action: "url", url: "https://example.com/" }
    ]);
  });
});

describe("interaction helpers, descriptions and static export", () => {
  it("describes interactions cleanly with frame resolution", () => {
    const names: Record<string, string> = { f_cart: "Cart Drawer" };
    expect(describeInteraction({ trigger: "click", action: "open-overlay", frame: "f_cart" }, (id) => names[id])).toBe(
      "Click → Open Cart Drawer"
    );
    expect(describeInteraction({ trigger: "click", action: "swap-overlay", frame: "f_cart" }, (id) => names[id])).toBe(
      "Click → Swap Cart Drawer"
    );
    expect(describeInteraction({ trigger: "click", action: "back" })).toBe("Click → Back");
    expect(describeInteraction({ trigger: "delay", delayMs: 800, action: "navigate", frame: "f2" })).toBe(
      "After 800ms → f2"
    );
  });

  it("extracts static export URL only when unconditional and not shadowed by terminal actions", () => {
    expect(
      staticExportUrlOf([
        { trigger: "click", action: "change-to", variant: { State: "On" } },
        { trigger: "click", action: "url", url: "https://example.com/" }
      ])
    ).toBe("https://example.com/");

    expect(
      staticExportUrlOf([
        { trigger: "click", action: "navigate", frame: "f2" },
        { trigger: "click", action: "url", url: "https://example.com/" }
      ])
    ).toBeUndefined();

    expect(
      staticExportUrlOf([
        { trigger: "hover", action: "open-overlay", frame: "tip" },
        { trigger: "click", action: "url", url: "https://b.test/" }
      ])
    ).toBe("https://b.test/");
  });

  it("serializes and parses data-interactions attributes consistently", () => {
    const list = [{ trigger: "click" as const, action: "navigate" as const, frame: "f2" }];
    const attr = serializeInteractionsAttr(list);
    expect(attr).toBe(JSON.stringify(list));
    expect(parseInteractionsAttr(attr ?? null)).toEqual(list);
    expect(hasPointerTrigger(list)).toBe(true);
    expect(hasPointerTrigger([{ trigger: "delay", delayMs: 500, action: "close-overlay" }])).toBe(false);
    expect(hasPointerTrigger([{ trigger: "drag", action: "navigate", frame: "f2" }])).toBe(true);
    expect(hasPointerTrigger([{ trigger: "hover", action: "open-overlay", frame: "ov" }])).toBe(true);
    expect(hasPointerTrigger([{ trigger: "press", action: "open-overlay", frame: "ov" }])).toBe(true);
    expect(hasPointerTrigger([{ trigger: "mouse-enter", action: "open-overlay", frame: "ov" }])).toBe(true);
    expect(hasPointerTrigger([{ trigger: "mouse-leave", action: "close-overlay" }])).toBe(true);
    expect(hasPointerTrigger([{ trigger: "mouse-down", action: "navigate", frame: "f2" }])).toBe(true);
    expect(hasPointerTrigger([{ trigger: "mouse-up", action: "navigate", frame: "f2" }])).toBe(true);
    expect(sameInteractions(list, [{ trigger: "click", action: "navigate", frame: "f2" }])).toBe(true);

    expect(describeInteraction({ trigger: "drag", action: "navigate", frame: "f2" })).toBe("Drag → f2");
    expect(describeInteraction({ trigger: "mouse-enter", action: "open-overlay", frame: "ov" })).toBe(
      "Mouse enter → Open ov"
    );
    expect(describeInteraction({ trigger: "mouse-leave", action: "close-overlay" })).toBe(
      "Mouse leave → Close overlay"
    );
    expect(describeInteraction({ trigger: "mouse-down", action: "back" })).toBe("Mouse down → Back");
    expect(describeInteraction({ trigger: "mouse-up", action: "navigate", frame: "f2" })).toBe("Mouse up → f2");
  });

  it("normalizes and resolves custom overlay coordinates and preset offsets", () => {
    const custom = normalizeInteraction({
      trigger: "hover",
      action: "open-overlay",
      frame: "modal",
      overlay: { position: "custom", x: 48, y: 120, backdrop: "none", closeOn: [] }
    });
    expect(custom.interaction?.overlay).toEqual({
      position: "custom",
      x: 48,
      y: 120,
      backdrop: "none",
      closeOn: []
    });

    const preset = normalizeInteraction({
      action: "open-overlay",
      frame: "modal",
      overlay: { position: "center", x: 99, y: 88 }
    });
    expect(preset.interaction?.overlay).toEqual({ position: "center" });

    expect(resolveOverlaySpec({ position: "custom" })).toEqual({
      position: "custom",
      x: 0,
      y: 0,
      backdrop: "dim",
      closeOn: ["outside", "escape"]
    });

    expect(presetOverlayOffset("center", 400, 800, 200, 160)).toEqual({ x: 100, y: 320 });
    expect(presetOverlayOffset("bottom-right", 400, 800, 200, 160)).toEqual({ x: 200, y: 640 });
    expect(snapCustomOverlayOffset(98, 2, 400, 800, 200, 160, 5)).toEqual({
      x: 100,
      y: 0,
      guideX: 200,
      guideY: 0
    });
    expect(resolveOverlaySpec({ position: "custom", x: 10, y: 20, width: 300, height: 240 })).toEqual({
      position: "custom",
      x: 10,
      y: 20,
      width: 300,
      height: 240,
      backdrop: "dim",
      closeOn: ["outside", "escape"]
    });
    expect(resolveOverlaySpec({ position: "center", width: 300, height: 240 })).toEqual({
      position: "center",
      backdrop: "dim",
      closeOn: ["outside", "escape"]
    });
  });

  it("normalizes, patches, cascades, interpolates, and clears element hover/pressed states", () => {
    const { document } = normalizeDesignDocument(
      makeDoc([
        {
          id: "p1",
          name: "Page 1",
          canvas: { width: 800, height: 600, unit: "px" },
          children: [
            {
              id: "btn",
              type: "rect",
              x: 10,
              y: 10,
              width: 100,
              height: 40,
              fills: [{ type: "solid", color: "#FFFFFF" }],
              hover: { fill: "#EEEEEE", opacity: 0.9 },
              pressed: { fill: "#CCCCCC", "border-radius": 8 },
              stateTransition: { durationMs: 200, easing: "ease-in-out" }
            }
          ]
        }
      ])
    );
    const btn = getActivePage(document).children[0] as any;
    expect(btn.hover).toEqual({ fills: [{ type: "solid", color: "#EEEEEE" }], opacity: 0.9 });
    expect(btn.pressed).toEqual({ fills: [{ type: "solid", color: "#CCCCCC" }], borderRadius: 8 });
    expect(btn.stateTransition).toEqual({ durationMs: 200, easing: "ease-in-out" });

    const hoveredOnly = resolveRuntimeElementState(btn, "hover");
    expect((hoveredOnly as any).fills[0].color).toBe("#EEEEEE");
    expect(hoveredOnly.opacity).toBe(0.9);

    const pressedWhileHovered = resolveRuntimeElementState(btn, "pressed", null, true);
    expect((pressedWhileHovered as any).fills[0].color).toBe("#CCCCCC");
    expect(pressedWhileHovered.opacity).toBe(0.9);
    expect((pressedWhileHovered as any).borderRadius).toBe(8);

    const mid = interpolateElementState(btn, hoveredOnly, 0.5);
    expect(mid.opacity).toBeCloseTo(0.95, 3);

    let patched = writeElementStatePatch(btn, "hover", (cur) => ({ ...cur, opacity: 1 }));
    expect((patched as any).hover?.opacity).toBeUndefined();
    patched = updateElementStateTransition(patched, { durationMs: 120 });
    expect((patched as any).stateTransition).toEqual({ durationMs: 120, easing: "ease-in-out" });
    patched = clearElementState(patched, "hover");
    expect((patched as any).hover).toBeUndefined();
    expect((patched as any).stateTransition).toBeDefined();
    patched = clearElementState(patched, "pressed");
    expect((patched as any).pressed).toBeUndefined();
    expect((patched as any).stateTransition).toBeUndefined();
  });

  it("normalizes followParentState and propagates editor preview to following descendants", () => {
    const { document, repairs } = normalizeDesignDocument(
      makeDoc([
        {
          id: "p1",
          name: "Page 1",
          canvas: { width: 800, height: 600, unit: "px" },
          children: [
            {
              id: "card",
              type: "frame",
              x: 0,
              y: 0,
              width: 300,
              height: 200,
              children: [
                {
                  id: "btn",
                  type: "frame",
                  x: 16,
                  y: 16,
                  width: 160,
                  height: 44,
                  fills: [{ type: "solid", color: "#FFFFFF" }],
                  hover: { fills: [{ type: "solid", color: "#111111" }] },
                  children: [
                    {
                      id: "btn_label",
                      type: "text",
                      x: 12,
                      y: 12,
                      width: 80,
                      height: 20,
                      content: "Go",
                      style: { fontFamily: "Inter", fontSize: 14, color: "#111111" },
                      hover: { fills: [{ type: "solid", color: "#FFFFFF" }] },
                      followParentState: true
                    }
                  ]
                }
              ]
            }
          ]
        }
      ])
    );
    expect(repairs.filter((r) => r.kind !== "canvas")).toEqual([]);
    const pageEls = getActivePage(document).children;
    const card = pageEls[0] as any;
    expect(card.children[0].children[0].followParentState).toBe(true);

    // Selecting outer card must NOT leak hover preview past nested stateful btn
    const cardPreview = applyPreviewElementState(pageEls, new Set(["card"]), "hover", document);
    expect((cardPreview[0] as any).children[0].children[0].fills[0].color).toBe("#111111");

    // Selecting btn previews both btn and its followParentState descendant
    const btnPreview = applyPreviewElementState(pageEls, new Set(["btn"]), "hover", document);
    expect((btnPreview[0] as any).children[0].fills[0].color).toBe("#111111");
    expect((btnPreview[0] as any).children[0].children[0].fills[0].color).toBe("#FFFFFF");

    const toggledOff = toggleFollowParentState(card.children[0].children[0]);
    expect((toggledOff as any).followParentState).toBeUndefined();
    const toggledOn = toggleFollowParentState(toggledOff);
    expect((toggledOn as any).followParentState).toBe(true);
    const cleared = clearElementState(toggledOn, "hover");
    expect((cleared as any).followParentState).toBeUndefined();
  });

  it("diffs sparse text style/textStyleId state overrides and resolves instance child state maps", () => {
    const { document, repairs } = normalizeDesignDocument(
      makeDoc([
        {
          id: "p1",
          name: "Page 1",
          canvas: { width: 800, height: 600, unit: "px" },
          children: [
            {
              id: "cmp_btn",
              type: "component",
              x: 0,
              y: 0,
              width: 140,
              height: 44,
              fills: [{ type: "solid", color: "#FFFFFF" }],
              hover: { fills: [{ type: "solid", color: "#111111" }] },
              children: [
                {
                  id: "cmp_label",
                  type: "text",
                  x: 12,
                  y: 12,
                  width: 80,
                  height: 20,
                  content: "Read",
                  textStyleId: "st_link",
                  style: { fontFamily: "Inter", fontSize: 16, fontWeight: 400, color: "#111111" },
                  hover: { style: { textDecoration: ["underline"], fontSize: 20 } },
                  pressed: { style: { fontWeight: 700 } },
                  followParentState: true
                }
              ]
            },
            {
              id: "inst_btn",
              type: "instance",
              componentId: "cmp_btn",
              x: 200,
              y: 20,
              width: 140,
              height: 44
            }
          ]
        }
      ])
    );
    expect(repairs.filter((r) => r.kind !== "canvas")).toEqual([]);
    const els = getActivePage(document).children;
    const cmp = els[0] as ComponentElement;
    const cmpLabel = cmp.children![0] as any;
    expect(cmpLabel.hover).toEqual({ style: { textDecoration: ["underline"], fontSize: 20 } });

    const cascaded = resolveRuntimeElementState(cmpLabel, "pressed", null, true) as any;
    expect(cascaded.style.fontFamily).toBe("Inter");
    expect(cascaded.style.textDecoration).toEqual(["underline"]);
    expect(cascaded.style.fontWeight).toBe(700);
    expect(cascaded.style.fontSize).toBe(20);

    const mid = interpolateElementState(cmpLabel, cascaded, 0.5) as any;
    expect(mid.style.fontSize).toBe(18);

    const unlinked = writeElementStatePatch(cmpLabel, "hover", (cur) => {
      const next = { ...cur };
      delete (next as any).textStyleId;
      return next;
    }) as any;
    expect(unlinked.hover.textStyleId).toBeNull();
    const resolvedUnlinked = resolveRuntimeElementState(unlinked, "hover") as any;
    expect(resolvedUnlinked.textStyleId).toBeUndefined();

    // Instance cloned children appear in collectRuntimeStateMap and trigger instance shallow-clone on runtime state change
    const runtimeMap = collectRuntimeStateMap(els, document);
    expect(runtimeMap.get("inst_btn_cmp_label")).toBeDefined();
    expect((runtimeMap.get("inst_btn_cmp_label") as any).followParentState).toBe(true);
    const updatedInstTree = applyRuntimeElementStates(els, {}, { inst_btn_cmp_label: "hover" }, new Set(), document);
    expect(updatedInstTree[1]).not.toBe(els[1]);
  });

  it("supports visual offset, scale, and shape geometry overrides in element states", () => {
    const { document, repairs } = normalizeDesignDocument(
      makeDoc([
        {
          id: "p1",
          name: "Page 1",
          canvas: { width: 800, height: 600, unit: "px" },
          children: [
            {
              id: "ring",
              type: "ellipse",
              x: 40,
              y: 40,
              width: 80,
              height: 80,
              fills: [{ type: "solid", color: "#3366FF" }],
              sweep: 180,
              innerRadius: 0.5,
              hover: { offsetX: 4, offsetY: -2, scaleX: 1.1, scaleY: 1.1, sweep: 360 }
            }
          ]
        }
      ])
    );
    expect(repairs.filter((r) => r.kind !== "canvas")).toEqual([]);
    const ring = getActivePage(document).children[0] as any;
    const hovered = resolveRuntimeElementState(ring, "hover") as any;
    expect(hovered.offsetX).toBe(4);
    expect(hovered.offsetY).toBe(-2);
    expect(hovered.scaleX).toBe(1.1);
    expect(hovered.sweep).toBe(360);

    const mid = interpolateElementState(ring, hovered, 0.5) as any;
    expect(mid.offsetX).toBeCloseTo(2, 3);
    expect(mid.offsetY).toBeCloseTo(-1, 3);
    expect(mid.scaleX).toBeCloseTo(1.05, 3);
    expect(mid.sweep).toBeCloseTo(270, 3);

    const svgT = elementTransform(hovered, 80, 80);
    expect(svgT).toContain("translate(84, 78)");
    expect(svgT).toContain("scale(1.1, 1.1)");

    const reverted = writeElementStatePatch(ring, "hover", (cur) => ({
      ...cur,
      offsetX: 0,
      scaleX: 1,
      scaleY: 1
    })) as any;
    expect(reverted.hover.offsetX).toBeUndefined();
    expect(reverted.hover.scaleX).toBeUndefined();
  });
});

describe("one ending action per trigger", () => {
  const item = (over: Partial<Interaction> = {}): Interaction => ({ action: "back", ...over });

  it("offers a trigger that does not end the flow yet", () => {
    expect(nextTerminalFreeTrigger([])).toBe("click");
    expect(nextTerminalFreeTrigger([item()])).toBe("drag");
    expect(nextTerminalFreeTrigger([item({ action: "change-to" })])).toBe("click");
    expect(
      nextTerminalFreeTrigger([item({ action: "scroll-to" }), item({ trigger: "click" })])
    ).toBe("drag");
  });

  it("counts only ending actions, so side effects leave the trigger available", () => {
    const taken = interactionTriggersWithTerminal([
      item({ action: "change-to" }),
      item({ trigger: "hover" }),
      item({ trigger: "delay", action: "scroll-to" })
    ]);
    expect([...taken]).toEqual(["hover"]);
  });

  it("returns null once every trigger ends the flow", () => {
    const all = INTERACTION_TRIGGERS.map((trigger) => item({ trigger }));
    expect(nextTerminalFreeTrigger(all)).toBeNull();
  });
});

describe("element states on an instance", () => {
  const makeInstanceDoc = () =>
    normalizeDesignDocument(
      makeDoc([
        {
          id: "p1",
          name: "Page 1",
          canvas: { width: 800, height: 600, unit: "px" },
          children: [
            {
              id: "cmp_card",
              type: "component",
              x: 0,
              y: 0,
              width: 120,
              height: 80,
              borderRadius: 12,
              cornerSmoothing: 0.6,
              children: []
            },
            {
              id: "inst_card",
              type: "instance",
              componentId: "cmp_card",
              x: 200,
              y: 20,
              width: 120,
              height: 80
            }
          ]
        }
      ])
    ).document;

  it("reads the smoothing the instance inherits rather than nothing", () => {
    const document = makeInstanceDoc();
    const inst = getActivePage(document).children[1];
    expect((resolveInspectorElement(inst, "default", document) as any).cornerSmoothing).toBe(0.6);
  });

  it("keeps the master's smoothing as the base, so re-entering it drops the patch", () => {
    const document = makeInstanceDoc();
    const inst = getActivePage(document).children[1];
    const master = findMasterComponent(document, "cmp_card");

    const unchanged = writeElementStatePatch(
      inst,
      "hover",
      (cur) => ({ ...cur, cornerSmoothing: 0.6 }),
      master
    ) as any;
    expect(unchanged.hover).toBeUndefined();

    const changed = writeElementStatePatch(
      inst,
      "hover",
      (cur) => ({ ...cur, cornerSmoothing: 0.2 }),
      master
    ) as any;
    expect(changed.hover.cornerSmoothing).toBe(0.2);
  });
});

describe("elliptical corner radius in element states", () => {
  const makeRadiusDoc = () =>
    normalizeDesignDocument(
      makeDoc([
        {
          id: "p1",
          name: "Page 1",
          canvas: { width: 800, height: 600, unit: "px" },
          children: [
            {
              id: "box",
              type: "rect",
              x: 0,
              y: 0,
              width: 100,
              height: 100,
              borderRadius: 10,
              hover: { borderRadiusY: 20 },
              pressed: { borderRadius: "10px 10px 10px 10px / 30px 30px 30px 30px" }
            },
            {
              id: "cmp_card",
              type: "component",
              x: 0,
              y: 200,
              width: 120,
              height: 80,
              borderRadius: "12px / 18px",
              children: []
            },
            {
              id: "inst_card",
              type: "instance",
              componentId: "cmp_card",
              x: 200,
              y: 20,
              width: 120,
              height: 80
            }
          ]
        }
      ])
    ).document;

  it("keeps the Y radius a state declares, in both spellings", () => {
    const box = getActivePage(makeRadiusDoc()).children[0] as any;
    expect(box.hover.borderRadiusY).toBe(20);
    expect(box.pressed.borderRadiusY).toBe(30);
  });

  it("draws the elliptical corner, not just stores it", () => {
    const box = getActivePage(makeRadiusDoc()).children[0];
    const hovered = resolveRuntimeElementState(box, "hover") as any;
    expect(hovered.borderRadiusY).toBe(20);
    expect(hovered.sizing).toBeUndefined();
    expect(rectToPathData(hovered)).not.toBe(rectToPathData(box as any));
    expect(rectToPathData(hovered)).toContain("A 10 20");
  });

  it("keeps no patch when the value is the one the element already has", () => {
    const box = getActivePage(makeRadiusDoc()).children[0] as any;
    const withBase: any = { ...box, borderRadiusY: 20 };

    const same = writeElementStatePatch(withBase, "pressed", (cur) => ({
      ...cur,
      borderRadiusY: 20
    })) as any;
    expect(same.pressed?.borderRadiusY).toBeUndefined();

    const changed = writeElementStatePatch(withBase, "pressed", (cur) => ({
      ...cur,
      borderRadiusY: 24
    })) as any;
    expect(changed.pressed.borderRadiusY).toBe(24);
  });

  it("travels between two elliptical frames instead of jumping", () => {
    const box = getActivePage(makeRadiusDoc()).children[0] as any;
    const hovered = resolveRuntimeElementState(box, "hover") as any;
    const round: any = { ...box, borderRadiusY: 40 };

    expect((interpolateElementState(round, hovered, 0.5) as any).borderRadiusY).toBe(30);
    expect((interpolateElementState(round, hovered, 1) as any).borderRadiusY).toBe(20);

    const circular: any = { ...box };
    expect((interpolateElementState(circular, hovered, 0.5) as any).borderRadiusY).toBe(20);
  });

  it("reads and compares the radius an instance inherits from its master", () => {
    const document = makeRadiusDoc();
    const inst = getActivePage(document).children[2];
    const master = findMasterComponent(document, "cmp_card");

    expect((resolveInspectorElement(inst, "default", document) as any).borderRadiusY).toBe(18);

    const same = writeElementStatePatch(
      inst,
      "hover",
      (cur) => ({ ...cur, borderRadiusY: 18 }),
      master
    ) as any;
    expect(same.hover).toBeUndefined();

    const changed = writeElementStatePatch(
      inst,
      "hover",
      (cur) => ({ ...cur, borderRadiusY: 24 }),
      master
    ) as any;
    expect(changed.hover.borderRadiusY).toBe(24);
  });
});
