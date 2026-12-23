import { describe, it, expect } from "vitest";
import { compileRenderScene, diffSceneDirtyRects } from "../src/core/engine/scene-graph";
import { clearHeldMasters, holdMaster } from "../src/core/interactions/detached-masters";
import type { ComponentElement, DesignDocument } from "../src/core/dsl/types";

function makeDocWithLargeAssetAndInstance(uriByteLen: number, uriSeed = "A"): DesignDocument {
  const largeUri = "data:image/png;base64," + uriSeed.repeat(uriByteLen);
  return {
    version: "1.0",
    id: "doc_perf",
    name: "Perf Test",
    activePageId: "p1",
    canvas: { width: 1200, height: 800 },
    assets: [{ id: "img1", name: "huge", uri: largeUri, width: 1000, height: 1000 }],
    pages: [
      {
        id: "p1",
        name: "Page 1",
        canvas: { width: 1200, height: 800 },
        children: [
          {
            id: "comp1",
            type: "component",
            name: "Card",
            x: 0,
            y: 0,
            width: 200,
            height: 200,
            fills: [{ type: "solid", color: "#ffffff" }],
            children: [
              {
                id: "comp1_img",
                type: "rect",
                name: "Photo",
                x: 10,
                y: 10,
                width: 180,
                height: 120,
                fills: [{ type: "image", assetId: "img1", fit: "cover" }]
              },
              {
                id: "comp1_txt",
                type: "text",
                name: "Label",
                x: 10,
                y: 140,
                width: 180,
                height: 30,
                content: "Hello",
                style: { fontSize: 16, fontFamily: "Inter" },
                fills: [{ type: "solid", color: "#111111" }]
              }
            ]
          },
          ...Array.from({ length: 10 }, (_, i) => ({
            id: `inst_${i}`,
            type: "instance" as const,
            name: `Card ${i}`,
            componentId: "comp1",
            x: 240 + i * 220,
            y: 0,
            width: 200,
            height: 200
          }))
        ]
      }
    ]
  } as unknown as DesignDocument;
}

