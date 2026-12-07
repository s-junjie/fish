import { describe, it, expect } from "vitest";
import { movePage } from "../src/core/interactions/page-ops";
import { Page } from "../src/core/dsl/types";

const page = (id: string): Page => ({
  id,
  name: id,
  canvas: { unit: "px", background: { type: "solid", color: "#000" } },
  children: []
});

const pages = [page("a"), page("b"), page("c"), page("d")];
const ids = (list: Page[]) => list.map((p) => p.id);

describe("movePage", () => {
  it("moves a page down past its neighbour", () => {
    expect(ids(movePage(pages, "a", "c", "after"))).toEqual(["b", "c", "a", "d"]);
  });

  it("moves a page up", () => {
    expect(ids(movePage(pages, "d", "b", "before"))).toEqual(["a", "d", "b", "c"]);
  });

  it("drops before the first and after the last", () => {
    expect(ids(movePage(pages, "c", "a", "before"))).toEqual(["c", "a", "b", "d"]);
    expect(ids(movePage(pages, "a", "d", "after"))).toEqual(["b", "c", "d", "a"]);
  });

  it("returns the same array when nothing changes", () => {
    expect(movePage(pages, "b", "a", "after")).toBe(pages);
    expect(movePage(pages, "b", "b", "after")).toBe(pages);
    expect(movePage(pages, "zzz", "a", "before")).toBe(pages);
    expect(movePage(pages, "a", "zzz", "before")).toBe(pages);
  });
});
