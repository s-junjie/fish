import { describe, it, expect } from "vitest";
import { resolveFrameTitles } from "../src/ui/canvas/frame-titles";
import { DesignElement } from "../src/core/dsl/types";

const el = (
  id: string,
  type: string,
  x: number,
  y: number,
  width: number,
  height: number,
  name?: string
): DesignElement => ({ id, type, name, x, y, width, height, children: [] } as unknown as DesignElement);

const frame = (id: string, name: string, width = 240, height = 300) =>
  el(id, "frame", 0, 0, width, height, name);

const nameOf = (e: DesignElement) => e.name || "";

describe("a frame name never grows past the frame", () => {
  it("says the whole name when it fits", () => {
    const titles = resolveFrameTitles([frame("a", "Home")], 1, nameOf);
    expect(titles.get("a")).toBe("Home");
  });

  it("truncates with an ellipsis to the frame's width on screen", () => {
    const titles = resolveFrameTitles([frame("a", "1 Title: App Splash Screen")], 0.5, nameOf);
    expect(titles.get("a")).toBe("1 Title: App Spla…");
    expect(titles.get("a")!.length).toBe(18);
  });

  it("truncates further as the zoom falls", () => {
    const titles = resolveFrameTitles([frame("a", "1 Title: App Splash Screen")], 0.2, nameOf);
    expect(titles.get("a")).toBe("1 Titl…");
  });

  it("drops a frame too narrow to say anything", () => {
    expect(resolveFrameTitles([frame("a", "Home", 10)], 0.5, nameOf).size).toBe(0);
  });

  it("charges a component's diamond to the frame's width, not to the label's", () => {
    const component = el("c", "component", 0, 0, 240, 300, "1 Title: App Splash Screen");
    const asFrame = frame("c", "1 Title: App Splash Screen");
    const withMark = resolveFrameTitles([component], 0.5, nameOf).get("c")!;
    const without = resolveFrameTitles([asFrame], 0.5, nameOf).get("c")!;
    expect(withMark.length).toBe(without.length - 2);
  });

  it("leaves room for an instance's typed prefix", () => {
    const instance = el("i", "instance", 0, 0, 240, 300, "1 Title: App Splash Screen");
    expect(resolveFrameTitles([instance], 0.5, nameOf).get("i")!.length).toBe(16);
  });

  it("charges a section's label the pill's padding, on both sides", () => {
    const long = "0123456789012345678901234567890123456789";
    const asFrame = resolveFrameTitles([frame("s", long)], 1, nameOf).get("s")!;
    const section = { ...frame("s", long), section: true } as DesignElement;
    const asSection = resolveFrameTitles([section], 1, nameOf).get("s")!;
    expect(asFrame.length - asSection.length).toBe(2);
  });

  it("still names a section that is wide enough, so the inset alone never silences one", () => {
    expect(resolveFrameTitles([{ ...frame("s", "Home"), section: true } as DesignElement], 1, nameOf).get("s")).toBe("Home");
  });
});

describe("a canvas too far out carries no names at all", () => {
  it("is silent below 5% zoom, however wide the frame", () => {
    expect(resolveFrameTitles([frame("a", "Home", 4000)], 0.04, nameOf).size).toBe(0);
  });

  it("still names a wide frame at exactly 5%", () => {
    expect(resolveFrameTitles([frame("a", "Home Page", 4000)], 0.05, nameOf).get("a")).toBe(
      "Home Page"
    );
  });
});

describe("what never gets a name", () => {
  it("is a leaf shape, a hidden frame, or a mask stencil", () => {
    const rect = el("r", "rect", 0, 0, 400, 400, "Rect");
    const hidden = { ...frame("h", "Hidden"), visible: false } as DesignElement;
    const mask = { ...frame("m", "Mask"), isMask: true } as DesignElement;
    expect(resolveFrameTitles([rect, hidden, mask], 1, nameOf).size).toBe(0);
  });
});
