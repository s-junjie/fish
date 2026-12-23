import { describe, expect, it } from "vitest";
import {
  applyDragWheelScroll,
  dragAutoScrollDelta,
  dragAutoScrollDeltaInRect
} from "../src/ui/layers/drag-autoscroll";

const panelRect = { left: 0, right: 240, top: 100, bottom: 500 };

describe("layer drag auto-scroll", () => {
  it("returns 0 inside the middle safe zone", () => {
    expect(dragAutoScrollDelta(300, panelRect)).toBe(0);
    expect(dragAutoScrollDelta(140, panelRect)).toBe(0);
    expect(dragAutoScrollDelta(460, panelRect)).toBe(0);
  });

  it("scrolls up faster as the pointer approaches or passes the top edge", () => {
    const gentle = dragAutoScrollDelta(135, panelRect);
    const strong = dragAutoScrollDelta(102, panelRect);
    const beyond = dragAutoScrollDelta(60, panelRect);

    expect(gentle).toBeLessThan(0);
    expect(strong).toBeLessThan(gentle);
    expect(beyond).toBe(dragAutoScrollDelta(100, panelRect));
  });

  it("scrolls down faster as the pointer approaches or passes the bottom edge", () => {
    const gentle = dragAutoScrollDelta(465, panelRect);
    const strong = dragAutoScrollDelta(498, panelRect);
    const beyond = dragAutoScrollDelta(540, panelRect);

    expect(gentle).toBeGreaterThan(0);
    expect(strong).toBeGreaterThan(gentle);
    expect(beyond).toBe(dragAutoScrollDelta(500, panelRect));
  });

  it("ignores pointers far outside the layers column horizontally", () => {
    expect(dragAutoScrollDeltaInRect(120, 105, panelRect)).toBeLessThan(0);
    expect(dragAutoScrollDeltaInRect(500, 105, panelRect)).toBe(0);
    expect(dragAutoScrollDeltaInRect(-100, 495, panelRect)).toBe(0);
  });

  it("returns 0 for degenerate bounds", () => {
    expect(dragAutoScrollDelta(100, { top: 200, bottom: 200 })).toBe(0);
  });

  it("applies wheel and trackpad deltas inside the container during drag and clamps", () => {
    let prevented = false;
    const el = {
      scrollTop: 20,
      scrollLeft: 0,
      scrollHeight: 600,
      clientHeight: 400,
      scrollWidth: 300,
      clientWidth: 240,
      getBoundingClientRect: () => panelRect
    } as unknown as HTMLElement;

    const handled = applyDragWheelScroll(el, {
      clientX: 120,
      clientY: 250,
      deltaX: 15,
      deltaY: 50,
      deltaMode: 0,
      cancelable: true,
      preventDefault: () => {
        prevented = true;
      }
    });

    expect(handled).toBe(true);
    expect(prevented).toBe(true);
    expect(el.scrollTop).toBe(70);
    expect(el.scrollLeft).toBe(15);

    applyDragWheelScroll(el, { clientX: 120, clientY: 250, deltaX: 0, deltaY: 999, deltaMode: 0 });
    expect(el.scrollTop).toBe(200);

    const outside = applyDragWheelScroll(el, { clientX: 400, clientY: 250, deltaX: 0, deltaY: -50, deltaMode: 0 });
    expect(outside).toBe(false);
    expect(el.scrollTop).toBe(200);
  });
});
