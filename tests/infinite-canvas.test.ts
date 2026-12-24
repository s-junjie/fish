import { describe, expect, it, vi } from "vitest";
import "../src/core/plugins/install-host-bridge";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createEmptyDocument } from "../src/core/data-bridge";
import { normalizeDesignDocument } from "../src/core/dsl/normalize";
import { getActivePage } from "../src/core/dsl/document-ops";
import {
  EMPTY_CANVAS_FALLBACK,
  formatCanvasSizeLabel,
  hasExplicitCanvasSize,
  resolvePageExportBounds
} from "../src/core/geometry/page-bounds";
import { exportBounds } from "../src/ui/inspector/export-bounds";
import { boardBounds } from "../src/ui/viewer/viewer-camera";
import { buildSceneBrief } from "../src/plugins/_shared/agent-core/brief";
import { executeAgentTool } from "../src/plugins/agent/engine/tools";
import { brief } from "../src/core/cli/fish-brief";
import { check } from "../src/core/cli/fish-check";
import type { DesignDocument } from "../src/core/dsl/types";

function captureConsoleLog(fn: () => number): { code: number; output: string } {
  const lines: string[] = [];
  const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    lines.push(args.map((a) => String(a)).join(" "));
  });
  try {
    const code = fn();
    return { code, output: lines.join("\n") };
  } finally {
    spy.mockRestore();
  }
}

describe("infinite canvas defaults & normalization", () => {
  it("createEmptyDocument omits doc.canvas and page.canvas and uses flat page.background", () => {
    const doc = createEmptyDocument();
    expect(doc.canvas).toBeUndefined();
    expect(doc.pages[0].canvas).toBeUndefined();
    expect(doc.pages[0].background).toEqual({ type: "solid", color: "#101010" });
    expect(hasExplicitCanvasSize(doc.canvas)).toBe(false);
    expect(hasExplicitCanvasSize(doc.pages[0].canvas)).toBe(false);
  });

  it("normalizeDesignDocument omits doc.canvas and page.canvas when missing or unbounded", () => {
    const missing = normalizeDesignDocument({
      version: "0.1",
      pages: [{ id: "p1", name: "Page 1", children: [] }]
    });
    expect(missing.document.canvas).toBeUndefined();
    expect(missing.document.pages[0].canvas).toBeUndefined();
    expect(missing.document.pages[0].background).toEqual({ type: "solid", color: "#FFFFFF" });
    expect(missing.repairs.filter((r) => r.kind === "canvas")).toEqual([]);

    const unbounded = normalizeDesignDocument({
      version: "0.1",
      canvas: { unit: "px", background: { type: "solid", color: "#FFFFFF" } },
      pages: [{ id: "p1", name: "Page 1", children: [] }]
    });
    expect(unbounded.document.canvas).toBeUndefined();
    expect(unbounded.document.pages[0].canvas).toBeUndefined();
    expect(unbounded.document.pages[0].background).toEqual({ type: "solid", color: "#FFFFFF" });
    expect(unbounded.repairs.filter((r) => r.kind === "canvas")).toEqual([]);
  });

  it("drops single-sided or non-positive canvas dimensions with a canvas repair", () => {
    const singleSide = normalizeDesignDocument({
      version: "0.1",
      canvas: { width: 1440, unit: "px", background: { type: "solid", color: "#FFFFFF" } },
      pages: [{ id: "p1", name: "Page 1", children: [] }]
    });
    expect(singleSide.document.canvas).toBeUndefined();
    expect(singleSide.document.pages[0].canvas).toBeUndefined();
    expect(singleSide.repairs.some((r) => r.kind === "canvas" && r.path === "/canvas")).toBe(true);

    const nonPositive = normalizeDesignDocument({
      version: "0.1",
      canvas: { width: 0, height: -10, unit: "px", background: { type: "solid", color: "#FFFFFF" } },
      pages: [{ id: "p1", name: "Page 1", children: [] }]
    });
    expect(nonPositive.document.canvas).toBeUndefined();
    expect(nonPositive.document.pages[0].canvas).toBeUndefined();
    expect(nonPositive.repairs.some((r) => r.kind === "canvas" && r.path === "/canvas")).toBe(true);

    const badPage = normalizeDesignDocument({
      version: "0.1",
      canvas: { width: 1920, height: 1080, unit: "px", background: { type: "solid", color: "#FFFFFF" } },
      pages: [
        {
          id: "p1",
          name: "Page 1",
          canvas: { width: 1440 },
          children: []
        }
      ]
    });
    expect(badPage.document.pages[0].canvas?.width).toBe(1920);
    expect(badPage.document.pages[0].canvas?.height).toBe(1080);
    expect(badPage.repairs.some((r) => r.kind === "canvas" && r.path === "/pages/0/canvas")).toBe(true);
  });

  it("preserves explicit positive canvas dimensions on page.canvas for legacy bounded documents", () => {
    const { document, repairs } = normalizeDesignDocument({
      version: "0.1",
      canvas: { width: 1920, height: 1080, unit: "px", background: { type: "solid", color: "#111111" } },
      pages: [
        {
          id: "p1",
          name: "Slide 1",
          children: [{ id: "box", type: "rect", x: 100, y: 100, width: 200, height: 120 }]
        }
      ]
    });
    expect(repairs.filter((r) => r.kind === "canvas")).toEqual([]);
    expect(document.canvas).toBeUndefined();
    expect(document.pages[0].background).toEqual({ type: "solid", color: "#111111" });
    expect(document.pages[0].canvas).toEqual({ width: 1920, height: 1080 });
    expect(resolvePageExportBounds(document, getActivePage(document))).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080
    });
    expect(exportBounds(document, [])).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080
    });
  });
});

