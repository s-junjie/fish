import { describe, it, expect, afterEach } from "vitest";
import { drawTiltedCanvas } from "../src/core/engine/canvas2d-tilt";
import { compileRenderScene } from "../src/core/engine/scene-graph";
import { applyRuntimeNodeState, applyRuntimeElementStates } from "../src/core/prototype/element-states";
import { slideStartOffset } from "../src/ui/hooks/canvas-gestures/drag-apply";
import type { DesignDocument, DesignElement, TextElement } from "../src/core/dsl/types";

describe("engine audit regressions", () => {
  const origDocument = (globalThis as { document?: unknown }).document;

  afterEach(() => {
    if (origDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = origDocument;
    }
  });

  it("resets transform to identity before clipping triangles in drawTiltedCanvas", () => {
    const ops: Array<{ op: string; args: unknown[] }> = [];
    const ctx = {
      save: () => ops.push({ op: "save", args: [] }),
      restore: () => ops.push({ op: "restore", args: [] }),
      setTransform: (...args: unknown[]) => ops.push({ op: "setTransform", args }),
      beginPath: () => ops.push({ op: "beginPath", args: [] }),
      moveTo: (...args: unknown[]) => ops.push({ op: "moveTo", args }),
      lineTo: (...args: unknown[]) => ops.push({ op: "lineTo", args }),
      closePath: () => ops.push({ op: "closePath", args: [] }),
      clip: () => ops.push({ op: "clip", args: [] }),
      drawImage: (...args: unknown[]) => ops.push({ op: "drawImage", args })
    };

    const ok = drawTiltedCanvas(
      ctx as unknown as CanvasRenderingContext2D,
      {} as HTMLCanvasElement,
      100,
      100,
      0,
      0,
      100,
      100,
      100,
      100,
      { a: 1, b: 0, c: 0, d: 1, e: 50, f: 50 },
      0,
      0,
      2,
      { rotateX: 20, rotateY: -15, perspective: 800 }
    );

    expect(ok).toBe(true);
    expect(ops[0]).toEqual({ op: "save", args: [] });
    expect(ops[1]).toEqual({ op: "setTransform", args: [1, 0, 0, 1, 0, 0] });
    const firstClipIdx = ops.findIndex((o) => o.op === "clip");
    expect(firstClipIdx).toBeGreaterThan(1);
    expect(ops[ops.length - 1]).toEqual({ op: "restore", args: [] });
  });

  it("computes slideStartOffset via geometry helper without #guide_path DOM node", () => {
    (globalThis as { document?: unknown }).document = {
      getElementById: () => null,
      createElementNS: () => ({
        setAttribute: () => {},
        getTotalLength: () => 200,
        getPointAtLength: (len: number) => ({ x: len, y: 0 })
      })
    };

    const pathEl: DesignElement = {
      id: "arc_1",
      type: "path",
      name: "Arc",
      x: 100,
      y: 100,
      width: 200,
      height: 10,
      d: "M 0 0 L 200 0",
      fills: [],
      strokes: []
    };
    const textEl: TextElement = {
      id: "txt_on_path",
      type: "text",
      name: "Curved",
      x: 100,
      y: 100,
      width: 100,
      height: 24,
      content: "Hello",
      style: { fontFamily: "Inter", fontSize: 16 },
      onPath: { pathId: "arc_1", startOffset: 10 }
    };

    const next = slideStartOffset(10, 40, 0, textEl, [pathEl, textEl]);
    expect(next).toBe(30);
  });

  it("applies runtime hover state to cloned instance children in compileRenderScene", () => {
    const doc: DesignDocument = {
      id: "doc_1",
      name: "Test",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      version: "1.0",
      activePageId: "p1",
      canvas: { width: 800, height: 600, background: { type: "solid", color: "#ffffff" }, unit: "px" },
      pages: [
        {
          id: "p1",
          name: "Page 1",
          canvas: { width: 800, height: 600, background: { type: "solid", color: "#ffffff" }, unit: "px" },
          children: [
            {
              id: "cmp_follow_btn",
              type: "component",
              name: "Button",
              x: 0,
              y: 0,
              width: 160,
              height: 48,
              fills: [{ type: "solid", color: "#eeeeee" }],
              hover: { fills: [{ type: "solid", color: "#111111" }] },
              children: [
                {
                  id: "cmp_follow_txt",
                  type: "text",
                  name: "Label",
                  x: 20,
                  y: 12,
                  width: 120,
                  height: 24,
                  content: "Hover me",
                  style: { fontFamily: "Inter", fontSize: 16 },
                  fills: [{ type: "solid", color: "#111111" }],
                  followParentState: true,
                  hover: { fills: [{ type: "solid", color: "#ffffff" }] }
                }
              ]
            },
            {
              id: "inst_follow_btn",
              type: "instance",
              name: "Button Instance",
              componentId: "cmp_follow_btn",
              x: 240,
              y: 40,
              width: 160,
              height: 48
            }
          ]
        }
      ]
    };

    const settledModes = {
      inst_follow_btn: "hover" as const,
      inst_follow_btn_cmp_follow_txt: "hover" as const
    };
    const hoveredIds = new Set(["inst_follow_btn", "inst_follow_btn_cmp_follow_txt"]);
    const elements = applyRuntimeElementStates(
      doc.pages[0].children,
      {},
      settledModes,
      hoveredIds,
      doc
    );
    const scene = compileRenderScene(doc, elements, {
      applyNodeState: (el) => applyRuntimeNodeState(el, {}, settledModes, hoveredIds, doc)
    });

    const btnNode = scene.byId.get("inst_follow_btn");
    const txtNode = scene.byId.get("inst_follow_btn_cmp_follow_txt");
    expect(btnNode).toBeDefined();
    expect(txtNode).toBeDefined();
    expect(btnNode!.fills[0]).toMatchObject({ type: "solid", color: "#111111" });
    expect(txtNode!.fills[0]).toMatchObject({ type: "solid", color: "#ffffff" });
  });
});