describe("scene-graph memory and dirty-rect stability", () => {
  it("keeps contentSig compact when large base64 assets are referenced by many nodes", () => {
    const doc = makeDocWithLargeAssetAndInstance(200_000, "A");
    const scene = compileRenderScene(doc, doc.pages[0].children);
    const totalSigChars = scene.nodes.reduce((sum, n) => sum + n.contentSig.length, 0);
    expect(totalSigChars).toBeLessThan(50_000);

    const doc2 = makeDocWithLargeAssetAndInstance(200_000, "B");
    const scene2 = compileRenderScene(doc2, doc2.pages[0].children);
    const dirty = diffSceneDirtyRects(scene, scene2);
    expect(dirty).not.toBeNull();
    expect(dirty!.length).toBeGreaterThan(0);
  });

  it("produces zero dirty rects when recompiling unchanged component instances", () => {
    const doc = makeDocWithLargeAssetAndInstance(1024, "A");
    const scene1 = compileRenderScene(doc, doc.pages[0].children);
    const scene2 = compileRenderScene(doc, doc.pages[0].children);
    const dirty = diffSceneDirtyRects(scene1, scene2);
    expect(dirty).toEqual([]);
  });

  it("reuses unchanged root subtrees on single-node edit and produces exact dirty rects", () => {
    const frames = Array.from({ length: 55 }, (_, f) => ({
      id: `frame_${f}`,
      type: "frame" as const,
      name: `Frame ${f}`,
      x: (f % 10) * 1400,
      y: Math.floor(f / 10) * 600,
      width: 1200,
      height: 440,
      overflow: "hidden" as const,
      fills: [{ type: "solid" as const, color: "#ffffff" }],
      children: Array.from({ length: 200 }, (_, c) => ({
        id: `rect_${f}_${c}`,
        type: "rect" as const,
        name: `R ${c}`,
        x: (c % 20) * 58 + 10,
        y: Math.floor(c / 20) * 40 + 10,
        width: 48,
        height: 28,
        fills: [{ type: "solid" as const, color: "#3b82f6" }]
      }))
    }));
    const doc1 = {
      version: "1.0",
      id: "doc_inc",
      name: "Incremental Test",
      activePageId: "p1",
      canvas: { width: 1400, height: 900 },
      assets: [],
      pages: [{ id: "p1", name: "Page 1", canvas: { width: 1400, height: 900 }, children: frames }]
    } as unknown as DesignDocument;

    const scene1 = compileRenderScene(doc1, doc1.pages[0].children);
    expect(scene1.nodes.length).toBe(55 * 201);

    const editedFrames = frames.slice();
    const targetFrame = editedFrames[10];
    const editedChildren = targetFrame.children.slice();
    editedChildren[5] = { ...editedChildren[5], x: editedChildren[5].x + 25 };
    editedFrames[10] = { ...targetFrame, children: editedChildren };

    const doc2 = {
      ...doc1,
      pages: [{ ...doc1.pages[0], children: editedFrames }]
    } as unknown as DesignDocument;

    const scene2 = compileRenderScene(doc2, doc2.pages[0].children);
    expect(scene2.nodes.length).toBe(scene1.nodes.length);

    expect(scene2.byId.get("frame_0")).toBe(scene1.byId.get("frame_0"));
    expect(scene2.byId.get("rect_0_10")).toBe(scene1.byId.get("rect_0_10"));
    expect(scene2.byId.get("frame_10")).not.toBe(scene1.byId.get("frame_10"));

    const dirty = diffSceneDirtyRects(scene1, scene2);
    expect(dirty).not.toBeNull();
    expect(dirty!.length).toBe(2);
    for (const r of dirty!) {
      expect(r.minY).toBeGreaterThanOrEqual(600);
      expect(r.maxY).toBeLessThanOrEqual(660);
    }

    const hits = scene2.spatial.queryRect(0, 0, 1200, 440).sort((a, b) => a - b);
    const brute: number[] = [];
    for (let i = 0; i < scene2.nodes.length; i++) {
      const n = scene2.nodes[i];
      if (n.paintMaxX >= 0 && n.paintMinX <= 1200 && n.paintMaxY >= 0 && n.paintMinY <= 440) {
        brute.push(i);
      }
    }
    expect(hits).toEqual(brute);
  });

  it("dirties only the toggled child when visibility changes without invalidating ancestors or later siblings", () => {
    const makeStage = (circleVisible: boolean) =>
      ({
        version: "1.0",
        id: "doc_vis",
        name: "Visibility Test",
        activePageId: "p1",
        canvas: { width: 1200, height: 900 },
        assets: [],
        pages: [
          {
            id: "p1",
            name: "Page 1",
            canvas: { width: 1200, height: 900 },
            children: [
              {
                id: "stage",
                type: "frame",
                name: "stage",
                x: 0,
                y: 0,
                width: 1200,
                height: 900,
                children: [
                  {
                    id: "bg",
                    type: "rect",
                    name: "bg",
                    x: 0,
                    y: 0,
                    width: 1200,
                    height: 900,
                    fills: [{ type: "solid", color: "#0b0d12" }]
                  },
                  {
                    id: "gauge",
                    type: "frame",
                    name: "svg.gauge",
                    x: 0,
                    y: 0,
                    width: 1200,
                    height: 900,
                    children: [
                      {
                        id: "circle",
                        type: "ellipse",
                        name: "circle",
                        x: 360,
                        y: 210,
                        width: 480,
                        height: 480,
                        visible: circleVisible,
                        fills: [{ type: "solid", color: "#000000" }]
                      },
                      {
                        id: "arc",
                        type: "path",
                        name: "arc",
                        x: 200,
                        y: 100,
                        width: 600,
                        height: 600,
                        d: "M 0 300 A 300 300 0 0 1 600 300",
                        strokes: [{ color: "#ffffff", width: 2 }]
                      }
                    ]
                  },
                  {
                    id: "readout",
                    type: "text",
                    name: "38",
                    x: 500,
                    y: 380,
                    width: 200,
                    height: 120,
                    content: "38",
                    style: { fontSize: 96, fontFamily: "Inter" },
                    fills: [{ type: "solid", color: "#ffffff" }]
                  }
                ]
              }
            ]
          }
        ]
      }) as unknown as DesignDocument;

    const docVisible = makeStage(true);
    const docHidden = makeStage(false);
    const sceneVisible = compileRenderScene(docVisible, docVisible.pages[0].children);
    const sceneHidden = compileRenderScene(docHidden, docHidden.pages[0].children);

    const hideDirty = diffSceneDirtyRects(sceneVisible, sceneHidden);
    expect(hideDirty).not.toBeNull();
    expect(hideDirty!.length).toBe(1);
    expect(hideDirty![0].minX).toBeGreaterThanOrEqual(350);
    expect(hideDirty![0].maxX).toBeLessThanOrEqual(850);
    expect(hideDirty![0].minY).toBeGreaterThanOrEqual(200);
    expect(hideDirty![0].maxY).toBeLessThanOrEqual(700);

    const showDirty = diffSceneDirtyRects(sceneHidden, sceneVisible);
    expect(showDirty).not.toBeNull();
    expect(showDirty!.length).toBe(1);
    expect(showDirty![0].minX).toBeGreaterThanOrEqual(350);
    expect(showDirty![0].maxX).toBeLessThanOrEqual(850);
  });

  it("dirties reordered siblings when z-order changes", () => {
    const makeDoc = (order: [string, string, string]) => {
      const items: Record<
        string,
        {
          id: string;
          type: "rect";
          name: string;
          x: number;
          y: number;
          width: number;
          height: number;
          fills: { type: "solid"; color: string }[];
        }
      > = {
        a: { id: "a", type: "rect", name: "A", x: 10, y: 10, width: 100, height: 100, fills: [{ type: "solid", color: "#f00" }] },
        b: { id: "b", type: "rect", name: "B", x: 50, y: 50, width: 100, height: 100, fills: [{ type: "solid", color: "#0f0" }] },
        c: { id: "c", type: "rect", name: "C", x: 90, y: 90, width: 100, height: 100, fills: [{ type: "solid", color: "#00f" }] }
      };
      return {
        version: "1.0",
        id: "doc_zorder",
        name: "ZOrder Test",
        activePageId: "p1",
        canvas: { width: 400, height: 400 },
        assets: [],
        pages: [{ id: "p1", name: "P1", canvas: { width: 400, height: 400 }, children: order.map((k) => items[k]) }]
      } as unknown as DesignDocument;
    };

    const d1 = makeDoc(["a", "b", "c"]);
    const d2 = makeDoc(["c", "a", "b"]);
    const s1 = compileRenderScene(d1, d1.pages[0].children);
    const s2 = compileRenderScene(d2, d2.pages[0].children);
    const dirty = diffSceneDirtyRects(s1, s2);
    expect(dirty).not.toBeNull();
    expect(dirty!.length).toBeGreaterThanOrEqual(2);
  });

  it("invalidates cached instance subtrees when heldMaster changes", () => {
    clearHeldMasters();
    const inst = {
      id: "detached_inst",
      type: "instance" as const,
      name: "Detached",
      componentId: "held_comp_1",
      x: 0,
      y: 0,
      width: 100,
      height: 100
    };
    const doc = {
      version: "1.0",
      id: "doc_held",
      name: "Held Test",
      activePageId: "p1",
      canvas: { width: 800, height: 600 },
      assets: [],
      pages: [{ id: "p1", name: "P1", canvas: { width: 800, height: 600 }, children: [inst] }]
    } as unknown as DesignDocument;

    const s1 = compileRenderScene(doc, doc.pages[0].children);
    expect(s1.byId.get("detached_inst")?.isMissingMaster).toBe(true);

    holdMaster({
      id: "held_comp_1",
      type: "component",
      name: "HeldMaster",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      fills: [{ type: "solid", color: "#ff0000" }],
      children: []
    } as unknown as ComponentElement);

    const s2 = compileRenderScene(doc, doc.pages[0].children);
    expect(s2.byId.get("detached_inst")?.isMissingMaster).toBe(false);
    clearHeldMasters();
  });
});
