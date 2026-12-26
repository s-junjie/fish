import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import { getActivePage } from "../src/core/dsl/document-ops";
import { layoutOf } from "../src/core/dsl/layout-flat";
import { geometryReport } from "../src/core/geometry-report";
import { applyOps } from "../src/plugins/_shared/agent-core/ops/apply-ops";
import { runFlatDslBatches } from "../src/plugins/agent/engine/dsl-exec";
import { buildLayoutWarnings } from "../src/plugins/agent/engine/layout-receipt";
import { sanitizeForLog } from "../src/plugins/agent/engine/run-log";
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

  it("anchors bottom-only absolute child to bottom instead of stretching from y=0", () => {
    const res = applyOps(createEmptyDocument(), [
      {
        op: "insert",
        element: {
          id: "screen",
          type: "frame",
          width: 390,
          height: 844,
          display: "flex",
          "flex-direction": "column"
        }
      },
      {
        op: "insert",
        parentId: "screen",
        element: {
          id: "tab",
          type: "frame",
          width: 390,
          height: 86,
          position: "absolute",
          bottom: 0
        }
      }
    ]);
    expect(res.outcomes.every((o) => o.ok)).toBe(true);
    const screen = getActivePage(res.doc).children[0] as FrameElement;
    const tab = screen.children[0] as FrameElement;
    expect(tab.y).toBe(758);
    expect(tab.constraints).toEqual({ vertical: "bottom" });
  });

  it("keeps flex column child fit-content inside a fit-content flex row", () => {
    const res = applyOps(createEmptyDocument(), [
      {
        op: "insert",
        element: {
          id: "stats",
          type: "frame",
          width: 390,
          display: "flex",
          "flex-direction": "row",
          gap: 10,
          padding: 24
        }
      },
      {
        op: "insert",
        parentId: "stats",
        element: {
          id: "card",
          type: "frame",
          "flex-grow": 1,
          display: "flex",
          "flex-direction": "column",
          gap: 6,
          padding: 12,
          fills: [{ type: "solid", color: "#151A21" }]
        }
      },
      {
        op: "insert",
        parentId: "card",
        element: {
          id: "val",
          type: "text",
          content: "28",
          "font-size": 22
        }
      }
    ]);
    expect(res.outcomes.every((o) => o.ok)).toBe(true);
    const stats = getActivePage(res.doc).children[0] as FrameElement;
    const card = stats.children[0] as FrameElement;
    expect(card.sizing?.height).toBe("fit-content");
    const warnings = buildLayoutWarnings(res.doc, new Set(["stats", "card", "val"]));
    expect(warnings.some((w) => w.startsWith("zero-size:"))).toBe(false);
  });

  it("gives accurate hints for rect overflow and zero-size flex containers", () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      {
        id: "trackwrap",
        type: "frame",
        name: "Trackwrap",
        x: 0,
        y: 0,
        width: 342,
        height: 10,
        children: [
          {
            id: "marker",
            type: "rect",
            name: "Marker",
            x: 44,
            y: -5,
            width: 4,
            height: 20,
            fills: [{ type: "solid", color: "#FFFFFF" }]
          }
        ]
      } as FrameElement,
      {
        id: "empty_flex",
        type: "frame",
        name: "EmptyFlex",
        x: 0,
        y: 100,
        width: 100,
        height: 0,
        display: "flex",
        "flex-direction": "column",
        fills: [{ type: "solid", color: "#151A21" }],
        children: [
          {
            id: "zero_child",
            type: "rect",
            x: 0,
            y: 0,
            width: 0,
            height: 0
          }
        ]
      } as FrameElement
    ];
    const over = geometryReport(doc).find((f) => f.kind === "overflow" && f.elementId === "marker");
    expect(over).toBeTruthy();
    expect(over!.message).not.toContain("200px minimum box");
    const warnings = buildLayoutWarnings(doc, new Set(["empty_flex"]));
    const zero = warnings.find((w) => w.startsWith("zero-size: #empty_flex"));
    expect(zero).toBeTruthy();
    expect(zero).not.toContain("add display: flex");
    expect(zero).toContain("give its children explicit sizes");
  });

  it("explains text padding limitations and suppresses unresolved-child noise for failed blocks", async () => {
    const run = await runFlatDslBatches(createEmptyDocument(), [
      {
        code: `#row frame { width: 200px; display: flex; flex-direction: row; children: #pill; }
#pill text { content: 'OK'; padding: 3px 6px; }`
      }
    ]);
    expect(run.failedCount).toBe(1);
    expect(run.failed[0].error).toContain("not supported on text");
    expect(run.failed[0].error).toContain("wrap it in a frame");
    expect(run.failed[0].error).not.toContain('set display "flex" or "grid"');
    expect(run.warnings.some((w) => w.includes("unresolved child #pill"))).toBe(false);
  });

  it("preserves DSL strings longer than 8000 chars in run logs", () => {
    const longDsl = "a".repeat(12000);
    expect(sanitizeForLog(longDsl)).toBe(longDsl);
  });
});
