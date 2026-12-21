import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import { executeFishDslFences } from "../src/plugins/agent/engine/dsl-turn";
import { getStrings } from "../src/plugins/agent/i18n";

function replay(text: string) {
  return executeFishDslFences({
    turnText: text,
    currentDoc: createEmptyDocument(),
    roundNum: 12,
    strings: getStrings("en"),
    traces: [],
    timeline: []
  });
}

describe("npp12 log replay regressions", () => {
  it("reports a missing @page target with existing pages and keeps only token blocks", async () => {
    const text = [
      "```fish",
      '@page "Clock App";',
      ":root { --bg: #08090D; }",
      '#s1 frame "01 · Time" { width: 390px; height: 844px; }',
      "#st1 { width: 10px; height: 10px; }",
      "```"
    ].join("\n");
    const res = await replay(text);
    expect(res.found).toBe(true);
    expect(res.appliedCount).toBe(1);
    expect(res.doc.tokens?.map((t) => t.name)).toEqual(["bg"]);
    expect(res.doc.pages[0].children).toHaveLength(0);
    expect(res.feedbackText).toContain('no page matching "Clock App"');
    expect(res.feedbackText).toContain("Page 1");
    expect(res.feedbackText).toContain("Omit @page");
    expect(res.feedbackText).toContain("more like this");
    expect(res.feedbackText!.split("\n").length).toBeLessThan(10);
  });

  it("explains bare #id patch failures and groups repeated lines", async () => {
    const text = [
      "```fish",
      '#s1 frame "01 · Time" { width: 390px; height: 844px; children: #st1, #st2, #st3; }',
      "#st1 { width: 10px; height: 10px; }",
      "#st2 { width: 10px; height: 10px; }",
      "#st3 { width: 10px; height: 10px; }",
      "```"
    ].join("\n");
    const res = await replay(text);
    expect(res.appliedCount).toBe(1);
    expect(res.failedCount).toBe(3);
    expect(res.doc.pages[0].children.map((e) => e.id)).toEqual(["s1"]);
    expect(res.feedbackText).toContain("add its type");
    expect(res.feedbackText).toContain("(+2 more like this)");
    expect(res.feedbackText!.split("\n").length).toBeLessThan(8);
  });

  it("hints braces for header declarations such as #id children", async () => {
    const text = ["```fish", "#w1 children: #w1L, #w1T;", "```"].join("\n");
    const res = await replay(text);
    expect(res.found).toBe(true);
    expect(res.hadFailures).toBe(true);
    expect(res.feedbackText).toContain("missing");
    expect(res.feedbackText).toContain("Wrap declarations in braces");
  });

  it("hints justify-content and creation-time parent linkage for stray margin auto", async () => {
    const text = [
      "```fish",
      '#footer frame "Footer" { width: 100%; display: flex; flex-direction: row; margin-top: auto; }',
      "```"
    ].join("\n");
    const res = await replay(text);
    expect(res.hadFailures).toBe(true);
    expect(res.feedbackText).toContain("margin: \"auto\"");
    expect(res.feedbackText).toContain("justify-content");
    expect(res.feedbackText).toContain("in #parent");
  });
});
