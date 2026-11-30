import { buildCffOutline } from "./cff";
import { buildCmap } from "./cmap";
import { glyphCommands } from "./glyf";
import { commandsToPathData, GlyphCommand } from "./glyph-path";
import { parseSfnt } from "./sfnt";

export { FontParseError } from "./sfnt";
export type { FontErrorCode, SfntFont, SfntTable } from "./sfnt";
export type { GlyphContour, GlyphPoint } from "./glyf";
export type { CommandsBounds, GlyphCommand } from "./glyph-path";
export { commandsBounds, commandsToPathData, transformCommands } from "./glyph-path";

export interface OutlineFont {
  unitsPerEm: number;
  ascender: number;
  descender: number;
  numGlyphs: number;
  outlineFormat: "glyf" | "cff";
  glyphIdForCodePoint(codePoint: number): number;
  commands(glyphId: number): GlyphCommand[];
  outline(glyphId: number): string | null;
}

export function parseOutlineFont(bytes: Uint8Array): OutlineFont {
  const sfnt = parseSfnt(bytes);
  const lookup = buildCmap(sfnt);
  const commands =
    sfnt.outlineFormat === "cff"
      ? buildCffOutline(sfnt)
      : (glyphId: number) => glyphCommands(sfnt, glyphId);

  return {
    unitsPerEm: sfnt.unitsPerEm,
    ascender: sfnt.ascender,
    descender: sfnt.descender,
    numGlyphs: sfnt.numGlyphs,
    outlineFormat: sfnt.outlineFormat,
    glyphIdForCodePoint: lookup,
    commands,
    outline: (glyphId) => {
      const list = commands(glyphId);
      return list.length === 0 ? null : commandsToPathData(list);
    }
  };
}
