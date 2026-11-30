import { describe, expect, it } from "vitest";
import type { DesignDocument } from "../src/core/dsl/types";
import { documentNeedsFilterLod } from "../src/ui/canvas/filter-lod-presence";

const docWith = (children: any[]): DesignDocument =>
  ({
    version: "0.2",
    id: "doc",
    name: "doc",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    canvas: { width: 100, height: 100, unit: "px", background: { type: "solid", color: "#FFFFFF" } },
    pages: [{ id: "p1", name: "p1", children }],
    activePageId: "p1"
  }) as DesignDocument;

const rect = (extra: Record<string, unknown> = {}) => ({
  id: "r1",
  type: "rect",
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  ...extra
});

describe("whether the per-render filter passes have anything to visit", () => {
  it("says no for a document built only from plain shapes", () => {
    expect(documentNeedsFilterLod(docWith([rect()]))).toBe(false);
    expect(documentNeedsFilterLod(docWith([]))).toBe(false);
  });

  it("says yes for each effect the passes act on", () => {
    for (const type of ["backdrop-blur", "liquid-glass", "drop-shadow"]) {
      expect(documentNeedsFilterLod(docWith([rect({ effects: [{ type }] })]))).toBe(true);
    }
  });

  it("finds one nested under a frame", () => {
    const frame = { id: "f1", type: "frame", x: 0, y: 0, width: 10, height: 10, children: [rect({ effects: [{ type: "drop-shadow" }] })] };
    expect(documentNeedsFilterLod(docWith([frame]))).toBe(true);
  });

  it("ignores a disabled effect, which paints nothing", () => {
    expect(documentNeedsFilterLod(docWith([rect({ effects: [{ type: "backdrop-blur", enabled: false }] })]))).toBe(false);
  });
});
