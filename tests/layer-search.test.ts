import { describe, expect, it, vi } from "vitest";
import type { DesignDocument, DesignElement, FrameElement, RectElement, TextElement } from "../src/core/dsl/types";
import { closeLayerSearch, filterLayerTree, layerSearchFocusTick, layerSearchOpen, openLayerSearch } from "../src/ui/layers/layer-search";
import { handleShortcut } from "../src/ui/hooks/shortcuts/dispatch";
import type { ShortcutContext } from "../src/ui/hooks/shortcuts/types";

const rect = (id: string, name?: string): RectElement => ({
  id,
  type: "rect",
  name,
  x: 0,
  y: 0,
  width: 100,
  height: 40
});

const textEl = (id: string, name?: string): TextElement => ({
  id,
  type: "text",
  name,
  x: 0,
  y: 0,
  width: 80,
  height: 20,
  content: "hello",
  style: { fontFamily: "Inter", fontSize: 14 }
});

const frame = (id: string, name: string, children: DesignElement[]): FrameElement => ({
  id,
  type: "frame",
  name,
  x: 0,
  y: 0,
  width: 200,
  height: 200,
  children
});

function makeDoc(children: DesignElement[]): DesignDocument {
  return {
    version: "0.1",
    pages: [{ id: "p1", name: "Page 1", children }],
    activePageId: "p1"
  } as DesignDocument;
}

function makeFakeKeyEvent(init: Omit<Partial<KeyboardEvent>, "target"> & { key: string; target?: unknown }): KeyboardEvent {
  return {
    key: init.key,
    code: init.code ?? "",
    metaKey: Boolean(init.metaKey),
    ctrlKey: Boolean(init.ctrlKey),
    altKey: Boolean(init.altKey),
    shiftKey: Boolean(init.shiftKey),
    isComposing: Boolean(init.isComposing),
    target: (init.target ?? null) as EventTarget | null,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn()
  } as unknown as KeyboardEvent;
}

function makeShortcutCtx(overrides: Partial<ShortcutContext> = {}): ShortcutContext {
  return {
    selectedIds: new Set(),
    setSelectedIds: vi.fn(),
    primarySelected: null,
    docRef: { current: makeDoc([]) },
    commitSnapshot: vi.fn(),
    handleUndo: vi.fn(),
    handleRedo: vi.fn(),
    startRenaming: vi.fn(),
    startCanvasTextEdit: vi.fn(),
    isScaleToolActive: false,
    isSpacePressed: false,
    setIsSpacePressed: vi.fn(),
    setHintMessage: vi.fn(),
    setActiveTool: vi.fn(),
    activeTool: "select",
    setCurrentNavTool: vi.fn(),
    setCurrentShapeTool: vi.fn(),
    presentation: null,
    activeEls: () => [],
    zoom: () => ({}),
    penActive: () => false,
    ...overrides
  };
}

describe("layer-search", () => {
  it("returns null for empty or whitespace query", () => {
    const elements = [rect("r1", "Button")];
    expect(filterLayerTree(elements, "")).toBeNull();
    expect(filterLayerTree(elements, "   ")).toBeNull();
  });

  it("matches layer names case-insensitively and preserves ancestor chain", () => {
    const elements = [
      frame("f1", "Header", [
        frame("f2", "Nav", [rect("r1", "Primary Button"), textEl("t1", "Title")]),
        rect("r2", "Divider")
      ]),
      frame("f3", "Footer", [textEl("t2", "Copyright")])
    ];

    const res = filterLayerTree(elements, "button");
    expect(res).not.toBeNull();
    expect(res!.matchCount).toBe(1);
    expect(Array.from(res!.includeIds).sort()).toEqual(["f1", "f2", "r1"]);
    expect(Array.from(res!.expandIds).sort()).toEqual(["f1", "f2"]);
  });

  it("falls back to element type when name is missing", () => {
    const elements = [rect("r1"), textEl("t1", "Heading")];
    const res = filterLayerTree(elements, "rect");
    expect(res).not.toBeNull();
    expect(res!.matchCount).toBe(1);
    expect(Array.from(res!.includeIds)).toEqual(["r1"]);
  });

  it("returns empty includeIds when nothing matches", () => {
    const elements = [frame("f1", "Card", [rect("r1", "Bg")])];
    const res = filterLayerTree(elements, "nonexistent");
    expect(res).not.toBeNull();
    expect(res!.matchCount).toBe(0);
    expect(res!.includeIds.size).toBe(0);
    expect(res!.expandIds.size).toBe(0);
  });

  it("opens, increments focus tick, and closes layer search signals", () => {
    closeLayerSearch();
    const initialTick = layerSearchFocusTick.peek();
    expect(layerSearchOpen.peek()).toBe(false);

    openLayerSearch();
    expect(layerSearchOpen.peek()).toBe(true);
    expect(layerSearchFocusTick.peek()).toBe(initialTick + 1);

    openLayerSearch();
    expect(layerSearchFocusTick.peek()).toBe(initialTick + 2);

    closeLayerSearch();
    expect(layerSearchOpen.peek()).toBe(false);
  });

  it("activates layer search on Cmd+F and Ctrl+F, even from an input", () => {
    const onOpenLayerSearch = vi.fn();
    const ctx = makeShortcutCtx({ onOpenLayerSearch });

    const cmdF = makeFakeKeyEvent({ key: "f", metaKey: true });
    expect(handleShortcut(cmdF, ctx)).toBe(true);
    expect(onOpenLayerSearch).toHaveBeenCalledTimes(1);
    expect(cmdF.preventDefault).toHaveBeenCalled();
    expect(cmdF.stopPropagation).toHaveBeenCalled();

    const ctrlF = makeFakeKeyEvent({
      key: "F",
      ctrlKey: true,
      target: { tagName: "INPUT" }
    });
    expect(handleShortcut(ctrlF, ctx)).toBe(true);
    expect(onOpenLayerSearch).toHaveBeenCalledTimes(2);
  });

  it("does not intercept plain F or Cmd+Shift+F or presentation mode", () => {
    const onOpenLayerSearch = vi.fn();
    const setActiveTool = vi.fn();
    const ctx = makeShortcutCtx({ onOpenLayerSearch, setActiveTool });

    const plainF = makeFakeKeyEvent({ key: "f" });
    handleShortcut(plainF, ctx);
    expect(onOpenLayerSearch).not.toHaveBeenCalled();
    expect(setActiveTool).toHaveBeenCalledWith("frame");

    const cmdShiftF = makeFakeKeyEvent({ key: "f", metaKey: true, shiftKey: true });
    expect(handleShortcut(cmdShiftF, ctx)).toBe(false);
    expect(onOpenLayerSearch).not.toHaveBeenCalled();
  });
});
