export type DslGuideTopic =
  | "syntax"
  | "document"
  | "tokens"
  | "elements"
  | "layout"
  | "guides"
  | "paint"
  | "effects"
  | "text"
  | "traps"
  | "components"
  | "assets"
  | "code";

const TOPIC_HEADINGS: Record<DslGuideTopic, RegExp> = {
  syntax: /^## Flat DSL/i,
  document: /^## Document Structure/i,
  tokens: /^## Design Tokens & Styles/i,
  elements: /^## Element Primitives/i,
  layout: /^## CSS-Diff/i,
  guides: /^## Layout Guides/i,
  paint: /^## Paints, Strokes & Fills/i,
  effects: /^## Effects, Filters & Blending/i,
  text: /^## Typography, Spans & Text-on-Path/i,
  traps: /^## Silent Traps/i,
  components: /^## Components & Instances/i,
  assets: /^## Fonts, Assets, Links & Slides/i,
  code: /^## Code Components/i
};

export const DSL_GUIDE_TOPICS: readonly DslGuideTopic[] = Object.keys(TOPIC_HEADINGS) as DslGuideTopic[];

export function parseDslSections(rawMarkdown: string): Map<DslGuideTopic, string> {
  const map = new Map<DslGuideTopic, string>();
  const lines = rawMarkdown.split(/\r?\n/);
  const headingIndices: Array<{ line: number; text: string }> = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].startsWith("## ")) headingIndices.push({ line: i, text: lines[i] });
  }
  for (const [topic, re] of Object.entries(TOPIC_HEADINGS) as Array<[DslGuideTopic, RegExp]>) {
    const idx = headingIndices.findIndex((h) => re.test(h.text));
    if (idx < 0) continue;
    const start = headingIndices[idx].line;
    const end = idx + 1 < headingIndices.length ? headingIndices[idx + 1].line : lines.length;
    map.set(topic, lines.slice(start, end).join("\n").trim());
  }
  return map;
}