describe("unbounded bounds resolution across export, viewer, and agent", () => {
  it("resolves negative coordinates, multi-screen spreads, effects, and empty fallback without mutating doc", () => {
    const { document: multi } = normalizeDesignDocument({
      version: "0.1",
      canvas: { unit: "px", background: { type: "solid", color: "#FFFFFF" } },
      pages: [
        {
          id: "p1",
          name: "Screens",
          children: [
            { id: "s1", type: "frame", x: -200, y: -100, width: 390, height: 844 },
            {
              id: "s2",
              type: "frame",
              x: 2400,
              y: 50,
              width: 390,
              height: 844,
              effects: [{ type: "drop-shadow", offset: { x: 0, y: 10 }, blur: 10, spread: 0, color: "#00000040" }]
            },
            { id: "hidden", type: "rect", visible: false, x: 9000, y: 9000, width: 500, height: 500 }
          ]
        }
      ]
    });

    const page = getActivePage(multi);
    expect(resolvePageExportBounds(multi, page)).toEqual({
      x: -200,
      y: -100,
      width: 2990,
      height: 994
    });

    const withEffects = resolvePageExportBounds(multi, page, { includeEffects: true });
    expect(withEffects.x).toBe(-200);
    expect(withEffects.y).toBe(-100);
    expect(withEffects.width).toBe(3030);
    expect(withEffects.height).toBe(1034);
    expect(exportBounds(multi, [])).toEqual(withEffects);

    const padded = resolvePageExportBounds(multi, page, { padding: 16 });
    expect(padded).toEqual({ x: -216, y: -116, width: 3022, height: 1026 });

    const empty = createEmptyDocument();
    expect(resolvePageExportBounds(empty, getActivePage(empty))).toEqual({
      x: 0,
      y: 0,
      width: EMPTY_CANVAS_FALLBACK.width,
      height: EMPTY_CANVAS_FALLBACK.height
    });
    expect(empty.canvas).toBeUndefined();
    expect(empty.pages[0].canvas).toBeUndefined();
  });

  it("boardBounds frames unbounded content tightly and uses 1280x720 when empty", () => {
    expect(boardBounds({ width: undefined, height: undefined }, { x: 120, y: 40, width: 390, height: 844 })).toEqual({
      x: 120,
      y: 40,
      width: 390,
      height: 844
    });
    expect(boardBounds({ width: undefined, height: undefined }, null)).toEqual({
      x: 0,
      y: 0,
      width: 1280,
      height: 720
    });
  });

  it("scene brief exposes flat background and omits canvas on unbounded documents", () => {
    const doc = createEmptyDocument();
    const scene = buildSceneBrief(doc);
    expect(scene.canvas).toBeUndefined();
    expect(scene.background).toEqual({ type: "solid", color: "#101010" });
  });

  it("capture_preview uses content bounds, dynamic scale down to 0.1, and errors on missing elementId", async () => {
    const { document: wideDoc } = normalizeDesignDocument({
      version: "0.1",
      canvas: { unit: "px", background: { type: "solid", color: "#FFFFFF" } },
      pages: [
        {
          id: "p1",
          name: "Wide",
          children: [
            { id: "screen_1", type: "frame", x: -100, y: 0, width: 1000, height: 800 },
            { id: "screen_6", type: "frame", x: 5900, y: 0, width: 1000, height: 800 }
          ]
        }
      ]
    });

    const calls: Array<{ bounds?: { x: number; y: number; width: number; height: number }; scale?: number }> = [];
    const exec = {
      host: {
        exportCanvasPng: async (opts?: { bounds?: { x: number; y: number; width: number; height: number }; scale?: number }) => {
          calls.push(opts ?? {});
          return "data:image/png;base64,AAAA";
        }
      } as any,
      selectedIds: new Set<string>(),
      getDoc: () => wideDoc,
      setDoc: () => {},
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} } as any,
      markDirty: () => {}
    };

    const full = await executeAgentTool("capture_preview", {}, exec);
    expect(full.ok).toBe(true);
    expect(calls[0]?.bounds).toEqual({ x: -100, y: 0, width: 7000, height: 800 });
    expect(calls[0]?.scale).toBeCloseTo(0.21, 2);

    const missing = await executeAgentTool("capture_preview", { elementId: "does_not_exist" }, exec);
    expect(missing.ok).toBe(false);
    expect(JSON.parse(missing.output).error).toContain("does_not_exist");
    expect(calls).toHaveLength(1);
  });
});

describe("CLI canvas label formatting", () => {
  it("formats bounded and infinite canvas labels cleanly", () => {
    expect(formatCanvasSizeLabel({ width: 1920, height: 1080 })).toBe("canvas 1920×1080");
    expect(formatCanvasSizeLabel({ width: undefined, height: undefined })).toBe("canvas infinite");
    expect(formatCanvasSizeLabel(undefined)).toBe("canvas infinite");
  });

  it("fish brief and fish check print 'canvas infinite' instead of undefined×undefined", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fish-infinite-cli-"));
    try {
      const doc: DesignDocument = createEmptyDocument();
      const file = path.join(tmp, "infinite.json");
      fs.writeFileSync(file, JSON.stringify(doc, null, 2), "utf8");

      const briefRes = captureConsoleLog(() => brief(file, { json: false }));
      expect(briefRes.code).toBe(0);
      expect(briefRes.output).toContain("canvas infinite");
      expect(briefRes.output).not.toContain("undefined×undefined");

      const checkRes = captureConsoleLog(() =>
        check(file, {
          json: false,
          strict: false,
          geometry: false,
          strictAssets: false,
          audit: false
        })
      );
      expect(checkRes.code).toBe(0);
      expect(checkRes.output).toContain("canvas infinite");
      expect(checkRes.output).not.toContain("undefined×undefined");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
