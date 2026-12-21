import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import { getActivePage } from "../src/core/dsl/document-ops";
import { layoutOf } from "../src/core/dsl/layout-flat";
import { applyOps } from "../src/plugins/_shared/agent-core/ops/apply-ops";
import { parseLenientToolJson } from "../src/plugins/agent/transport/tool-json";
import type { FrameElement, TextElement } from "../src/core/dsl/types";

function makeDoc() {
  const doc = createEmptyDocument();
  doc.pages[0].children = [
    {
      id: "flex_card",
      type: "frame",
      name: "Flex Card",
      x: 0,
      y: 0,
      width: 320,
      height: 200,
      display: "flex",
      "flex-direction": "column",
      gap: 12,
      padding: 16,
      fills: [{ type: "solid", color: "#1A1C24" }],
      children: [
        {
          id: "title",
          type: "text",
          name: "Title",
          x: 0,
          y: 0,
          width: 120,
          height: 24,
          content: "Hello",
          fills: [{ type: "solid", color: "#FFFFFF" }],
          style: { fontFamily: "Inter", fontSize: 16, fontWeight: 600, lineHeight: 1.4, align: "left" }
        } as TextElement
      ]
    } as FrameElement
  ];
  return doc;
}

describe("Phase 0 agent-log regressions", () => {
  it("patch { display: 'none' } hides flex frame while preserving autoLayout", () => {
    const res = applyOps(makeDoc(), [{ op: "patch", targetId: "flex_card", props: { display: "none" } }]);
    expect(res.outcomes[0].ok).toBe(true);
    const card = getActivePage(res.doc).children[0] as FrameElement;
    expect(card.visible).toBe(false);
    expect(layoutOf(card)).toEqual(expect.objectContaining({ mode: "flex", direction: "column", gap: 12 }));
  });

  it("patch { display: 'none', background: '#000' } keeps flex autoLayout and updates background", () => {
    const res = applyOps(makeDoc(), [{ op: "patch", targetId: "flex_card", props: { display: "none", background: "#000000" } }]);
    expect(res.outcomes[0].ok).toBe(true);
    const card = getActivePage(res.doc).children[0] as FrameElement;
    expect(card.visible).toBe(false);
    expect(layoutOf(card)).toEqual(expect.objectContaining({ mode: "flex", direction: "column" }));
    expect(card.fills).toEqual([{ type: "solid", color: "#000000" }]);
  });

  it("absorbs align, fill, container font-family, and inferred missing type without rejecting", () => {
    const res = applyOps(makeDoc(), [
      {
        op: "insert",
        element: {
          id: "screen_inferred",
          name: "Screen",
          width: 390,
          height: 844,
          display: "flex",
          "flex-direction": "column",
          align: "center",
          fill: ["#0E0F14"],
          "font-family": "Noto Sans",
          children: [
            { id: "child_txt", content: "Alarm", "font-size": 20, fill: "#F5F6FA" },
            { id: "child_explicit", content: "Keep", "font-family": "Mono", "font-size": 14 }
          ]
        }
      }
    ]);
    expect(res.outcomes[0].ok).toBe(true);
    const screen = getActivePage(res.doc).children.find((e) => e.id === "screen_inferred") as FrameElement;
    expect(screen.type).toBe("frame");
    expect(layoutOf(screen)?.align).toBe("center");
    expect(screen.fills).toEqual([{ type: "solid", color: "#0E0F14" }]);
    const t1 = screen.children[0] as TextElement;
    const t2 = screen.children[1] as TextElement;
    expect(t1.type).toBe("text");
    expect(t1.style.fontFamily).toBe("Noto Sans");
    expect(t1.fills).toEqual([{ type: "solid", color: "#F5F6FA" }]);
    expect(t2.style.fontFamily).toBe("Mono");
  });

  it("patches text element fill alias onto ink fills", () => {
    const res = applyOps(makeDoc(), [{ op: "patch", targetId: "title", props: { fill: "#FF9F0A" } }]);
    expect(res.outcomes[0].ok).toBe(true);
    const card = getActivePage(res.doc).children[0] as FrameElement;
    const title = card.children[0] as TextElement;
    expect(title.fills).toEqual([{ type: "solid", color: "#FF9F0A" }]);
  });

  it("returns actionable hint when batch-patch combines fills and color", () => {
    const res = applyOps(makeDoc(), [
      {
        op: "batch-patch",
        targetIds: ["flex_card", "title"],
        props: { fills: [{ type: "solid", color: "#222222" }], color: "#FFFFFF" }
      }
    ]);
    expect(res.outcomes[0].ok).toBe(false);
    expect(res.outcomes[0].detail).toContain("fills");
    expect(res.outcomes[0].detail).toContain("color");
    expect(res.outcomes[0].detail).toContain('query: { type: "text" }');
  });

  it("recovers swapped closers and single missing closer while rejecting corrupt payloads", () => {
    const swapped = parseLenientToolJson('{"ops":[{"op":"patch","targetId":"a","props":{"gap":8}}]}'.replace("}]}", "]}}").replace("props\":{\"gap\":8}}]}", "props\":{\"gap\":8}]}}"));
    expect(swapped.ok).toBe(true);

    const missingBrace = parseLenientToolJson('{"ops":[{"op":"patch","targetId":"a","props":{"gap":8}]');
    expect(missingBrace.ok).toBe(true);

    const missingEof = parseLenientToolJson('{"ops":[{"op":"patch","targetId":"a","props":{"gap":8}}]');
    expect(missingEof.ok).toBe(true);

    const corrupt = parseLenientToolJson('{"ops":[{"op":"patch","targetId":"unterminated');
    expect(corrupt.ok).toBe(false);
  });
});
