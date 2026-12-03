import { describe, it, expect } from "vitest";
import { resizeSelectedMember } from "../src/ui/inspector/SizeFields";
import { withAspectLock, isAspectLocked } from "../src/core/geometry/aspect-lock";
import { LineElement, RectElement } from "../src/core/dsl/types";

describe("multi-selection inspector resize respects per-element aspect lock", () => {
  const wide: RectElement = { id: "wide", type: "rect", x: 0, y: 0, width: 200, height: 100 };
  const tall: RectElement = { id: "tall", type: "rect", x: 300, y: 0, width: 90, height: 180 };
  const lockedWide = withAspectLock(wide, true);
  const lockedTall = withAspectLock(tall, true);

  it("a width edit scales each locked member by its own ratio, not one shared ratio", () => {
    const nextWide = resizeSelectedMember(lockedWide, "width", 100);
    const nextTall = resizeSelectedMember(lockedTall, "width", 100);

    expect(nextWide.width).toBe(100);
    expect(nextWide.height).toBe(50);
    expect(nextTall.width).toBe(100);
    expect(nextTall.height).toBe(200);
  });

  it("a height edit scales each locked member by its own ratio, not one shared ratio", () => {
    const nextWide = resizeSelectedMember(lockedWide, "height", 50);
    const nextTall = resizeSelectedMember(lockedTall, "height", 200);

    expect(nextWide.height).toBe(50);
    expect(nextWide.width).toBe(100);
    expect(nextTall.height).toBe(200);
    expect(nextTall.width).toBe(100);
  });

  it("an unlocked member changes only the typed axis", () => {
    const next = resizeSelectedMember(wide, "width", 100);
    expect(next.width).toBe(100);
    expect(next.height).toBe(100);
  });

  it("a mixed selection keeps each member's own lock state", () => {
    const nextLocked = resizeSelectedMember(lockedWide, "width", 100);
    const nextUnlocked = resizeSelectedMember(tall, "width", 100);

    expect(isAspectLocked(nextLocked)).toBe(true);
    expect(nextLocked.height).toBe(50);
    expect(isAspectLocked(nextUnlocked)).toBe(false);
    expect(nextUnlocked.height).toBe(180);
  });

  it("a locked member never collapses to a zero dimension", () => {
    const next = resizeSelectedMember(lockedWide, "width", 1);
    expect(next.width).toBeGreaterThanOrEqual(1);
    expect(next.height).toBeGreaterThanOrEqual(1);
  });

  it("resizes line width by length and ignores height edits even when aspect lock is set", () => {
    const seg = withAspectLock(
      {
        id: "l1",
        type: "line",
        x: 0,
        y: 0,
        dx: 100,
        dy: 0,
        width: 100,
        height: 0,
        rotation: 30,
        strokes: [{ color: "#000", width: 2 }]
      } as LineElement,
      true
    );
    const resizedW = resizeSelectedMember(seg, "width", 160) as LineElement;
    expect(resizedW).toMatchObject({ dx: 160, dy: 0, width: 160, height: 0, rotation: 30 });

    const resizedH = resizeSelectedMember(seg, "height", 50) as LineElement;
    expect(resizedH).toBe(seg);
  });
});
