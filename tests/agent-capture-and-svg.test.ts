import { describe, expect, it, vi } from "vitest";
import type { DesignDocument, FrameElement, PathElement, TextElement } from "../src/core/dsl/types";
import type { PluginHostContext, PluginTransactionHandle } from "../src/core/plugins/plugin-contract";
import { executeAgentTool, type ToolExecContext } from "../src/plugins/agent/engine/tools";
import { normalizeCapturePreviewArgs } from "../src/plugins/agent/engine/capture-preview-tool";
import { convertSvgToFrame, isStandaloneSvgMarkup } from "../src/plugins/_shared/html-import/svg-import";

function makeDoc(): DesignDocument {
  return {
    id: "doc_1",
    name: "Test Doc",
    version: "1.0",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    activePageId: "page_1",
    pages: [
      {
        id: "page_1",
        name: "Page 1",
        background: { type: "solid", color: "#ffffff" },
        children: [
          {
            id: "hero_frame",
            type: "frame",
            name: "Hero",
            x: 0,
            y: 0,
            width: 400,
            height: 300,
            fills: [{ type: "solid", color: "#111111" }],
            children: []
          } as FrameElement,
          {
            id: "card_frame",
            type: "frame",
            name: "Card",
            x: 440,
            y: 0,
            width: 200,
            height: 200,
            fills: [{ type: "solid", color: "#222222" }],
            children: []
          } as FrameElement
        ]
      }
    ]
  };
}

function makeExec(doc: DesignDocument, exportSpy?: ReturnType<typeof vi.fn>) {
  let current = doc;
  let dirty = false;
  const capturedBounds: Array<{ bounds: { x: number; y: number; width: number; height: number }; pageId?: string }> = [];
  const exportCanvasPng =
    exportSpy ??
    vi.fn(async (opts: { bounds: { x: number; y: number; width: number; height: number }; pageId?: string }) => {
      capturedBounds.push(opts);
      return "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
    });

  const host = {
    docRef: { current },
    selectedIds: new Set<string>(),
    exportCanvasPng,
    commitSnapshot: (next: DesignDocument) => {
      current = next;
      host.docRef.current = next;
    }
  } as unknown as PluginHostContext;

  const tx: PluginTransactionHandle = {
    preview: (next) => {
      current = next;
      host.docRef.current = next;
    },
    commit: (next) => {
      current = next;
      host.docRef.current = next;
    },
    cancel: () => {}
  };

  const exec: ToolExecContext = {
    host,
    selectedIds: new Set(),
    beforeDoc: doc,
    getDoc: () => current,
    setDoc: (next) => {
      current = next;
      host.docRef.current = next;
    },
    tx,
    markDirty: () => {
      dirty = true;
    }
  };

  return { exec, getDoc: () => current, isDirty: () => dirty, capturedBounds, exportCanvasPng };
}

