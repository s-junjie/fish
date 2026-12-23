import { describe, expect, it } from "vitest";
import { moveStackRow, stackRows } from "../src/core/dsl/paint-stack";
import { Effect } from "../src/core/dsl/types";

describe("effect stack reordering in inspector", () => {
  const dropShadow1: Effect = { type: "drop-shadow", color: "#FF0000", offset: { x: 0, y: 4 }, blur: 4, enabled: true };
  const dropShadow2: Effect = { type: "drop-shadow", color: "#0000FF", offset: { x: 0, y: 8 }, blur: 8, enabled: true };
  const innerShadow: Effect = { type: "inner-shadow", color: "#00FF00", offset: { x: 0, y: 2 }, blur: 2, enabled: true };

  it("presents effects top-first in UI rows", () => {
    const effects = [dropShadow1, dropShadow2, innerShadow];
    const rows = stackRows(effects);

    expect(rows.map((r) => r.item)).toEqual([innerShadow, dropShadow2, dropShadow1]);
    expect(rows.map((r) => r.index)).toEqual([2, 1, 0]);
  });

  it("reorders effects when dragging UI rows", () => {
    const effects = [dropShadow1, dropShadow2, innerShadow];

    const reordered = moveStackRow(effects, 0, 3);
    expect(stackRows(reordered).map((r) => r.item)).toEqual([dropShadow2, dropShadow1, innerShadow]);
    expect(reordered).toEqual([innerShadow, dropShadow1, dropShadow2]);

    const backToTop = moveStackRow(reordered, 2, 0);
    expect(stackRows(backToTop).map((r) => r.item)).toEqual([innerShadow, dropShadow2, dropShadow1]);
    expect(backToTop).toEqual(effects);
  });
});
