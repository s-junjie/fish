import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { renderNodeList } from "../src/ui/canvas/SvgNodeRenderer";
import * as liquidGlass from "../src/ui/canvas/liquid-glass";
import { LATEST_DOCUMENT_VERSION } from "../src/core/dsl/version";
import type { DesignDocument } from "../src/core/dsl/types";

function collectVNodes(node: unknown, out: Array<{ type: unknown; props: Record<string, any> }> = []): Array<{ type: unknown; props: Record<string, any> }> {
  if (!node) return out;
  if (Array.isArray(node)) {
    for (const child of node) collectVNodes(child, out);
    return out;
  }
  if (typeof node === "object" && "props" in (node as object)) {
    const vnode = node as { type: unknown; props: Record<string, any> };
    out.push(vnode);
    collectVNodes(vnode.props?.children, out);
  }
  return out;
}

const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

describe("Canvas, Inspector, Presentation & IME bug fixes", () => {
  it("passes ctx.defsPrefix into masked liquid-glass backdrops in renderNodeList", () => {
    const maskEl: any = {
      id: "mask_1",
      type: "ellipse",
      isMask: true,
      maskMode: "luminance",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      fills: [{ type: "solid", color: "#808080" }]
    };
    const glassChild: any = {
      id: "glass_1",
      type: "rect",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      fills: [{ type: "solid", color: "#ffffff", opacity: 0.1 }],
      effects: [{ type: "liquid-glass", depth: 12, frost: 8, enabled: true }]
    };
    const doc: DesignDocument = {
      id: "doc_1",
      version: LATEST_DOCUMENT_VERSION,
      name: "Mask Glass",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      canvas: { width: 200, height: 200, unit: "px", background: { type: "solid", color: "#ffffff" } },
      pages: [{ id: "p1", name: "P1", canvas: { width: 200, height: 200, unit: "px", background: { type: "solid", color: "#ffffff" } }, children: [maskEl, glassChild] }],
      activePageId: "p1"
    };
    vi.spyOn(liquidGlass, "bakeGlass").mockReturnValue({
      params: {} as any,
      derived: { frostPx: 4 } as any,
      field: { width: 100, height: 100, uri: "data:image/png;base64,AA==", scale: 1 } as any,
      light: null,
      dark: null,
      shapeD: "M0,0 H100 V100 H0 Z"
    });
    try {
      const vnodes = renderNodeList(
        [maskEl, glassChild],
        {
          docRef: { current: doc },
          zoom: 1,
          selectedIds: new Set<string>(),
          setSelectedIds: () => {},
          activeTool: "select",
          dragOverFrameId: null,
          editingCanvasTextId: null,
          canvasTextDraft: "",
          setCanvasTextDraft: () => {},
          canvasTextInputRef: { current: null },
          onElementMouseDown: () => {},
          onStartCanvasTextEdit: () => {},
          onCommitCanvasText: () => {},
          onCancelCanvasText: () => {},
          rasterScale: 1,
          worldBounds: new Map(),
          defsPrefix: "slide_1_"
        },
        true,
        "slide_1_"
      );
      const flat = collectVNodes(vnodes);
      const bdDiv = flat.find((v) => v.type === "div" && v.props["data-backdrop-chain"]);
      expect(bdDiv).toBeTruthy();
      expect(String(bdDiv!.props.style.backdropFilter)).toContain("url(#slide_1_");
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("allows touch taps on foreignObject inside PresentOverlay", () => {
    const src = read("src/ui/present/PresentOverlay.tsx");
    expect(src).not.toContain('target.closest(\'foreignObject');
    expect(src).toContain('target.closest(\'video, iframe, [data-element-states~="pressed"]\')');
  });

  it("uses useDismiss, setPickerOpen, and contrasting hover styles in InspectorPanel menus", () => {
    const src = read("src/ui/inspector/InspectorPanel.tsx");
    expect(src).toContain("useDismiss(closeBooleanMenu, booleanMenuRef, booleanTriggerRef)");
    expect(src).toContain("useDismiss(closeThemeMenu, themeMenuRef, themeTriggerRef)");
    expect(src).toContain("setPickerOpen(true)");
    expect(src).toContain("MENU_ITEM_ON_CLASS");
    expect(src).toContain("group-hover:text-brand-ink");
    expect(src).not.toContain("fixed inset-0 z-30");
  });

  it("defers smartHover measurement and enterPage out of CanvasArea render", () => {
    const src = read("src/ui/canvas/CanvasArea.tsx");
    expect(src).not.toContain("evaluatedHoverKey");
    expect(src).toMatch(/useRefEffect<SVGGElement>\(\(\)\s*=>\s*\{\s*enterPage\(activePage\.id\)/);
  });

  it("scales all handle radii and dashed strokes by zoom in SelectionOverlay", () => {
    const src = read("src/ui/canvas/SelectionOverlay.tsx");
    expect(src).not.toMatch(/\brx=\{1\}/);
    expect(src).not.toMatch(/\bry=\{1\}/);
    expect(src).not.toContain('strokeDasharray="2 2"');
    expect(src).not.toContain('strokeDasharray="3 3"');
  });

  it("guards all 7 remaining keyboard handlers against IME composition", () => {
    const targets = [
      "src/ui/MissingFontsDialog.tsx",
      "src/ui/toolbar/FileMismatchDialog.tsx",
      "src/ui/hooks/canvas-gestures/image-crop-gesture.ts",
      "src/ui/canvas/FlowConnectionsOverlay.tsx",
      "src/ui/canvas/FrameTitleOverlay.tsx",
      "src/ui/canvas/CommentsOverlay.tsx",
      "src/ui/comments/CommentsPanel.tsx"
    ];
    for (const file of targets) {
      expect(read(file)).toMatch(/isComposing.*keyCode\s*===\s*229/);
    }
  });
});
