import { describe, it, expect } from "vitest";
import {
  computeRelativeOffset,
  resolveActivePageElementBounds,
  resolveCommentCanvasPoint,
  resolveElementWorldBox,
  canvasToViewportPoint
} from "../src/core/comments/anchor";
import { normalizeDesignDocument } from "../src/core/dsl/normalize";
import { resolveInstanceSelection } from "../src/core/interactions/instance-resolve";

describe("comments anchor calculations", () => {
  it("computes normalized relative offsets clamped to [0, 1]", () => {
    const bounds = { x: 100, y: 200, width: 300, height: 100 };
    expect(computeRelativeOffset({ x: 250, y: 250 }, bounds)).toEqual({ u: 0.5, v: 0.5 });
    expect(computeRelativeOffset({ x: 50, y: 150 }, bounds)).toEqual({ u: 0, v: 0 });
    expect(computeRelativeOffset({ x: 500, y: 400 }, bounds)).toEqual({ u: 1, v: 1 });
  });

  it("resolves canvas point when target element moves or resizes", () => {
    const target = {
      elementId: "card_1",
      relativeOffset: { u: 0.5, v: 1.0 }, // Bottom center
      canvasPoint: { x: 50, y: 50 }
    };

    // First position: x: 100, y: 100, width: 200, height: 80
    const point1 = resolveCommentCanvasPoint(target, (id) =>
      id === "card_1" ? { x: 100, y: 100, width: 200, height: 80 } : undefined
    );
    expect(point1).toEqual({ x: 200, y: 180, isOrphan: false });

    // Moved & resized by Auto-Layout: x: 300, y: 400, width: 400, height: 120
    const point2 = resolveCommentCanvasPoint(target, (id) =>
      id === "card_1" ? { x: 300, y: 400, width: 400, height: 120 } : undefined
    );
    expect(point2).toEqual({ x: 500, y: 520, isOrphan: false });
  });

  it("falls back to canvasPoint with isOrphan: true when element is deleted", () => {
    const target = {
      elementId: "deleted_btn",
      relativeOffset: { u: 0.5, v: 0.5 },
      canvasPoint: { x: 123, y: 456 }
    };
    const point = resolveCommentCanvasPoint(target, () => undefined);
    expect(point).toEqual({ x: 123, y: 456, isOrphan: true });
  });

  it("converts canvas point to screen viewport coordinates", () => {
    const canvasPt = { x: 100, y: 200 };
    const viewport = { panX: 50, panY: -20, zoom: 2 };
    expect(canvasToViewportPoint(canvasPt, viewport)).toEqual({ x: 250, y: 380 });
  });

  it("resolves derived component instance child elements without marking them orphan", () => {
    const { document: doc } = normalizeDesignDocument({
      version: "0.1",
      id: "doc_inst_comment",
      name: "Instance Comment Test",
      activePageId: "page_1",
      pages: [
        {
          id: "page_1",
          name: "Light",
          canvas: { width: 1920, height: 1080 },
          children: [
            {
              id: "cmp_related_row",
              type: "component",
              name: "Related Work / Row",
              x: 0,
              y: 0,
              width: 342,
              height: 84,
              children: [
                {
                  id: "row_media_box",
                  type: "frame",
                  name: "Media Box",
                  x: 12,
                  y: 8,
                  width: 84,
                  height: 84,
                  children: [
                    {
                      id: "row_image",
                      type: "rect",
                      name: "Related Work / Thumbnail",
                      x: 4,
                      y: 6,
                      width: 64,
                      height: 64
                    }
                  ]
                }
              ]
            },
            {
              id: "screen_2",
              type: "frame",
              name: "02 / EXPLORE",
              x: 500,
              y: 100,
              width: 390,
              height: 844,
              children: [
                {
                  id: "ex_row2",
                  type: "instance",
                  name: "Explore / Related Work",
                  x: 24,
                  y: 400,
                  width: 342,
                  height: 84,
                  componentId: "cmp_related_row"
                }
              ]
            }
          ]
        },
        {
          id: "page_2",
          name: "Dark",
          canvas: { width: 1920, height: 1080 },
          children: [
            {
              id: "p2_row",
              type: "instance",
              name: "Page 2 Row",
              x: 10,
              y: 20,
              width: 342,
              height: 84,
              componentId: "cmp_related_row"
            }
          ]
        }
      ]
    });

    const derivedId = "ex_row2_row_image";
    const bounds = resolveActivePageElementBounds(doc, derivedId);
    expect(bounds).toEqual({
      x: 500 + 24 + 12 + 4,
      y: 100 + 400 + 8 + 6,
      width: 64,
      height: 64,
      name: "Related Work / Thumbnail",
      type: "rect"
    });

    const sel = resolveInstanceSelection(doc, derivedId);
    expect(sel?.node).toBeDefined();
    expect(resolveElementWorldBox(doc, sel!.node)).toEqual({
      x: 540,
      y: 514,
      width: 64,
      height: 64
    });

    const resolved = resolveCommentCanvasPoint(
      {
        elementId: derivedId,
        relativeOffset: { u: 0.5, v: 0.5 },
        canvasPoint: { x: 0, y: 0 },
        elementSnapshot: { name: "Related Work / Thumbnail", type: "rect" }
      },
      (id) => resolveActivePageElementBounds(doc, id)
    );
    expect(resolved).toEqual({ x: 572, y: 546, isOrphan: false });

    expect(resolveActivePageElementBounds(doc, "p2_row_row_image")).toBeUndefined();
    expect(resolveActivePageElementBounds(doc, "missing_id_row_image")).toBeUndefined();
  });
});