describe("capture_preview parameter aliases and unknown-parameter guard", () => {
  it("normalizes nodeId/id to elementId and nodeIds/ids to elementIds", () => {
    const a = normalizeCapturePreviewArgs({ nodeId: "hero_frame", scale: 1 });
    expect(a.ok).toBe(true);
    if (a.ok) {
      expect(a.value.args.elementId).toBe("hero_frame");
      expect(a.value.args.nodeId).toBeUndefined();
      expect(a.value.adapted).toEqual(["nodeId -> elementId"]);
    }

    const b = normalizeCapturePreviewArgs({ id: "card_frame" });
    expect(b.ok).toBe(true);
    if (b.ok) {
      expect(b.value.args.elementId).toBe("card_frame");
      expect(b.value.adapted).toEqual(["id -> elementId"]);
    }

    const c = normalizeCapturePreviewArgs({ ids: ["hero_frame", "card_frame"] });
    expect(c.ok).toBe(true);
    if (c.ok) {
      expect(c.value.args.elementIds).toEqual(["hero_frame", "card_frame"]);
      expect(c.value.adapted).toEqual(["ids -> elementIds"]);
    }

    const d = normalizeCapturePreviewArgs({ nodeIds: ["hero_frame"] });
    expect(d.ok).toBe(true);
    if (d.ok) {
      expect(d.value.args.elementIds).toEqual(["hero_frame"]);
      expect(d.value.adapted).toEqual(["nodeIds -> elementIds"]);
    }
  });

  it("rejects unrecognized parameters instead of silently falling back to full-page capture", async () => {
    const { exec, exportCanvasPng } = makeExec(makeDoc());
    const res = await executeAgentTool("capture_preview", { frameId: "hero_frame", region: "top" }, exec);
    expect(res.ok).toBe(false);
    const parsed = JSON.parse(res.output);
    expect(parsed.error).toContain("frameId");
    expect(parsed.error).toContain("region");
    expect(parsed.hint).toContain("elementId");
    expect(exportCanvasPng).not.toHaveBeenCalled();
  });

  it("rejects conflicting elementId and alias values", async () => {
    const { exec, exportCanvasPng } = makeExec(makeDoc());
    const res = await executeAgentTool("capture_preview", { elementId: "hero_frame", nodeId: "card_frame" }, exec);
    expect(res.ok).toBe(false);
    expect(JSON.parse(res.output).error).toContain("Conflicting parameters");
    expect(exportCanvasPng).not.toHaveBeenCalled();
  });

  it("captures the targeted element bounds when nodeId or ids aliases are passed", async () => {
    const { exec, capturedBounds } = makeExec(makeDoc());
    const single = await executeAgentTool("capture_preview", { nodeId: "card_frame" }, exec);
    expect(single.ok).toBe(true);
    const singleJson = JSON.parse(single.output);
    expect(singleJson.bounds).toEqual({ width: 200, height: 200 });
    expect(singleJson.adapted).toEqual(["nodeId -> elementId"]);
    expect(capturedBounds[0].bounds).toEqual({ x: 440, y: 0, width: 200, height: 200 });

    const multi = await executeAgentTool("capture_preview", { ids: ["hero_frame", "card_frame"] }, exec);
    expect(multi.ok).toBe(true);
    const multiJson = JSON.parse(multi.output);
    expect(multiJson.count).toBe(2);
    expect(multiJson.adapted).toEqual(["ids -> elementIds"]);
  });
});

