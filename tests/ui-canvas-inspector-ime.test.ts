import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

describe("Canvas, Inspector, Presentation & IME bug fixes", () => {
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
    expect(src).toContain("text-brand-strong");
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
