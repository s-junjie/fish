import { describe, expect, it } from "vitest";
import { normalizeDesignDocument } from "../src/core/dsl/normalize";
import { referencedAssetIds, unusedAssetIds } from "../src/core/dsl/asset-usage";
import { getActivePage } from "../src/core/dsl/document-ops";
import { runOps } from "../src/plugins/_shared/agent-core/ops/core-ops";
import type { PathElement } from "../src/core/dsl/types";

const baseDoc = (elements: unknown[], extra: Record<string, unknown> = {}) => ({
  version: "0.1",
  canvas: { width: 800, height: 600, unit: "px", background: { type: "solid", color: "#FFFFFF" } },
  elements,
  ...extra
});

describe("VectorNetwork DSL normalization & contract", () => {
  it("normalizes valid vertices, segments, tangents, and regions", () => {
    const { document, repairs } = normalizeDesignDocument(
      baseDoc([
        {
          id: "net1",
          type: "path",
          width: 100,
          height: 100,
          network: {
            vertices: [
              { x: 0.126, y: 0.334, mirror: "all", cornerRadius: 4.567, strokeCap: "round", strokeJoin: "round" },
              { x: 100, y: 0, strokeCap: "arrow-triangle" },
              { x: 50, y: 100, mirror: "angle" }
            ],
            segments: [
              { start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: -20.556, y: 10.123 } },
              { start: 1, end: 2 },
              { start: 2, end: 0 }
            ],
            regions: [
              {
                loops: [[0, 1, 2]],
                fills: [{ type: "solid", color: "#FF0000" }]
              }
            ]
          }
        }
      ])
    );

    expect(repairs).toEqual([]);
    const el = getActivePage(document).children[0] as PathElement;
    expect(el.type).toBe("path");
    expect(el.d).toBeUndefined();
    expect(el.network?.vertices[0]).toEqual({
      x: 0.13,
      y: 0.33,
      mirror: "all",
      cornerRadius: 4.57,
      strokeCap: "round",
      strokeJoin: "round"
    });
    expect(el.network?.segments[0]).toEqual({
      start: 0,
      end: 1,
      tangentEnd: { x: -20.56, y: 10.12 }
    });
    expect(el.network?.regions?.[0]).toEqual({
      windingRule: "nonzero",
      loops: [[0, 1, 2]],
      fills: [{ type: "solid", color: "#FF0000" }]
    });
  });

  it("drops invalid vertices, out-of-range/zero-length segments, and unclosed loops with repairs while remapping indices", () => {
    const { document, repairs } = normalizeDesignDocument(
      baseDoc([
        {
          id: "net2",
          type: "path",
          width: 100,
          height: 100,
          network: {
            vertices: [
              { x: "bad" },
              { x: 0, y: 0, cornerRadius: -5, mirror: "bogus" },
              { x: 100, y: 0 },
              { x: 100, y: 100 },
              { x: 100, y: 100 }
            ],
            segments: [
              { start: 1, end: 1 },
              { start: 3, end: 4 },
              { start: 1, end: 2 },
              { start: 2, end: 3 },
              { start: 3, end: 1 },
              { start: 0, end: 2 }
            ],
            regions: [
              { windingRule: "evenodd", loops: [[2, 3], [2, 3, 4]] },
              { loops: [[0, 2]] }
            ]
          }
        }
      ])
    );

    const el = getActivePage(document).children[0] as PathElement;
    expect(el.network?.vertices).toHaveLength(4);
    expect(el.network?.segments).toEqual([
      { start: 0, end: 1 },
      { start: 1, end: 2 },
      { start: 2, end: 0 }
    ]);
    expect(el.network?.regions).toEqual([
      { windingRule: "evenodd", loops: [[0, 1, 2]] }
    ]);
    expect(repairs.length).toBeGreaterThanOrEqual(6);
  });

  it("keeps network and strips d when both are provided, and bakes viewBox into network", () => {
    const { document, repairs } = normalizeDesignDocument(
      baseDoc([
        {
          id: "net3",
          type: "path",
          width: 48,
          height: 48,
          viewBox: "0 0 24 24",
          d: "M 0 0 L 24 24",
          network: {
            vertices: [
              { x: 0, y: 0, cornerRadius: 2 },
              { x: 24, y: 24 }
            ],
            segments: [{ start: 0, end: 1, tangentStart: { x: 6, y: 0 } }]
          }
        }
      ])
    );

    const el = getActivePage(document).children[0] as PathElement;
    expect(el.d).toBeUndefined();
    expect(el.network?.vertices[0]).toEqual({ x: 0, y: 0, cornerRadius: 4 });
    expect(el.network?.vertices[1]).toEqual({ x: 48, y: 48 });
    expect(el.network?.segments[0].tangentStart).toEqual({ x: 12, y: 0 });
    expect(repairs.some((r) => r.severity === "info" && r.path.endsWith("/d"))).toBe(true);
    expect(repairs.some((r) => r.severity === "info" && r.path.endsWith("/viewBox"))).toBe(true);
  });

  it("tracks assetId in region fills and resolves var()/token colors in region fills", () => {
    const { document } = normalizeDesignDocument(
      baseDoc(
        [
          {
            id: "net4",
            width: 100,
            height: 100,
            network: {
              vertices: [
                { x: 0, y: 0 },
                { x: 100, y: 0 },
                { x: 100, y: 100 }
              ],
              segments: [
                { start: 0, end: 1 },
                { start: 1, end: 2 },
                { start: 2, end: 0 }
              ],
              regions: [
                {
                  loops: [[0, 1, 2]],
                  fills: [
                    { type: "image", assetId: "img_region", fit: "cover" },
                    { type: "solid", color: "var(--accent)" }
                  ]
                }
              ]
            }
          }
        ],
        {
          assets: [
            { id: "img_region", name: "region.png", uri: "data:image/png;base64,AAAA" },
            { id: "img_unused", name: "unused.png", uri: "data:image/png;base64,BBBB" }
          ],
          variables: { accent: "#E8A33D" }
        }
      )
    );

    const el = getActivePage(document).children[0] as PathElement;
    expect(el.type).toBe("path");
    expect(el.network?.regions?.[0].fills?.[1]).toEqual({ type: "solid", color: "#E8A33D" });
    expect(referencedAssetIds(document).has("img_region")).toBe(true);
    expect(unusedAssetIds(document)).toEqual(["img_unused"]);
  });

  it("enforces mutual exclusion between d and network on patch ops", () => {
    const { document } = normalizeDesignDocument(
      baseDoc([
        {
          id: "p1",
          type: "path",
          width: 100,
          height: 100,
          d: "M 0 0 L 100 0 L 100 100 Z"
        }
      ])
    );

    const toNet = runOps(document, [
      {
        op: "patch",
        targetId: "p1",
        props: {
          network: {
            vertices: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 100 }],
            segments: [{ start: 0, end: 1 }, { start: 1, end: 2 }, { start: 2, end: 0 }],
            regions: [{ loops: [[0, 1, 2]] }]
          }
        }
      }
    ]);
    expect(toNet.outcomes[0].ok).toBe(true);
    const pNet = getActivePage(toNet.doc).children[0] as PathElement;
    expect(pNet.d).toBeUndefined();
    expect(pNet.network?.vertices).toHaveLength(3);
    expect(pNet.network?.regions).toHaveLength(1);

    const toD = runOps(toNet.doc, [
      { op: "patch", targetId: "p1", props: { d: "M 0 0 L 50 50" } }
    ]);
    expect(toD.outcomes[0].ok).toBe(true);
    const pD = getActivePage(toD.doc).children[0] as PathElement;
    expect(pD.d).toBe("M 0 0 L 50 50");
    expect(pD.network).toBeUndefined();
  });
});
