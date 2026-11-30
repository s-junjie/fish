import { describe, expect, it } from "vitest";
import { hasStateOverride, masterOf, stateOverrideKeys } from "../src/ui/inspector/state-overrides";
import { elementHasStateOverrides, writeElementStatePatch } from "../src/core/prototype/element-states";
import { bindFillStyle, removeStyleFromDoc, updateStyleInDoc } from "../src/core/interactions/style-ops";
import versions from "../src/core/dsl/versions.json";
import type { DesignDocument, PaintStyle } from "../src/core/dsl/types";

const makeDoc = (children: Record<string, unknown>[]) =>
  ({
    version: versions.current,
    pages: [{ id: "p1", name: "Page 1", children }],
    activePageId: "p1"
  }) as unknown as DesignDocument;

const box = (extra: Record<string, unknown>) => ({
  id: "box",
  type: "rect",
  name: "Box",
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  ...extra
});

const card = (extra: Record<string, unknown> = {}) => ({
  id: "c1",
  type: "component",
  name: "Card",
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  children: [],
  ...extra
});

const instance = (extra: Record<string, unknown> = {}) => ({
  id: "i1",
  type: "instance",
  name: "Card",
  componentId: "c1",
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  ...extra
});

describe("stateOverrideKeys", () => {
  it("reports the fields the element's own state patches", () => {
    const el = box({ hover: { opacity: 0.5, sweep: 180 } }) as never;
    const keys = stateOverrideKeys([el], "hover");
    expect(hasStateOverride(keys, "appearance")).toBe(true);
    expect(hasStateOverride(keys, "shape")).toBe(true);
    expect(hasStateOverride(keys, "transform")).toBe(false);
    expect(hasStateOverride(keys, "fills")).toBe(false);
  });

  it("reads the shape group from the keys a shape actually stores", () => {
    const keys = stateOverrideKeys([box({ pressed: { startAngle: 45, points: 6 } }) as never], "pressed");
    expect(hasStateOverride(keys, "shape")).toBe(true);
  });

  it("includes the states the master declares, so the dot agrees with the state chip", () => {
    const doc = makeDoc([card({ hover: { rotation: 12, fills: [] } }), instance()]);
    const el = doc.pages[0].children[1];

    expect(elementHasStateOverrides(el, "hover", masterOf(doc, el))).toBe(true);

    const bare = stateOverrideKeys([el], "hover");
    expect(bare.size).toBe(0);

    const withMaster = stateOverrideKeys([el], "hover", doc);
    expect(withMaster.has("rotation")).toBe(true);
    expect(hasStateOverride(withMaster, "transform")).toBe(true);
  });

  it("resolves each selected element's own master, not just the primary's", () => {
    const doc = makeDoc([
      card({ hover: { rotation: 12 } }),
      card({ id: "c2", width: 40, height: 40, hover: { effects: [] } }),
      instance(),
      instance({ id: "i2", componentId: "c2" })
    ]);
    const keys = stateOverrideKeys([doc.pages[0].children[2], doc.pages[0].children[3]], "hover", doc);
    expect(hasStateOverride(keys, "transform")).toBe(true);
    expect(hasStateOverride(keys, "effects")).toBe(true);
  });
});

describe("masterOf", () => {
  it("answers for instances only", () => {
    const doc = makeDoc([card(), instance(), box({})]);
    expect(masterOf(doc, doc.pages[0].children[1])?.id).toBe("c1");
    expect(masterOf(doc, doc.pages[0].children[0])).toBeNull();
    expect(masterOf(doc, doc.pages[0].children[2])).toBeNull();
  });

  it("is null for an instance whose master is gone", () => {
    const doc = makeDoc([instance({ componentId: "missing" })]);
    expect(masterOf(doc, doc.pages[0].children[0])).toBeNull();
  });
});

describe("state style bindings", () => {
  it("isolates bound style to hover state and syncs/unbinds without touching default", () => {
    const style: PaintStyle = {
      id: "st_hover_red",
      name: "Hover Red",
      styleType: "paint",
      paints: [{ type: "solid", color: "#FF0000" }]
    };
    const base = box({ fills: [{ type: "solid", color: "#3366FF" }] });
    const withHoverStyle = writeElementStatePatch(base as never, "hover", (cur) => bindFillStyle(cur, style));

    expect((withHoverStyle as { fillStyleId?: string }).fillStyleId).toBeUndefined();
    expect(withHoverStyle.fills).toEqual([{ type: "solid", color: "#3366FF" }]);
    expect((withHoverStyle as { hover?: { fillStyleId?: string; fills?: unknown[] } }).hover?.fillStyleId).toBe("st_hover_red");
    expect((withHoverStyle as { hover?: { fills?: unknown[] } }).hover?.fills).toEqual([{ type: "solid", color: "#FF0000" }]);

    const doc: DesignDocument = {
      ...(makeDoc([withHoverStyle as unknown as Record<string, unknown>]) as DesignDocument),
      styles: [style]
    };
    const updatedDoc = updateStyleInDoc(doc, { ...style, paints: [{ type: "solid", color: "#00AA55" }] });
    const updatedEl = updatedDoc.pages[0].children[0] as unknown as {
      fills: unknown[];
      hover?: { fills?: unknown[]; fillStyleId?: string };
    };
    expect(updatedEl.fills).toEqual([{ type: "solid", color: "#3366FF" }]);
    expect(updatedEl.hover?.fills).toEqual([{ type: "solid", color: "#00AA55" }]);

    const removedDoc = removeStyleFromDoc(updatedDoc, "st_hover_red");
    const removedEl = removedDoc.pages[0].children[0] as unknown as {
      fills: unknown[];
      hover?: { fills?: unknown[]; fillStyleId?: string | null };
    };
    expect(removedEl.fills).toEqual([{ type: "solid", color: "#3366FF" }]);
    expect(removedEl.hover?.fillStyleId).toBeUndefined();
    expect(removedEl.hover?.fills).toEqual([{ type: "solid", color: "#00AA55" }]);
  });
});
