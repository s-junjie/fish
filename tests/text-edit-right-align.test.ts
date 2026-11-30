import { describe, it, expect, beforeEach } from "vitest";
import type { FrameElement, TextElement } from "../src/core/dsl/types";
import { flattenLayout } from "../src/core/dsl/layout-flat";
import { setTextMeasurer } from "../src/core/geometry/text-measure";
import { anchorTextBoxRightEdge, isTextInAutoLayout, resolveTextEditBox } from "../src/core/layout/text-edit-box";
import { SvgTextNode } from "../src/ui/canvas/SvgTextNode";
import type { NodeRenderContext } from "../src/ui/canvas/NodeRenderContext";

const round2 = (n: number): number => Math.round(n * 100) / 100;

const measurer = (content: string, spec: { fontSize: number; lineHeight: number }, availableWidth: number) => {
  const advance = spec.fontSize * 0.5;
  const lines = content.split("\n");
  let maxW = 0;
  let totalLines = 0;
  for (const line of lines) {
    const w = line.length * advance;
    maxW = Math.max(maxW, w);
    if (Number.isFinite(availableWidth) && availableWidth > 0 && w > availableWidth) {
      totalLines += Math.ceil(w / availableWidth);
    } else {
      totalLines += 1;
    }
  }
  const width = Number.isFinite(availableWidth) && availableWidth > 0 ? Math.min(maxW, availableWidth) : maxW;
  return { width: round2(width), height: round2(totalLines * spec.lineHeight), lines: totalLines };
};

const makeText = (over: Partial<TextElement> = {}): TextElement =>
  ({
    id: "t1",
    type: "text",
    name: "t1",
    x: 200,
    y: 100,
    width: 50,
    height: 28,
    content: "Hello",
    sizing: { width: "fit-content", height: "fit-content" },
    style: { fontFamily: "Inter", fontSize: 20, lineHeight: "28px", align: "right", color: "#000000" },
    ...over
  }) as TextElement;

const ctx = () =>
  ({
    canvasTextInputRef: { current: null },
    canvasTextDraft: "",
    setCanvasTextDraft: () => {},
    onCommitCanvasText: () => {},
    onCancelCanvasText: () => {},
    onElementMouseDown: () => {},
    onPathGuides: new Map()
  }) as unknown as NodeRenderContext;

