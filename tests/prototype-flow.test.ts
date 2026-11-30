import { describe, it, expect } from "vitest";
import { collectFlowEdges, routeFlow } from "../src/core/prototype/flow";
import versions from "../src/core/dsl/versions.json";

const makeDoc = (children: Record<string, unknown>[]) =>
  ({
    version: versions.current,
    pages: [{ id: "p1", name: "Page 1", children }],
    activePageId: "p1"
  }) as never;

const frame = (id: string, x: number, y: number, width = 500, height = 400, extra: Record<string, unknown> = {}) => ({
  id,
  type: "frame",
  name: id,
  x,
  y,
  width,
  height,
  ...extra
});

const button = (interactions: Record<string, unknown>[], extra: Record<string, unknown> = {}) => ({
  id: "btn",
  type: "rect",
  name: "Btn",
  x: 40,
  y: 40,
  width: 160,
  height: 60,
  interactions,
  ...extra
});

const item = { id: "item", type: "rect", name: "Item", x: 10, y: 200, width: 200, height: 80 };

const doc = () =>
  makeDoc([
    frame("f1", 0, 0, 500, 400, { children: [button([
      { trigger: "click", action: "navigate", frame: "f2" },
      { trigger: "click", action: "open-overlay", frame: "ov" },
      { trigger: "click", action: "scroll-to", target: "item" }
    ]), item] }),
    frame("f2", 700, 0),
    frame("ov", 300, 600, 320, 200)
  ]);

describe("collectFlowEdges", () => {
  it("draws one edge per interaction that has a target box", () => {
    const edges = collectFlowEdges(doc());
    expect(edges.map((e) => `${e.action}:${e.to!.x},${e.to!.y}`).sort()).toEqual([
      "navigate:700,0",
      "open-overlay:300,600",
      "scroll-to:10,200"
    ]);
    const navigate = edges.find((e) => e.action === "navigate")!;
    expect(navigate.sourceId).toBe("btn");
    expect(navigate.from).toEqual({ x: 40, y: 40, width: 160, height: 60 });
    expect(navigate.trigger).toBe("click");
    expect(edges.find((e) => e.action === "open-overlay")!.index).toBe(1);
    expect(edges.find((e) => e.action === "scroll-to")!.index).toBe(2);
  });

  it("keeps a targetless back edge so it can be drawn as a badge", () => {
    const back = makeDoc([
      frame("f1", 0, 0, 500, 400, {
        children: [button([{ trigger: "click", action: "back" }])]
      })
    ]);
    const edges = collectFlowEdges(back);
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ action: "back", to: null, sourceId: "btn" });
  });

  it("narrows the sources to the given ids", () => {
    expect(collectFlowEdges(doc(), new Set(["f1"]))).toEqual([]);
    expect(collectFlowEdges(doc(), new Set(["btn"]))).toHaveLength(3);
  });

  it("skips hidden sources and their subtrees", () => {
    const hidden = makeDoc([
      frame("f1", 0, 0, 500, 400, {
        children: [button([{ trigger: "click", action: "navigate", frame: "f2" }], { visible: false })]
      }),
      frame("f2", 700, 0)
    ]);
    expect(collectFlowEdges(hidden)).toEqual([]);
  });

  it("collapses duplicate destinations from one source into a single edge", () => {
    const duplicate = makeDoc([
      frame("f1", 0, 0, 500, 400, {
        children: [
          button([
            { trigger: "click", action: "navigate", frame: "f2" },
            { trigger: "hover", action: "navigate", frame: "f2" },
            { trigger: "delay", delayMs: 400, action: "navigate", frame: "f2" }
          ])
        ]
      }),
      frame("f2", 700, 0)
    ]);
    expect(collectFlowEdges(duplicate)).toHaveLength(1);
  });

  it("leaves actions with no box to point at alone", () => {
    const targetless = makeDoc([
      frame("f1", 0, 0, 500, 400, {
        children: [
          button([
            { trigger: "click", action: "close-overlay" },
            { trigger: "hover", action: "url", url: "https://example.com" },
            { trigger: "drag", action: "change-to", variant: { State: "Active" } }
          ])
        ]
      })
    ]);
    expect(collectFlowEdges(targetless)).toEqual([]);
  });
});

describe("routeFlow", () => {
  it("leaves the right edge and enters the left one when the boxes sit side by side", () => {
    const route = routeFlow(
      { x: 0, y: 0, width: 100, height: 100 },
      { x: 300, y: 0, width: 100, height: 100 }
    );
    expect([route.x1, route.y1, route.x2, route.y2]).toEqual([100, 50, 300, 50]);
  });

  it("leaves the bottom edge and enters the top one when one box is below the other", () => {
    const route = routeFlow(
      { x: 0, y: 0, width: 100, height: 100 },
      { x: 0, y: 300, width: 100, height: 100 }
    );
    expect([route.x1, route.y1, route.x2, route.y2]).toEqual([50, 100, 50, 300]);
  });

  it("mirrors both sides when the target is above and to the left", () => {
    const route = routeFlow(
      { x: 300, y: 300, width: 100, height: 100 },
      { x: 0, y: 200, width: 100, height: 300 }
    );
    expect(route.x1).toBe(300);
    expect(route.x2).toBe(100);
  });
});
