import { describe, expect, it, vi } from "vitest";
import { paintTextNode } from "../src/core/engine/canvas2d-text";
import { baselineOffsetOf } from "../src/core/geometry/text-measure";
import { resolveDynamicLineHeight } from "../src/core/compile";
import { reconcileSpansOnTextChange, spanRangeMixed } from "../src/core/interactions/text-spans";
import { SvgTextNode } from "../src/ui/canvas/SvgTextNode";
import { hitTestOnPathCharIndex, measureOnPathCaret, OnPathTextCaret, OnPathTextInput } from "../src/ui/canvas/OnPathTextCaret";
import type { TextElement } from "../src/core/dsl/types";
import type { NodeRenderContext } from "../src/ui/canvas/NodeRenderContext";

function mock2DContext() {
  const calls: Array<{ op: string; args: unknown[]; fillStyle: unknown; font: string }> = [];
  const ctx: any = {
    font: "",
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    globalAlpha: 1,
    textBaseline: "alphabetic",
    textAlign: "left",
    letterSpacing: "0px",
    save: vi.fn(),
    restore: vi.fn(),
    measureText: (text: string) => ({ width: text.length * 10 }),
    fillText: (text: string, x: number, y: number) => {
      calls.push({ op: "fillText", args: [text, x, y], fillStyle: ctx.fillStyle, font: ctx.font });
    },
    strokeText: (text: string, x: number, y: number) => {
      calls.push({ op: "strokeText", args: [text, x, y], fillStyle: ctx.fillStyle, font: ctx.font });
    },
    fillRect: (x: number, y: number, w: number, h: number) => {
      calls.push({ op: "fillRect", args: [x, y, w, h], fillStyle: ctx.fillStyle, font: ctx.font });
    }
  };
  return { ctx, calls };
}

function makeCtx(overrides: Partial<NodeRenderContext> = {}): NodeRenderContext {
  return {
    docRef: { current: { pages: [], activePageId: "p1", canvas: { width: 800, height: 600 } } as any },
    zoom: 1,
    rasterScale: 1,
    worldBounds: new Map(),
    viewportBox: null,
    selectedIds: new Set(),
    setSelectedIds: vi.fn(),
    activeTool: "select",
    dragOverFrameId: null,
    editingCanvasTextId: null,
    canvasTextDraft: "Curved Text",
    setCanvasTextDraft: vi.fn(),
    canvasTextInputRef: { current: null },
    onElementMouseDown: vi.fn(),
    onStartCanvasTextEdit: vi.fn(),
    onTextSelect: vi.fn(),
    onCommitCanvasText: vi.fn(),
    onCancelCanvasText: vi.fn(),
    onPathGuides: new Map(),
    ...overrides
  };
}

describe("Canvas 2D partial text spans rendering", () => {
  it("renders a single styled span instead of ignoring el.spans.length === 1", () => {
    const { ctx, calls } = mock2DContext();
    const el: TextElement = {
      id: "t1",
      type: "text",
      name: "Title",
      x: 0,
      y: 0,
      width: 240,
      height: 40,
      content: "Hello",
      fills: [{ type: "solid", color: "#000000" }],
      style: { fontFamily: "Inter", fontSize: 24, fontWeight: 400, color: "#000000" },
      spans: [{ text: "Hello", style: { color: "#ff0000", fontWeight: 700, fontStyle: "italic" } }]
    };

    paintTextNode(ctx, el, el.fills ?? [], [], 1, () => null);

    const draw = calls.find((c) => c.op === "fillText");
    expect(draw).toBeDefined();
    expect(draw?.args[0]).toBe("Hello");
    expect(draw?.fillStyle).toBe("#ff0000");
    expect(draw?.font).toContain("italic");
    expect(draw?.font).toContain("700");
  });

  it("respects fontStyle normal and empty textDecoration overrides on partial spans", () => {
    const { ctx, calls } = mock2DContext();
    const el: TextElement = {
      id: "t2",
      type: "text",
      name: "Mixed",
      x: 0,
      y: 0,
      width: 300,
      height: 40,
      content: "Hello World",
      fills: [{ type: "solid", color: "#111111" }],
      style: {
        fontFamily: "Inter",
        fontSize: 24,
        fontWeight: 400,
        fontStyle: "italic",
        textDecoration: ["underline"],
        color: "#111111"
      },
      spans: [
        { text: "Hello", style: { fontStyle: "normal", textDecoration: [] } },
        { text: " World" }
      ]
    };

    paintTextNode(ctx, el, el.fills ?? [], [], 1, () => null);

    const texts = calls.filter((c) => c.op === "fillText");
    expect(texts).toHaveLength(2);
    expect(texts[0].font).not.toContain("italic");
    expect(texts[1].font).toContain("italic");

    const rects = calls.filter((c) => c.op === "fillRect");
    expect(rects).toHaveLength(1);
  });

  it("aligns rich-line baseline to the tallest span on the line to match DOM editing", () => {
    const { ctx, calls } = mock2DContext();
    const el: TextElement = {
      id: "t3",
      type: "text",
      name: "MixedSize",
      x: 0,
      y: 0,
      width: 400,
      height: 80,
      content: "AB",
      fills: [{ type: "solid", color: "#000000" }],
      style: { fontFamily: "Inter", fontSize: 24, fontWeight: 400, color: "#000000" },
      spans: [
        { text: "A" },
        { text: "B", style: { fontSize: 64 } }
      ]
    };

    paintTextNode(ctx, el, el.fills ?? [], [], 1, () => null);

    const lineHeight = resolveDynamicLineHeight(64, undefined);
    const expectedY = baselineOffsetOf({
      fontFamily: "Inter",
      fontSize: 64,
      fontWeight: 400,
      lineHeight
    });
    const texts = calls.filter((c) => c.op === "fillText");
    expect(texts).toHaveLength(2);
    expect(texts[0].args[2]).toBeCloseTo(expectedY, 2);
    expect(texts[1].args[2]).toBeCloseTo(expectedY, 2);
  });
});

