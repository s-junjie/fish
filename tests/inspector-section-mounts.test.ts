// A section mounted twice shows two identical blocks in the panel, and nothing
// else in the app notices: the duplicate is valid JSX with valid props, so only
// the pixels are wrong. `ShapeGeometrySection` was mounted under both the
// transform block and the typography block for exactly this reason.
//
// Read as text rather than rendered: the defect is a second JSX tag in one file,
// and the panel needs a document, a selection and hooks to mount.

import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const PANEL = path.resolve(process.cwd(), "src/ui/inspector/InspectorPanel.tsx");

function sectionMounts(source: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const match of source.matchAll(/<([A-Z][A-Za-z]*Section)\b/g)) {
    counts.set(match[1], (counts.get(match[1]) ?? 0) + 1);
  }
  return counts;
}

describe("InspectorPanel section mounts", () => {
  const counts = sectionMounts(readFileSync(PANEL, "utf8"));

  it("mounts each section at most once", () => {
    expect([...counts].filter(([, n]) => n > 1)).toEqual([]);
  });

  it("finds the sections it is meant to guard", () => {
    expect(counts.get("TransformSection")).toBe(1);
    expect(counts.get("ShapeGeometrySection")).toBe(1);
    expect(counts.size).toBeGreaterThan(10);
  });
});