describe("right-aligned text edit box anchoring", () => {
  beforeEach(() => {
    setTextMeasurer(measurer);
  });

  it("keeps the right edge fixed and shifts left edge leftward when text grows", () => {
    const prev = makeText({ x: 200, width: 50, content: "Hello" });
    const rightEdge = prev.x + prev.width;
    const next = resolveTextEditBox(prev, { ...prev, content: "Hello World" }, false);

    expect(next.width).toBe(110);
    expect(next.x).toBe(140);
    expect(next.x + next.width).toBe(rightEdge);
  });

  it("keeps the right edge fixed and shifts left edge rightward when text shrinks or empties", () => {
    const prev = makeText({ x: 140, width: 110, content: "Hello World" });
    const rightEdge = prev.x + prev.width;

    const shorter = resolveTextEditBox(prev, { ...prev, content: "Hi" }, false);
    expect(shorter.width).toBe(20);
    expect(shorter.x).toBe(230);
    expect(shorter.x + shorter.width).toBe(rightEdge);

    const empty = resolveTextEditBox(shorter, { ...shorter, content: "" }, false);
    expect(empty.width).toBe(0);
    expect(empty.x).toBe(250);
    expect(empty.x + empty.width).toBe(rightEdge);

    const retyped = resolveTextEditBox(empty, { ...empty, content: "ABC" }, false);
    expect(retyped.width).toBe(30);
    expect(retyped.x).toBe(220);
    expect(retyped.x + retyped.width).toBe(rightEdge);
  });

  it("stops shifting left once maxWidth is reached and wraps downward", () => {
    const prev = makeText({
      x: 200,
      width: 50,
      content: "Hello",
      sizing: { width: "fit-content", height: "fit-content", maxWidth: 100 }
    });
    const rightEdge = prev.x + prev.width;

    const wrapped = resolveTextEditBox(prev, { ...prev, content: "Hello World!" }, false);
    expect(wrapped.width).toBe(100);
    expect(wrapped.x).toBe(150);
    expect(wrapped.x + wrapped.width).toBe(rightEdge);
    expect(wrapped.height).toBe(56);
  });

  it("leaves fixed-width and non-right-aligned text x unchanged", () => {
    const fixed = makeText({ x: 200, width: 120, sizing: { width: "fixed", height: "fit-content" } });
    const fixedNext = resolveTextEditBox(fixed, { ...fixed, content: "Hello World!" }, false);
    expect(fixedNext.x).toBe(200);
    expect(fixedNext.width).toBe(120);

    const left = makeText({
      x: 200,
      width: 50,
      style: { fontFamily: "Inter", fontSize: 20, lineHeight: "28px", align: "left", color: "#000000" }
    });
    const leftNext = resolveTextEditBox(left, { ...left, content: "Hello World" }, false);
    expect(leftNext.x).toBe(200);
    expect(leftNext.width).toBe(110);
  });

  it("preserves the rotated top-right world corner when rotated", () => {
    const prev = makeText({ x: 200, y: 100, width: 50, height: 28, rotation: 90, content: "Hello" });
    const topRightWorld = (el: TextElement) => {
      const cx = el.x + el.width / 2;
      const cy = el.y + el.height / 2;
      const rad = ((el.rotation || 0) * Math.PI) / 180;
      const lx = el.width / 2;
      const ly = -el.height / 2;
      return {
        x: round2(cx + lx * Math.cos(rad) - ly * Math.sin(rad)),
        y: round2(cy + lx * Math.sin(rad) + ly * Math.cos(rad))
      };
    };

    const next = resolveTextEditBox(prev, { ...prev, content: "Hello World" }, false);
    expect(next.width).toBe(110);
    expect(topRightWorld(next)).toEqual(topRightWorld(prev));
  });

  it("skips manual x anchoring for in-flow children of auto-layout frames, but anchors absolute ones", () => {
    const inFlow = makeText({ id: "t_flow" });
    const abs = makeText({ id: "t_abs", position: "absolute" });
    const flexFrame: FrameElement = {
      id: "f1",
      type: "frame",
      name: "f1",
      x: 0,
      y: 0,
      width: 400,
      height: 200,
      children: [inFlow, abs],
      ...flattenLayout({ mode: "flex", direction: "column", align: "start" })
    };
    const plainFrame: FrameElement = {
      id: "f2",
      type: "frame",
      name: "f2",
      x: 0,
      y: 0,
      width: 400,
      height: 200,
      children: [makeText({ id: "t_plain" })]
    };

    expect(isTextInAutoLayout([flexFrame], inFlow)).toBe(true);
    expect(isTextInAutoLayout([flexFrame], abs)).toBe(false);
    expect(isTextInAutoLayout([plainFrame], plainFrame.children[0])).toBe(false);
    expect(anchorTextBoxRightEdge(inFlow, { ...inFlow, width: 100 }).x).toBe(150);
    expect(resolveTextEditBox(inFlow, { ...inFlow, content: "Hello World" }, true).x).toBe(200);
  });

  it("pins flex alignment to the right edge and foreignObject right edge when width < 1 while editing", () => {
    const node = SvgTextNode({
      el: makeText({ x: 250, width: 0, content: "" }),
      isEditingText: true,
      activeFills: [{ type: "solid", color: "#000000" }],
      activeStrokes: [],
      fillLayerIndex: () => 0,
      strokeLayerIndex: () => 0,
      ctx: ctx()
    }) as any;

    expect(node.props.x).toBe(249);
    expect(node.props.width).toBe(1);
    const wrapper = node.props.children;
    expect(wrapper.props.style.alignItems).toBe("flex-end");
    expect(wrapper.props.children.props.noSoftWrap).toBe(true);
  });
});