describe("SvgTextNode selection & inline editing guards", () => {
  it("prevents foreignObject mousedown from hijacking regular text editing", () => {
    const onElementMouseDown = vi.fn();
    const stopPropagation = vi.fn();
    const el: TextElement = {
      id: "t_norm",
      type: "text",
      name: "Body",
      x: 10,
      y: 20,
      width: 240,
      height: 60,
      content: "Hello World",
      fills: [{ type: "solid", color: "#000000" }],
      style: { fontFamily: "Inter", fontSize: 24, fontWeight: 400, color: "#000000" }
    };

    const editingVnode = SvgTextNode({
      el,
      isEditingText: true,
      activeFills: el.fills ?? [],
      activeStrokes: [],
      fillLayerIndex: (_f, i) => i,
      strokeLayerIndex: (_s, i) => i,
      ctx: makeCtx({ onElementMouseDown })
    }) as any;

    editingVnode.props.onMouseDown({ stopPropagation });
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(onElementMouseDown).not.toHaveBeenCalled();
  });

  it("enables full glyph-cell selection when idle and isolates textarea when editing text on path", () => {
    const onElementMouseDown = vi.fn();
    const onTextSelect = vi.fn();
    const el: TextElement = {
      id: "tp1",
      type: "text",
      name: "Text on Arc",
      x: 100,
      y: 100,
      width: 240,
      height: 48,
      content: "Curved Text",
      fills: [{ type: "solid", color: "#000000" }],
      style: { fontFamily: "Inter", fontSize: 24, fontWeight: 400, color: "#000000" },
      onPath: { pathId: "arc1", startOffset: 0 }
    };

    const idleFrag = SvgTextNode({
      el,
      isEditingText: false,
      activeFills: el.fills ?? [],
      activeStrokes: [],
      fillLayerIndex: (_f, i) => i,
      strokeLayerIndex: (_s, i) => i,
      ctx: makeCtx({ onElementMouseDown })
    }) as any;
    const idleText = idleFrag.props.children[0];
    expect(idleText.props.style.pointerEvents).toBe("all");
    idleText.props.onMouseDown({ stopPropagation: vi.fn() });
    expect(onElementMouseDown).toHaveBeenCalledTimes(1);

    onElementMouseDown.mockClear();
    const stopPropagation = vi.fn();
    const editFrag = SvgTextNode({
      el,
      isEditingText: true,
      activeFills: el.fills ?? [],
      activeStrokes: [],
      fillLayerIndex: (_f, i) => i,
      strokeLayerIndex: (_s, i) => i,
      ctx: makeCtx({ onElementMouseDown, onTextSelect })
    }) as any;

    const editText = editFrag.props.children[0];
    const editFo = editFrag.props.children[1];
    const inputVnode = editFo.props.children;

    expect(editText.props.style.pointerEvents).toBe("none");
    editText.props.onMouseDown({ stopPropagation });
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(onElementMouseDown).not.toHaveBeenCalled();

    expect(editFo.props.style.pointerEvents).toBe("auto");
    expect(inputVnode?.type).toBe(OnPathTextInput);
    expect(inputVnode.props.onSelectRange).toBe(onTextSelect);
    const caretVnode = editFrag.props.children[2];
    expect(caretVnode?.type).toBe(OnPathTextCaret);
  });

  it("measures text-on-path caret position and rotation at cursor index", () => {
    const mockText: any = {
      getNumberOfChars: () => 5,
      getStartPositionOfChar: (i: number) => ({ x: 10 + i * 12, y: 20 + i * 2 }),
      getEndPositionOfChar: (i: number) => ({ x: 22 + i * 12, y: 22 + i * 2 }),
      getRotationOfChar: (i: number) => i * 15
    };
    const mid = measureOnPathCaret(
      mockText,
      { selectionStart: 2, selectionEnd: 2, selectionDirection: "forward" } as any,
      "guide_1",
      0,
      24,
      0,
      0
    );
    expect(mid).toEqual({ x: 34, y: 24, rot: 30 });

    const end = measureOnPathCaret(
      mockText,
      { selectionStart: 5, selectionEnd: 5, selectionDirection: "forward" } as any,
      "guide_1",
      0,
      24,
      0,
      0
    );
    expect(end).toEqual({ x: 70, y: 30, rot: 60 });

    const backward = measureOnPathCaret(
      mockText,
      { selectionStart: 1, selectionEnd: 4, selectionDirection: "backward" } as any,
      "guide_1",
      0,
      24,
      0,
      0
    );
    expect(backward).toEqual({ x: 22, y: 22, rot: 15 });

    const emptyFallback = measureOnPathCaret(
      { getNumberOfChars: () => 0 } as any,
      null,
      "missing_guide",
      0,
      20,
      50,
      80
    );
    expect(emptyFallback).toEqual({ x: 50, y: 97, rot: 0 });
  });

  it("detects mixed font family across custom and inherited spans and keeps middle CJK edits in place", () => {
    const el: TextElement = {
      id: "t_mix",
      type: "text",
      name: "MixedFont",
      x: 0,
      y: 0,
      width: 240,
      height: 40,
      content: "Hello World",
      fills: [{ type: "solid", color: "#000000" }],
      style: { fontFamily: "Inter", fontSize: 24, fontWeight: 400, color: "#000000" },
      spans: [
        { text: "Hello", style: { fontFamily: "Georgia" } },
        { text: " World" }
      ]
    };

    const mixed = spanRangeMixed(
      el,
      { start: 0, end: 11 },
      (st) => st?.fontFamily ?? (el.style?.fontFamily || "Inter")
    );
    expect(mixed).toBe(true);

    const nextSpans = reconcileSpansOnTextChange(
      el.spans,
      "Hello World",
      "Hello中文 World",
      { start: 5, end: 5 }
    );
    expect(nextSpans).toEqual([
      { text: "Hello中文", style: { fontFamily: "Georgia" } },
      { text: " World", style: undefined }
    ]);
  });

  it("hit-tests click coordinates on curved text-on-path glyphs to exact caret index", () => {
    const mockText: any = {
      getNumberOfChars: () => 3,
      getScreenCTM: () => ({
        inverse: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })
      }),
      getStartPositionOfChar: (i: number) =>
        i === 0 ? { x: 0, y: 20 } : i === 1 ? { x: 12, y: 20 } : { x: 100, y: 0 },
      getEndPositionOfChar: (i: number) =>
        i === 0 ? { x: 12, y: 20 } : i === 1 ? { x: 24, y: 20 } : { x: 100, y: 12 },
      getRotationOfChar: (i: number) => (i === 2 ? 90 : 0)
    };

    expect(hitTestOnPathCharIndex(mockText, 2, 12, 24)).toBe(0);
    expect(hitTestOnPathCharIndex(mockText, 10, 12, 24)).toBe(1);
    expect(hitTestOnPathCharIndex(mockText, 22, 12, 24)).toBe(2);
    expect(hitTestOnPathCharIndex(mockText, 108, 2, 24)).toBe(2);
    expect(hitTestOnPathCharIndex(mockText, 108, 10, 24)).toBe(3);
  });
});
