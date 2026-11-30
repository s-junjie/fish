import { FrameElement, PathElement, TextElement } from "../dsl/types";
import { commandsBounds, commandsToPathData, OutlineFont, transformCommands } from "../fonts";
import { createId } from "../id";


export interface OutlineRun {
  font: OutlineFont;
  fontSize: number;
  color?: string;
}

export interface OutlineLine {
  text: string;
  xs: number[];
  baselineY: number;
  runs?: (OutlineRun | undefined)[];
}

export function outlineTextElement(
  el: TextElement,
  font: OutlineFont,
  lines: OutlineLine[]
): FrameElement | null {
  const fontSize = el.style?.fontSize || 24;

  const glyphs: PathElement[] = [];
  for (const line of lines) {
    for (let i = 0; i < line.text.length; i++) {
      const codePoint = line.text.codePointAt(i);
      if (codePoint === undefined) continue;
      const name = String.fromCodePoint(codePoint);
      if (codePoint > 0xffff) i++;

      const run = line.runs?.[i];
      const glyphFont = run?.font ?? font;
      const glyphSize = run?.fontSize ?? fontSize;
      const scale = glyphSize / glyphFont.unitsPerEm;

      const glyphId = glyphFont.glyphIdForCodePoint(codePoint);
      if (glyphId === 0) continue;

      const penX = line.xs[i] ?? 0;
      const placed = transformCommands(glyphFont.commands(glyphId), (x, y) => [
        penX + x * scale,
        line.baselineY - y * scale
      ]);

      const bounds = commandsBounds(placed);
      if (!bounds) continue;

      const shifted = transformCommands(placed, (x, y) => [x - bounds.minX, y - bounds.minY]);

      glyphs.push({
        id: createId("path"),
        type: "path",
        name,
        x: bounds.minX,
        y: bounds.minY,
        width: Math.max(1, bounds.maxX - bounds.minX),
        height: Math.max(1, bounds.maxY - bounds.minY),
        fillEnabled: el.fillEnabled,
        fills: run?.color ? [{ type: "solid", color: run.color }] : el.fills,
        strokes: el.strokes,
        fillRule: "nonzero",
        d: commandsToPathData(shifted)
      });
    }
  }

  return glyphs.length > 0 ? groupGlyphs(el, glyphs) : null;
}

function groupGlyphs(el: TextElement, glyphs: PathElement[]): FrameElement {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const g of glyphs) {
    if (g.x < minX) minX = g.x;
    if (g.y < minY) minY = g.y;
    if (g.x + g.width > maxX) maxX = g.x + g.width;
    if (g.y + g.height > maxY) maxY = g.y + g.height;
  }

  return {
    id: createId("frame"),
    type: "frame",
    name: el.name || "Text",
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
    rotation: el.rotation,
    opacity: el.opacity,
    blendMode: el.blendMode,
    locked: el.locked,
    visible: el.visible,
    isMask: el.isMask,
    effects: el.effects,
    adjust: el.adjust,
    fills: [],
    children: glyphs.map((g) => ({ ...g, x: g.x - minX, y: g.y - minY }))
  };
}