describe("shared svg-import and import_svg agent tool", () => {
  const sampleSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg id="brand_mark" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50" width="200" height="100">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#ff5500"/>
      <stop offset="100%" stop-color="#0066ff"/>
    </linearGradient>
  </defs>
  <g id="badge" transform="translate(10, 5)">
    <rect id="pill" x="0" y="0" width="80" height="40" rx="8" fill="url(#bgGrad)" stroke="#111111" stroke-width="2" />
    <circle id="dot" cx="20" cy="20" r="6" fill="#ffffff" fill-opacity="0.8" />
    <path id="arrow" d="M35 20 L65 20" stroke="#ffffff" stroke-width="3" stroke-linecap="round" fill="none" />
  </g>
  <text id="label" x="50" y="30" font-size="12" font-weight="700" text-anchor="middle" fill="#ffffff">FISH</text>
</svg>`;

  it("detects standalone SVG markup accurately", () => {
    expect(isStandaloneSvgMarkup(sampleSvg)).toBe(true);
    expect(isStandaloneSvgMarkup("<div><svg></svg></div>")).toBe(false);
    expect(isStandaloneSvgMarkup("<!DOCTYPE html><html><body></body></html>")).toBe(false);
  });

  it("converts SVG shapes, gradients, transforms, and text into native FISH elements", () => {
    const converted = convertSvgToFrame({ svg: sampleSvg });
    expect(converted.ok).toBe(true);
    if (!converted.ok) return;

    expect(converted.frame.type).toBe("frame");
    expect(converted.frame.name).toBe("brand_mark");
    expect(converted.frame.width).toBe(200);
    expect(converted.frame.height).toBe(100);
    expect(converted.childCount).toBe(4);

    const pill = converted.frame.children[0] as PathElement;
    expect(pill.type).toBe("path");
    expect(pill.name).toBe("pill");
    expect(pill.x).toBe(20);
    expect(pill.y).toBe(10);
    expect(pill.width).toBe(160);
    expect(pill.height).toBe(80);
    expect(pill.fills?.[0]?.type).toBe("linear-gradient");
    expect(pill.strokes?.[0]?.width).toBe(4);

    const dot = converted.frame.children[1] as PathElement;
    expect(dot.type).toBe("path");
    expect(dot.name).toBe("dot");
    expect(dot.fills?.[0]).toMatchObject({ type: "solid", color: "#FFFFFF", opacity: 0.8 });

    const arrow = converted.frame.children[2] as PathElement;
    expect(arrow.type).toBe("path");
    expect(arrow.strokes?.[0]).toMatchObject({ color: "#FFFFFF", width: 6, cap: "round" });

    const label = converted.frame.children[3] as TextElement;
    expect(label.type).toBe("text");
    expect(label.content).toBe("FISH");
    expect(label.style.fontWeight).toBe(700);
    expect(label.style.align).toBe("center");
  });

  it("scales proportionally when only width or height is requested", () => {
    const byWidth = convertSvgToFrame({ svg: sampleSvg, width: 400 });
    expect(byWidth.ok).toBe(true);
    if (byWidth.ok) {
      expect(byWidth.frame.width).toBe(400);
      expect(byWidth.frame.height).toBe(200);
    }

    const byHeight = convertSvgToFrame({ svg: sampleSvg, height: 50 });
    expect(byHeight.ok).toBe(true);
    if (byHeight.ok) {
      expect(byHeight.frame.width).toBe(100);
      expect(byHeight.frame.height).toBe(50);
    }
  });

  it("imports SVG into canvas via executeAgentTool with side-by-side placement and parentId support", async () => {
    const { exec, getDoc, isDirty } = makeExec(makeDoc());

    const rootRes = await executeAgentTool("import_svg", { svg: sampleSvg, id: "imported_logo" }, exec);
    expect(rootRes.ok).toBe(true);
    expect(isDirty()).toBe(true);
    const rootJson = JSON.parse(rootRes.output);
    expect(rootJson.id).toBe("imported_logo");
    expect(rootJson.childCount).toBe(4);
    expect(rootJson.bounds).toEqual({ x: 664, y: 0, width: 200, height: 100 });

    const childRes = await executeAgentTool(
      "import_svg",
      {
        svg: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#ff0000" /></svg>`,
        id: "nested_badge",
        name: "Badge",
        parentId: "hero_frame",
        x: 16,
        y: 24,
        width: 48
      },
      exec
    );
    expect(childRes.ok).toBe(true);
    const childJson = JSON.parse(childRes.output);
    expect(childJson.bounds).toEqual({ x: 16, y: 24, width: 48, height: 48 });

    const hero = getDoc().pages[0].children.find((c) => c.id === "hero_frame") as FrameElement;
    expect(hero.children).toHaveLength(1);
    expect(hero.children[0].id).toBe("nested_badge");
  });

  it("rejects duplicate ids, invalid SVG markup, and non-container parentId", async () => {
    const { exec } = makeExec(makeDoc());

    const dup = await executeAgentTool("import_svg", { svg: sampleSvg, id: "hero_frame" }, exec);
    expect(dup.ok).toBe(false);
    expect(JSON.parse(dup.output).error).toContain("already exists");

    const badSvg = await executeAgentTool("import_svg", { svg: "not an svg" }, exec);
    expect(badSvg.ok).toBe(false);
    expect(JSON.parse(badSvg.output).error).toContain("Invalid SVG markup");

    const missingParent = await executeAgentTool("import_svg", { svg: sampleSvg, parentId: "nope" }, exec);
    expect(missingParent.ok).toBe(false);
    expect(JSON.parse(missingParent.output).error).toContain("No parent container");
  });
});
