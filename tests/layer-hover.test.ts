import { describe, it, expect, beforeEach } from "vitest";
import { hoveredLayerId, setHoveredLayerId, clearHoveredLayerId } from "../src/ui/layers/layer-hover";

describe("layer-hover signal", () => {
  beforeEach(() => {
    clearHoveredLayerId();
  });

  it("sets and clears the hovered layer id", () => {
    expect(hoveredLayerId.value).toBeNull();
    setHoveredLayerId("rect_1");
    expect(hoveredLayerId.value).toBe("rect_1");
    clearHoveredLayerId();
    expect(hoveredLayerId.value).toBeNull();
  });

  it("scoped clear does not clobber a newly hovered sibling row", () => {
    setHoveredLayerId("rect_1");
    setHoveredLayerId("rect_2");
    clearHoveredLayerId("rect_1");
    expect(hoveredLayerId.value).toBe("rect_2");
    clearHoveredLayerId("rect_2");
    expect(hoveredLayerId.value).toBeNull();
  });
});
