import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument, FrameElement, TextElement } from "../src/core/dsl/types";
import { allocateCanvasSlots, ScopeLeaseManager } from "../src/plugins/agent/engine/scope-lease";

function makeDocWithFrames(): DesignDocument {
  const doc = createEmptyDocument();
  const titleA: TextElement = {
    id: "title_a",
    type: "text",
    name: "Title A",
    x: 16,
    y: 16,
    width: 200,
    height: 32,
    content: "Pricing",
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
    children: [titleA]
  };
  const frameB: FrameElement = {
    id: "frame_b",
    type: "frame",
    name: "Onboarding",
    x: 420,
    y: 0,
    width: 360,
    height: 240,
    children: []
  };
  doc.pages[0].children = [frameA, frameB];
  return doc;
}

describe("ScopeLeaseManager", () => {
  it("allows disjoint subtree leases concurrently", () => {
    const doc = makeDocWithFrames();
    const pageId = doc.pages[0].id;
    const mgr = new ScopeLeaseManager();

    const a = mgr.acquire("w1", "s1", "Pricing", { kind: "subtree", pageId, elementId: "frame_a" }, doc);
    const b = mgr.acquire("w2", "s2", "Onboarding", { kind: "subtree", pageId, elementId: "frame_b" }, doc);

    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    expect(mgr.list()).toHaveLength(2);
  });

  it("rejects overlapping ancestor/descendant subtree leases", () => {
    const doc = makeDocWithFrames();
    const pageId = doc.pages[0].id;
    const mgr = new ScopeLeaseManager();

    expect(mgr.acquire("w1", "s1", "Pricing", { kind: "subtree", pageId, elementId: "frame_a" }, doc).ok).toBe(true);
    const childAttempt = mgr.acquire("w2", "s2", "Title A", { kind: "subtree", pageId, elementId: "title_a" }, doc);
    expect(childAttempt.ok).toBe(false);
    if (!childAttempt.ok) expect(childAttempt.conflict.workerId).toBe("w1");

    mgr.release("w1");
    expect(mgr.acquire("w2", "s2", "Title A", { kind: "subtree", pageId, elementId: "title_a" }, doc).ok).toBe(true);
    const parentAttempt = mgr.acquire("w3", "s3", "Pricing", { kind: "subtree", pageId, elementId: "frame_a" }, doc);
    expect(parentAttempt.ok).toBe(false);
  });

  it("serializes global leases against any active scope", () => {
    const doc = makeDocWithFrames();
    const pageId = doc.pages[0].id;
    const mgr = new ScopeLeaseManager();

    expect(mgr.acquire("w1", "s1", "Pricing", { kind: "subtree", pageId, elementId: "frame_a" }, doc).ok).toBe(true);
    expect(mgr.acquire("w2", "s2", "Tokens", { kind: "global" }, doc).ok).toBe(false);

    mgr.releaseBySession("s1");
    expect(mgr.acquire("w2", "s2", "Tokens", { kind: "global" }, doc).ok).toBe(true);
    expect(mgr.acquire("w3", "s3", "Onboarding", { kind: "subtree", pageId, elementId: "frame_b" }, doc).ok).toBe(false);
  });

  it("allocates non-overlapping canvas slots past existing frames and reserved slots", () => {
    const doc = makeDocWithFrames();
    const pageId = doc.pages[0].id;
    const mgr = new ScopeLeaseManager();

    const slots = allocateCanvasSlots(doc, pageId, 3, { anchorId: "frame_a", gap: 40 });
    expect(slots).toHaveLength(3);
    for (const s of slots) {
      expect(s.width).toBe(360);
      expect(s.height).toBe(300);
      expect(s.x).toBeGreaterThanOrEqual(420 + 360 + 40);
      const res = mgr.acquire(`w_${s.x}`, "s1", "Variant", { kind: "new_slot", pageId, anchorId: "frame_a", bounds: s }, doc);
      expect(res.ok).toBe(true);
    }

    const more = allocateCanvasSlots(doc, pageId, 1, {
      anchorId: "frame_a",
      gap: 40,
      reserved: mgr.reservedSlotBounds(pageId)
    });
    expect(more[0].x).toBeGreaterThanOrEqual(slots[2].x + slots[2].width + 40);
  });
});
