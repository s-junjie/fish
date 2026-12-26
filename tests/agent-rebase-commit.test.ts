import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument, FrameElement, TextElement } from "../src/core/dsl/types";
import { findElementById } from "../src/core/geometry/tree-ops";
import {
  applyScopedRedo,
  applyScopedUndo,
  buildScopedCompareDoc,
  captureScopedReceipt,
  mergeScopedReceipts,
  rebaseScopedDoc
} from "../src/plugins/agent/engine/rebase-commit";

function cloneDoc(doc: DesignDocument): DesignDocument {
  return JSON.parse(JSON.stringify(doc)) as DesignDocument;
}

function makeBaseDoc(): DesignDocument {
  const doc = createEmptyDocument();
  const textA: TextElement = {
    id: "text_a",
    type: "text",
    name: "Title A",
    x: 16,
    y: 16,
    width: 180,
    height: 28,
    content: "Old A",
    style: { fontSize: 16, fontFamily: "Inter, sans-serif", fontWeight: 500, color: "#14171D" }
  };
  const frameA: FrameElement = {
    id: "frame_a",
    type: "frame",
    name: "Pricing",
    x: 0,
    y: 0,
    width: 360,
    height: 300,
    children: [textA]
  };
  const textB: TextElement = {
    id: "text_b",
    type: "text",
    name: "Title B",
    x: 16,
    y: 16,
    width: 180,
    height: 28,
    content: "Old B",
    style: { fontSize: 16, fontFamily: "Inter, sans-serif", fontWeight: 500, color: "#14171D" }
  };
  const frameB: FrameElement = {
    id: "frame_b",
    type: "frame",
    name: "Onboarding",
    x: 420,
    y: 0,
    width: 360,
    height: 240,
    children: [textB]
  };
  doc.pages[0].children = [frameA, frameB];
  return doc;
}

describe("rebaseScopedDoc & scoped undo/redo", () => {
  it("merges concurrent disjoint edits without clobbering sibling changes", () => {
    const base = makeBaseDoc();
    const agentADoc = cloneDoc(base);
    ((agentADoc.pages[0].children[0] as FrameElement).children[0] as TextElement).content = "New A";

    const agentBDoc = cloneDoc(base);
    ((agentBDoc.pages[0].children[1] as FrameElement).children[0] as TextElement).content = "New B";

    const afterA = rebaseScopedDoc(base, base, agentADoc, {
      kind: "subtree",
      pageId: base.pages[0].id,
      elementId: "frame_a"
    });
    const afterAB = rebaseScopedDoc(afterA, base, agentBDoc, {
      kind: "subtree",
      pageId: base.pages[0].id,
      elementId: "frame_b"
    });

    const aNode = findElementById(afterAB.pages[0].children, "text_a") as TextElement;
    const bNode = findElementById(afterAB.pages[0].children, "text_b") as TextElement;
    expect(aNode.content).toBe("New A");
    expect(bNode.content).toBe("New B");
  });

  it("supports symmetrical per-worker undo and redo without reverting unrelated edits", () => {
    const base = makeBaseDoc();
    const agentADoc = cloneDoc(base);
    ((agentADoc.pages[0].children[0] as FrameElement).children[0] as TextElement).content = "Agent A";
    const receiptA = captureScopedReceipt("r_a", base, agentADoc, undefined, "frame_a");

    const withA = rebaseScopedDoc(base, base, agentADoc);
    const withAAndHumanB = cloneDoc(withA);
    ((withAAndHumanB.pages[0].children[1] as FrameElement).children[0] as TextElement).content = "Human B";

    const compareDoc = buildScopedCompareDoc(withAAndHumanB, receiptA);
    expect((findElementById(compareDoc.pages[0].children, "text_a") as TextElement).content).toBe("Old A");
    expect((findElementById(compareDoc.pages[0].children, "text_b") as TextElement).content).toBe("Human B");

    const undone = applyScopedUndo(withAAndHumanB, receiptA);
    expect((findElementById(undone.pages[0].children, "text_a") as TextElement).content).toBe("Old A");
    expect((findElementById(undone.pages[0].children, "text_b") as TextElement).content).toBe("Human B");

    const redone = applyScopedRedo(undone, receiptA);
    expect((findElementById(redone.pages[0].children, "text_a") as TextElement).content).toBe("Agent A");
    expect((findElementById(redone.pages[0].children, "text_b") as TextElement).content).toBe("Human B");
  });

  it("supports undo and redo for newly added variant frames", () => {
    const base = makeBaseDoc();
    const after = cloneDoc(base);
    const variant: FrameElement = {
      id: "frame_variant",
      type: "frame",
      name: "Pricing Bold",
      x: 840,
      y: 0,
      width: 360,
      height: 300,
      children: []
    };
    after.pages[0].children.push(variant);

    const receipt = captureScopedReceipt("r_var", base, after, undefined, "frame_variant");
    expect(receipt.isNewElement).toBe(true);

    const undone = applyScopedUndo(after, receipt);
    expect(findElementById(undone.pages[0].children, "frame_variant")).toBeNull();

    const redone = applyScopedRedo(undone, receipt);
    expect(findElementById(redone.pages[0].children, "frame_variant")?.name).toBe("Pricing Bold");
  });

  it("supports undo, redo, and compare for newly added pages while leaving concurrent session edits intact", () => {
    const base = makeBaseDoc();
    const afterPage = cloneDoc(base);
    afterPage.pages.push({
      id: "page_new",
      name: "Variant Page",
      background: { type: "solid", color: "#111111" },
      children: [
        {
          id: "p_card",
          type: "frame",
          name: "Card",
          x: 0,
          y: 0,
          width: 390,
          height: 844,
          children: []
        }
      ]
    });

    const r1 = captureScopedReceipt("step1", base, afterPage);
    const merged = mergeScopedReceipts("acp_turn", [r1])!;
    expect(merged.pagesAdded?.map((p) => p.id)).toEqual(["page_new"]);

    const withOtherSession = cloneDoc(afterPage);
    withOtherSession.pages[0].children.push({
      id: "other_session_variant",
      type: "frame",
      name: "Other Session Variant",
      x: 840,
      y: 0,
      width: 390,
      height: 844,
      children: []
    });

    const undone = applyScopedUndo(withOtherSession, merged);
    expect(undone.pages.some((p) => p.id === "page_new")).toBe(false);
    expect(findElementById(undone.pages[0].children, "other_session_variant")).toBeTruthy();

    const redone = applyScopedRedo(undone, merged);
    expect(redone.pages.some((p) => p.id === "page_new")).toBe(true);
    expect(findElementById(redone.pages[0].children, "other_session_variant")).toBeTruthy();
  });
});
