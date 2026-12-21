import type { LayoutGuide } from "../../../core/dsl/types";
import type { FigmaLayoutGrid } from "./figma-types";

const FIGMA_GUIDE_ALIGN: Record<string, LayoutGuide["align"]> = {
  MIN: "start",
  CENTER: "center",
  MAX: "end",
  STRETCH: "stretch"
};

function guideColor(c: { r?: number; g?: number; b?: number; a?: number } | undefined): string | undefined {
  if (!c) return undefined;
  const byte = (n: number) => Math.max(0, Math.min(255, Math.round(n * 255))).toString(16).padStart(2, "0");
  const alpha = c.a ?? 1;
  const rgb = `#${byte(c.r ?? 0)}${byte(c.g ?? 0)}${byte(c.b ?? 0)}`;
  return alpha >= 1 ? rgb : `${rgb}${byte(alpha)}`;
}

export function mapFigmaLayoutGuides(
  grids: readonly FigmaLayoutGrid[] | undefined,
  onGap?: (property: string, value?: string) => void
): LayoutGuide[] {
  if (!Array.isArray(grids)) return [];

  const guides: LayoutGuide[] = [];
  for (const grid of grids) {
    const pattern = String(grid.pattern ?? "");
    const hidden = grid.visible === false ? { visible: false } : {};
    const color = guideColor(grid.color);
    const colour = color ? { color } : {};

    if (pattern === "GRID") {
      const size = typeof grid.sectionSize === "number" ? grid.sectionSize : 0;
      if (size <= 0) {
        onGap?.("layoutGrid:grid without sectionSize", pattern);
        continue;
      }
      guides.push({ kind: "grid", size, ...colour, ...hidden });
      continue;
    }

    const kind = pattern === "COLUMNS" ? "columns" : pattern === "ROWS" ? "rows" : null;
    if (!kind) {
      onGap?.("layoutGrid:pattern", pattern);
      continue;
    }
    const count = typeof grid.count === "number" ? grid.count : 0;
    if (count < 1) {
      onGap?.("layoutGrid:noCount", pattern);
      continue;
    }

    const align = FIGMA_GUIDE_ALIGN[String(grid.alignment ?? "STRETCH")] ?? "stretch";
    const guide: LayoutGuide = { kind, count, align };
    if (align !== "stretch") {
      const size = typeof grid.sectionSize === "number" ? grid.sectionSize : 0;
      if (size <= 0) {
        onGap?.("layoutGrid:fixed alignment without sectionSize", pattern);
        continue;
      }
      if (kind === "columns") guide.width = size;
      else guide.height = size;
    }
    if (typeof grid.gutterSize === "number" && grid.gutterSize > 0) guide.gutter = grid.gutterSize;
    if (typeof grid.offset === "number" && grid.offset > 0) guide.margin = grid.offset;
    guides.push({ ...guide, ...colour, ...hidden });
  }
  return guides;
}
