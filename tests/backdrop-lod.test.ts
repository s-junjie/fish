import { describe, it, expect } from "vitest";
import {
  applyBackdropLod,
  paintsBackdrop,
  MIN_BACKDROP_SCREEN_PX,
  MAX_DEVICE_TEXTURE_PX,
  MAX_BACKDROP_DEVICE_AREA,
  BACKDROP_CHAIN_ATTR
} from "../src/ui/canvas/backdrop-lod";

function fakeDiv(chain: string | null, width: string | null, height: string | null) {
  const style: Record<string, any> = {};
  if (chain) style.backdropFilter = chain;
  style.setProperty = (k: string, v: string) => { style[k] = v; };
  return {
    tag: "div",
    parentElement: { getAttribute: (n: string) => (n === "width" ? width : n === "height" ? height : null) },
    getAttribute: (n: string) => (n === BACKDROP_CHAIN_ATTR ? chain : null),
    style
  };
}

const rootOf = (divs: any[]) => ({ querySelectorAll: () => divs });

describe("a backdrop is painted only when it is big enough to read", () => {
  it("is off below the floor on the SHORT edge", () => {
    // 40 document px at 0.1 is 4 screen px; the floor is 8.
    expect(paintsBackdrop(40, 40, 0.1)).toBe(false);
  });

  it("is on at the floor and above it", () => {
    expect(paintsBackdrop(40, 40, 0.1 * (MIN_BACKDROP_SCREEN_PX / 4))).toBe(true);
    expect(paintsBackdrop(40, 40, 0.5)).toBe(true);
  });

  it("measures the short edge, so a long sliver drops too", () => {
    // 1000 x 3 document px at 1:1 is a 3px-tall bar and has no blur in it.
    expect(paintsBackdrop(1000, 3, 1)).toBe(false);
  });

  it("steps down when the device-pixel area exceeds Chromium's RenderSurface ceiling", () => {
    // 171 x 70 at zoom=18 -> 3078 x 1260 = 3,878,280 > MAX_BACKDROP_DEVICE_AREA (2,000,000),
    // even though neither edge exceeds MAX_DEVICE_TEXTURE_PX (7,680).
    expect(171 * 18).toBeLessThan(MAX_DEVICE_TEXTURE_PX);
    expect(171 * 70 * 18 * 18).toBeGreaterThan(MAX_BACKDROP_DEVICE_AREA);
    expect(paintsBackdrop(171, 70, 18)).toBe(false);
    expect(paintsBackdrop(171, 70, 12)).toBe(true);
  });
});

describe("the pass disables and restores in place", () => {
  it("writes none below the floor, on the element it decides about", () => {
    const d = fakeDiv("blur(12px)", "40", "40");
    applyBackdropLod(rootOf([d]) as any, 0.1);
    expect(d.style.backdropFilter).toBe("none");
    expect(d.style["-webkit-backdrop-filter"]).toBe("none");
  });

  it("puts the authored chain back above it", () => {
    const d = fakeDiv("blur(12px) url(#lg)", "40", "40");
    applyBackdropLod(rootOf([d]) as any, 1);
    expect(d.style.backdropFilter).toBe("blur(12px) url(#lg)");
  });

  it("decides per element, not per viewport", () => {
    const chip = fakeDiv("blur(12px)", "40", "40");
    const panel = fakeDiv("blur(12px)", "160", "160");
    applyBackdropLod(rootOf([chip, panel]) as any, 0.1);
    expect(chip.style.backdropFilter).toBe("none");
    expect(panel.style.backdropFilter).toBe("blur(12px)");
  });

  it("leaves a backdrop alone when its box cannot be read", () => {
    // Painting one blur too many is a cost; dropping one is a bug, so "no
    // opinion" has to mean "keep it".
    const d = fakeDiv("blur(12px)", null, "40");
    applyBackdropLod(rootOf([d]) as any, 0.01);
    expect(d.style.backdropFilter).toBe("blur(12px)");
  });

  it("does not rewrite a value that is already right", () => {
    const d = fakeDiv("blur(12px)", "40", "40");
    applyBackdropLod(rootOf([d]) as any, 0.1);
    d.style.setProperty = () => { throw new Error("touched an unchanged element"); };
    applyBackdropLod(rootOf([d]) as any, 0.1);
    expect(d.style.backdropFilter).toBe("none");
  });
});

describe("backdrop LOD only gates on the backdrop's own box", () => {
  const withScale = (dpr: number, body: () => void) => {
    const g = globalThis as any;
    const prev = g.window;
    g.window = { devicePixelRatio: dpr };
    try {
      body();
    } finally {
      g.window = prev;
    }
  };

  it("keeps a small glass card painted at high zoom on Retina displays", () => {
    withScale(2, () => {
      // 96 x 50 card (e.g. nested inside a 1920x1080 clipped slide) at zoom 4, dpr 2:
      // 768 x 400 = 307,200 device px² << MAX_BACKDROP_DEVICE_AREA.
      const d = fakeDiv("url(#lg_refract_card)", "96", "50");
      applyBackdropLod(rootOf([d]) as any, 4);
      expect(d.style.backdropFilter).toBe("url(#lg_refract_card)");
    });
  });
});

describe("backdrop LOD suspends heavy backdrop sets during active pan/zoom gestures", () => {
  it("keeps backdrops painted during gestures when count is within the budget", () => {
    const divs = Array.from({ length: 6 }, () => fakeDiv("blur(12px)", "160", "160"));
    applyBackdropLod(rootOf(divs) as any, 1, true);
    expect(divs.every((d) => d.style.backdropFilter === "blur(12px)")).toBe(true);
  });

  it("suspends backdrops during gestures above the budget and restores them on settle", () => {
    const divs = Array.from({ length: 7 }, () => fakeDiv("blur(12px)", "160", "160"));
    applyBackdropLod(rootOf(divs) as any, 1, true);
    expect(divs.every((d) => d.style.backdropFilter === "none")).toBe(true);
    expect(divs.every((d) => d.style["-webkit-backdrop-filter"] === "none")).toBe(true);

    applyBackdropLod(rootOf(divs) as any, 1, false);
    expect(divs.every((d) => d.style.backdropFilter === "blur(12px)")).toBe(true);
  });
});

/**
 * The stub above is built with the attribute `applyBackdropLod` already looks
 * for, so it cannot see whether the renderer ever writes it — and nothing links
 * a JSX attribute to a querySelector string at compile time. That link is
 * asserted in a real browser by `tests/e2e/effect-lod.spec.mjs`, which reads the
 * mark off a rendered node and checks the backdrop comes and goes with the zoom.
 *
 * This file used to grep `data-backdrop-chain={backdropFilterCss}` out of both
 * emitters instead, which pinned a local variable name rather than the
 * behaviour, and passed unchanged if the pass queried an attribute nobody wrote.
 */
