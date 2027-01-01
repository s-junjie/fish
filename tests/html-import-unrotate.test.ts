import { describe, expect, it } from "vitest";
import { unrotate } from "../src/plugins/_shared/html-import/html-walk";

describe("html-import unrotate", () => {
  it("restores tick center back to 12 o'clock across all 60 clock angles", () => {
    const face = 264;
    const fcx = face / 2;
    const fcy = face / 2;
    const tickW = 2.5;
    const tickH = 12;
    const top = 10;
    const localCx = fcx;
    const localCy = top + tickH / 2;
    const radius = fcy - localCy;

    for (let i = 0; i < 60; i++) {
      const deg = i * 6;
      const rad = (deg * Math.PI) / 180;
      const screenCx = fcx + radius * Math.sin(rad);
      const screenCy = fcy - radius * Math.cos(rad);
      const aabbW = Math.abs(tickW * Math.cos(rad)) + Math.abs(tickH * Math.sin(rad));
      const aabbH = Math.abs(tickW * Math.sin(rad)) + Math.abs(tickH * Math.cos(rad));
      const screenRect = {
        x: screenCx - aabbW / 2,
        y: screenCy - aabbH / 2,
        width: aabbW,
        height: aabbH
      };
      const frames = [{ cx: fcx, cy: fcy, rad }];

      const withSize = unrotate(screenRect, frames, { width: tickW, height: tickH });
      expect(withSize.x).toBeCloseTo(localCx - tickW / 2, 4);
      expect(withSize.y).toBeCloseTo(top, 4);
      expect(withSize.width).toBeCloseTo(tickW, 4);
      expect(withSize.height).toBeCloseTo(tickH, 4);

      if (deg % 90 === 0 || deg === 30 || deg === 60 || deg === 120 || deg === 150) {
        const inferred = unrotate(screenRect, frames);
        expect(inferred.x).toBeCloseTo(localCx - tickW / 2, 4);
        expect(inferred.y).toBeCloseTo(top, 4);
        expect(inferred.width).toBeCloseTo(tickW, 4);
        expect(inferred.height).toBeCloseTo(tickH, 4);
      }
    }
  });

  it("handles 45deg singularity cleanly when intrinsic size is provided", () => {
    const rad = Math.PI / 4;
    const screenRect = { x: 100, y: 100, width: 10.25, height: 10.25 };
    const result = unrotate(screenRect, [{ cx: 132, cy: 132, rad }], { width: 2.5, height: 12 });
    expect(result.width).toBe(2.5);
    expect(result.height).toBe(12);
    expect(result.x + result.width / 2).toBeCloseTo(
      132 + (105.125 - 132) * Math.cos(-rad) - (105.125 - 132) * Math.sin(-rad),
      4
    );
  });
});
