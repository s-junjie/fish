import { ELEMENT_PROPERTY_REGISTRY, type PropertySpec } from "../../../core/dsl/property-registry";
import * as ENUMS from "../../../core/dsl/schema-enums";
import { OP_DOCS, type OpDoc } from "./ops/op-docs";

export interface SchemaPropertyEntry {
  key: string;
  publishedKey?: string;
  aliases?: readonly string[];
  category: string;
  inputOnly?: boolean;
  overridable?: string;
  tokenBindable?: string;
  patchSpellings?: readonly string[];
  note?: string;
}

export interface SchemaOpEntry extends OpDoc {
  name: string;
}

export interface SchemaLookupResult {
  query: string;
  ops?: SchemaOpEntry[];
  enums: Record<string, readonly string[]>;
  properties: SchemaPropertyEntry[];
  snippets: Record<string, string>;
}

const ENUM_MAP: Record<string, readonly string[]> = {
  elementTypes: ENUMS.ELEMENT_TYPES,
  booleanOps: ENUMS.BOOLEAN_OPS,
  autoLayoutModes: ENUMS.AUTO_LAYOUT_MODES,
  autoLayoutDirections: ENUMS.AUTO_LAYOUT_DIRECTIONS,
  paintTypes: ENUMS.PAINT_TYPES,
  patternMotifs: ENUMS.PATTERN_MOTIFS,
  patternTileTypes: ENUMS.PATTERN_TILE_TYPES,
  patternAlignments: ENUMS.PATTERN_ALIGNMENTS,
  effectTypes: ENUMS.EFFECT_TYPES,
  sizingModes: ENUMS.WIDTH_SIZING_MODES,
  maskModes: ENUMS.MASK_MODES,
  edgeSides: ENUMS.EDGE_SIDES,
  edgeProfiles: ENUMS.EDGE_PROFILES,
  tearForms: ENUMS.TEAR_FORMS,
  blendModes: ENUMS.BLEND_MODES,
  slideTransitions: ENUMS.SLIDE_TRANSITIONS,
  slideEasings: ENUMS.SLIDE_EASINGS,
  slideDirections: ENUMS.SLIDE_DIRECTIONS,
  interactionTriggers: ENUMS.INTERACTION_TRIGGERS,
  interactionActions: ENUMS.INTERACTION_ACTIONS,
  overlayPositions: ENUMS.OVERLAY_POSITIONS,
  overlayBackdrops: ENUMS.OVERLAY_BACKDROPS,
  overlayCloseTriggers: ENUMS.OVERLAY_CLOSE_TRIGGERS
};

const SNIPPETS: Record<string, string> = {
  patch: `#card { background: #1E1E20; padding: 16px; gap: 12px; } // bare #id patches existing node`,
  "batch-patch": `#title, #subtitle { color: var(--ink-dim); } // multi-selector patches all listed ids with the same declarations`,
  recolor: `@recolor #home #FFFFFF -> var(--ink), #8B94F5 -> var(--brand-strong); // or block form: @recolor #home { #FFFFFF: var(--ink); } (omit #home for active page; add include-bound to rewrite token-bound colours)`,
  style: `@style text 'type/heading' { font: 700 48px/1.05 Inter, sans-serif; letter-spacing: -0.02em; }\n#h1, #h2 { text-style: 'type/heading'; } // paint/stroke/effect styles use @style paint|stroke|effect; bind via text-style/fill-style/stroke-style/effect-style ('none' unbinds); @remove-style 'type/heading';`,
  code: `// Use write_code_component / read_code_component (not edit_canvas).\nimport { defineProperties } from "fish:react";\nexport default function Card({ title = "Hello", cover = "asset:asset_123" }: { title?: string; cover?: string }) { return <div><img src={cover} />{title}</div>; }\ndefineProperties(Card, { title: { label: "Title", kind: "string", default: "Hello" }, cover: { label: "Cover", kind: "string", default: "asset:asset_123" } });\n// HTML mode: <script type="application/json" data-fish-props>[{"name":"title","kind":"string","default":"Hello"}]</script>\n// Images: src="asset:<assetId>", url(asset:<assetId>), or window.FISH.getAsset("<assetId>"); prop kinds: string | number | boolean | color | choice`,
  paint: `fills: ["#E8A33D"] | [{ "type": "linear-gradient", "angle": 135, "stops": [...] }] | background: radial-gradient(circle closest-side at 50% 50%, #fff, transparent) | radial-gradient(circle 120px at 50% 50%, #fff, transparent) | [{ "type": "radial-gradient", "rx": 0.5, "ry": 0.25, "stops": [...] }] | conic-gradient(...) | [{ "type": "diamond-gradient", "stops": [...] }] // rx/ry are fractions of box width/height (circle on a non-square box: rx = ry * height / width)`,
  pattern: `fills: [{ "type": "pattern", "motif": "diagonal-stripes", "tile": { "width": 16, "height": 16 }, "spacing": { "x": 8, "y": 8 }, "weight": 1, "foreground": "#FFFFFF", "opacity": 0.2 }] // motifs: dots | grid | diagonal-stripes | crosshatch | checker`,
  shader: `@shader 'custom-sun' 'Sunlight' { source: "vec4 shade(vec2 uv) { ... }"; inputs: [{ "name": "colorA", "label": "Core", "kind": "color", "default": "#FFF7D6" }]; }\n#el { fills: [{ "type": "shader", "shader": "custom-sun", "params": { "colorA": "#FFF7D6" }, "seed": 1, "time": 0, "speed": 0.5 }]; } // built-ins: fish:mesh-gradient | fish:grain | fish:warp | fish:dither | fish:halftone | fish:liquid-metal; uniforms: u_resolution, u_time, u_seed, u_<input>`,
  arc: `#seg ellipse 'Arc' { width: 200px; height: 200px; sweep: 60; start-angle: 270; inner-radius: 0.55; gap: 2; background: #3C3D44; } // pie slice, donut, ring-segment, gauge; startAngle 0 = top (12 o'clock), increases clockwise`,
  transform: `#card { perspective: 800; transform: "rotateX(12deg) rotateY(-18deg) skewX(4deg)"; scale: "-1 1"; } // 3D tilt, shear, flip (baked to bitmap on export)`,
  stroke: `strokes: [{ "width": 1, "color": "#333338", "align": "inside", "side": "all", "cap": "round", "join": "round", "dashArray": [4, 4] }] // gradient stroke: strokes: [{ "width": 2, "paint": { "type": "linear-gradient", "angle": 90, "stops": [{ "position": 0, "color": "#FF6A00" }, { "position": 1, "color": "#FFD27A" }] } }]`,
  effect: `effects: [{ "type": "drop-shadow", "offset": { "x": 0, "y": 8 }, "blur": 24, "color": "rgba(0,0,0,0.35)" }] | [{ "type": "layer-blur", "blur": 22 }] | [{ "type": "backdrop-blur", "blur": 16 }] // types: drop-shadow | inner-shadow | layer-blur | backdrop-blur | liquid-glass | tear; layer-blur/backdrop-blur use "blur" in px (never "radius"); unknown keys are rejected`,
  mask: `#m path 'Clip' in #host { d: "M0,40 Q180,0 360,40 L360,200 L0,200 Z"; isMask: true; maskMode: "alpha"; } // masks subsequent siblings inside the same parent (works with path/ellipse/rect)`,
  recipes: `Stroke-only path: #ln path { d: "M0,20 L100,0"; fills: []; strokes: [{ "width": 2, "color": "#FF6A00", "cap": "round" }]; }\nGradient stroke: strokes: [{ "width": 2, "paint": { "type": "linear-gradient", "angle": 90, "stops": [{ "position": 0, "color": "#FF6A00" }, { "position": 1, "color": "#FFD27A" }] } }];\nCustom clip mask: #m path in #card { d: "M0,24 Q160,0 320,24 L320,180 L0,180 Z"; isMask: true; } // place before clipped siblings\nRadial glow: background: radial-gradient(circle closest-side at 50% 50%, rgba(255,106,0,0.45), transparent);\nShrunk glyph: spans: [{"text":"24"},{"text":"°","style":{"fontSize":28}}];\nRotated tick coords: position: absolute; left: <cx-w/2>; top: <cy-h/2>; rotate: <deg>;`,
  interactions: `hover: { "opacity": 0.9 }; pressed: { "scaleX": 0.97, "scaleY": 0.97 }; stateTransition: { "durationMs": 150, "easing": "ease-out" }; interactions: [{ "trigger": "click", "action": "navigate", "frame": "screen2" }]`,
  layout: `display: flex; flex-direction: column; align-items: center; justify-content: space-between; gap: 12px; padding: 16px; // masonry: true for Pinterest grids; overlap: allowed silences sibling overlap warnings`,
  sizing: `width: fill; height: fit-content; // modes: fixed (px) | fit-content | max-content | fill`,
  text: `#label text '24°' { content: '24°'; font: 600 48px/1 Inter, sans-serif; color: #ECF3F8; spans: [{"text":"24"},{"text":"°","style":{"fontSize":28}}]; } // spans style keys: fontFamily, fontSize, fontWeight, fontStyle, letterSpacing, color, textDecoration; also supports onPath and writing-mode`,
  component: `@extract #card as #card_master to 'Components'; @instance #card_2 of #card_master in #list { override 'title' content: 'Updated'; } // overridable: content, style, spans, fills, strokes, effects, opacity, visibility, border-radius, componentId (NOT width/height or raw icon glyph — wrap icons as component instances to swap via componentId)`
};

const SNIPPET_TAGS: Record<string, string[]> = {
  patch: ["patch", "props", "fills", "padding", "gap", "targetid", "edit"],
  "batch-patch": ["batch-patch", "batch", "patch", "query", "parentid", "type", "props", "color"],
  recolor: ["recolor", "retheme", "theme", "replace", "bulk", "colour", "color", "map", "token", "swap", "fills", "strokes"],
  style: ["style", "styles", "text style", "typography", "font", "fontfamily", "fontsize", "heading", "body", "upsert-style", "apply-style", "textstyleid", "fillstyleid", "shared", "doc.styles"],
  code: ["code", "tsx", "react", "html", "embed", "iframe", "defineproperties", "props", "propsschema", "alwayslive", "asset", "getasset", "data-fish-props", "write_code_component", "read_code_component", "widget"],
  paint: ["fills", "fill", "background", "paint", "solid", "gradient", "radial", "conic", "angular", "diamond", "color", "token"],
  pattern: ["pattern", "hatch", "stripe", "stripes", "crosshatch", "checker", "dots", "grid", "texture", "tile"],
  shader: ["shader", "shaders", "glsl", "webgl", "uniform", "uniforms", "mesh-gradient", "grain", "warp", "dither", "halftone", "liquid-metal", "upsert-shader"],
  arc: ["arc", "sector", "wedge", "pie", "donut", "ring", "ring-segment", "gauge", "progress", "sweep", "start-angle", "startangle", "inner-radius", "innerradius", "ellipse", "oval", "circle"],
  transform: ["transform", "3d", "perspective", "tilt", "mockup", "isometric", "rotate", "rotatex", "rotatey", "skew", "skewx", "skewy", "shear", "flip", "mirror", "scale"],
  stroke: ["strokes", "stroke", "border", "color", "width", "align", "inside", "cap", "linecap", "join", "linejoin", "dash", "dashed", "evenodd", "fill-rule"],
  effect: ["effects", "shadow", "drop-shadow", "inner-shadow", "blur", "layer-blur", "backdrop", "backdrop-blur", "liquid-glass", "glass", "tear", "torn", "scallop", "zigzag", "filter", "adjust", "effect"],
  mask: ["mask", "ismask", "maskmode", "maskinvert", "clip", "clippath", "cutout", "alpha", "luminance"],
  recipes: ["recipes", "recipe", "quickstart", "examples", "cookbook", "stroke-only", "glow", "gradient-stroke", "clippath"],
  interactions: ["hover", "pressed", "interactive", "prototype", "interaction", "interactions", "click", "overlay", "navigate", "transition", "slide", "state"],
  layout: ["layout", "display", "flex", "grid", "masonry", "align-items", "justify-content", "gap", "padding", "direction", "auto-layout", "flow", "align", "justify", "alignment", "overlap"],
  sizing: ["sizing", "width", "height", "fill", "fit-content", "max-content", "fixed"],
  text: ["text", "content", "style", "font", "fontfamily", "fontsize", "fontweight", "typography", "color", "fills", "align", "text-align", "letter-spacing", "line-height", "tracking", "leading", "spans", "onpath", "textpath", "writing-mode"],
  component: ["component", "instance", "make-component", "instantiate", "slot", "variant"]
};

const TEXT_STYLE_SPECS: readonly PropertySpec[] = [
  { key: "font-family", publishedKey: "font-family", aliases: ["fontFamily"], category: "css", overridable: "style" },
  { key: "font-size", publishedKey: "font-size", aliases: ["fontSize"], category: "css", overridable: "style" },
  { key: "font-weight", publishedKey: "font-weight", aliases: ["fontWeight"], category: "css", overridable: "style" },
  { key: "font-style", publishedKey: "font-style", aliases: ["fontStyle"], category: "css", overridable: "style" },
  { key: "line-height", publishedKey: "line-height", aliases: ["lineHeight", "leading"], category: "css", overridable: "style" },
  { key: "letter-spacing", publishedKey: "letter-spacing", aliases: ["letterSpacing", "tracking"], category: "css", overridable: "style" },
  { key: "text-align", publishedKey: "text-align", aliases: ["textAlign", "align"], category: "css", overridable: "style" },
  { key: "vertical-align", publishedKey: "vertical-align", aliases: ["verticalAlign"], category: "css", overridable: "style" },
  { key: "text-decoration", publishedKey: "text-decoration", aliases: ["textDecoration"], category: "css", overridable: "style" },
  { key: "text-transform", publishedKey: "text-transform", aliases: ["textTransform"], category: "css", overridable: "style" },
  { key: "text-overflow", publishedKey: "text-overflow", aliases: ["textOverflow"], category: "css", overridable: "style" },
  { key: "line-clamp", publishedKey: "line-clamp", aliases: ["maxLines"], category: "css", overridable: "style" },
  { key: "font-variant-numeric", publishedKey: "font-variant-numeric", aliases: ["fontVariantNumeric", "tabular-nums"], category: "css", overridable: "style" }
];

export const TERM_SYNONYMS: Record<string, readonly string[]> = {
  "auto-layout": ["display", "flex", "flex-direction", "align-items", "justify-content", "gap", "padding", "layout"],
  autolayout: ["display", "flex", "flex-direction", "align-items", "justify-content", "gap", "padding", "layout"],
  layout: ["display", "flex", "flex-direction", "align-items", "justify-content", "gap", "padding"],
  flex: ["display", "flex-direction", "align-items", "justify-content", "gap"],
  align: ["align-items"],
  alignment: ["align-items"],
  justify: ["justify-content"],
  flow: ["display", "flex", "position", "layout"],
  absolute: ["position"],
  relative: ["position"],
  shadow: ["effects", "box-shadow"],
  radius: ["border-radius", "borderRadius"],
  font: ["font-size", "font-family", "font-weight", "text"],
  gradient: ["fills", "paint"],
  radial: ["fills", "paint", "gradient"],
  conic: ["fills", "paint", "gradient"],
  angular: ["fills", "paint", "gradient"],
  diamond: ["fills", "paint", "gradient"],
  color: ["fills", "color", "paint", "token"],
  arc: ["sweep", "startAngle", "innerRadius", "gap", "ellipse"],
  sector: ["sweep", "startAngle", "innerRadius", "gap", "ellipse"],
  wedge: ["sweep", "startAngle", "innerRadius", "gap", "ellipse"],
  pie: ["sweep", "startAngle", "innerRadius", "gap", "ellipse"],
  donut: ["sweep", "startAngle", "innerRadius", "gap", "ellipse"],
  ring: ["sweep", "startAngle", "innerRadius", "gap", "ellipse"],
  gauge: ["sweep", "startAngle", "innerRadius", "gap", "ellipse"],
  progress: ["sweep", "startAngle", "innerRadius", "gap", "ellipse"],
  oval: ["sweep", "startAngle", "innerRadius", "gap", "ellipse"],
  circle: ["sweep", "startAngle", "innerRadius", "gap", "ellipse"],
  "3d": ["transform", "rotateX", "rotateY", "perspective"],
  perspective: ["transform", "rotateX", "rotateY", "perspective"],
  tilt: ["transform", "rotateX", "rotateY", "perspective"],
  mockup: ["transform", "rotateX", "rotateY", "perspective"],
  isometric: ["transform", "rotateX", "rotateY", "skewX", "skewY"],
  skew: ["transform", "skewX", "skewY"],
  shear: ["transform", "skewX", "skewY"],
  flip: ["scale", "flipX", "flipY"],
  mirror: ["scale", "flipX", "flipY"],
  hatch: ["pattern", "fills", "paint"],
  stripe: ["pattern", "fills", "paint"],
  stripes: ["pattern", "fills", "paint"],
  crosshatch: ["pattern", "fills", "paint"],
  checker: ["pattern", "fills", "paint"],
  dots: ["pattern", "fills", "paint"],
  texture: ["pattern", "fills", "paint"],
  shader: ["shader", "upsert-shader", "fills", "paint"],
  glsl: ["shader", "upsert-shader", "fills", "paint"],
  uniforms: ["shader", "upsert-shader", "fills"],
  glass: ["effects", "liquid-glass", "backdrop-blur"],
  liquid: ["effects", "liquid-glass"],
  tear: ["effects", "tear"],
  torn: ["effects", "tear"],
  scallop: ["effects", "tear"],
  zigzag: ["effects", "tear"],
  mask: ["isMask", "maskMode", "maskInvert"],
  cutout: ["isMask", "maskMode", "maskInvert"],
  clip: ["overflow", "isMask"],
  linecap: ["strokes", "cap"],
  linejoin: ["strokes", "join"],
  cap: ["strokes"],
  join: ["strokes"],
  dash: ["strokes"],
  dashed: ["strokes"],
  evenodd: ["fillRule"],
  hover: ["hover", "pressed", "stateTransition"],
  pressed: ["hover", "pressed", "stateTransition"],
  interactive: ["hover", "pressed", "interactions"],
  prototype: ["interactions", "slide"],
  overlay: ["interactions"],
  navigate: ["interactions"],
  transition: ["stateTransition", "slide"],
  textpath: ["onPath", "text"],
  onpath: ["onPath", "text"],
  rich: ["spans", "text"],
  vertical: ["writing-mode", "text-orientation"],
  guide: ["layoutGuides"],
  guides: ["layoutGuides"],
  squircle: ["cornerSmoothing"],
  embed: ["code", "tsx", "defineproperties", "alwayslive"],
  html: ["code", "tsx", "data-fish-props"],
  tsx: ["code", "defineproperties"],
  defineproperties: ["code", "props"],
  alwayslive: ["code"]
};

const PROPERTY_NOTES: Readonly<Record<string, string>> = {
  sweep: "ellipse arc sweep in degrees (0..360); pair with startAngle, innerRadius, gap",
  startAngle: "ellipse arc start angle in degrees (0 = top / 12 o'clock, increases clockwise; negatives wrap modulo 360)",
  innerRadius: "ellipse donut hole ratio or star inner radius ratio (0..0.99)",
  gap: "on flex/grid containers: spacing between items; on ellipse arcs: angular seam in degrees (0..180)",
  rotateX: "3D X-axis tilt in degrees; use inside transform: 'rotateX(12deg)' with perspective",
  rotateY: "3D Y-axis tilt in degrees; use inside transform: 'rotateY(-18deg)' with perspective",
  perspective: "3D projection depth in px (default 800) for rotateX/rotateY",
  skewX: "horizontal shear in degrees (±89) inside transform",
  skewY: "vertical shear in degrees (±89) inside transform",
  isMask: "marks element as sibling mask for following siblings in the same parent",
  cornerSmoothing: "squircle corner smoothing (0..1) on rect/frame/polygon/star",
  overlap: "set overlap: 'allowed' on a container to silence sibling overlap warnings"
};

const STOP_TERMS = new Set(["op", "ops", "prop", "props", "property", "properties"]);
const MIN_TERM_LENGTH = 2;
const MAX_SNIPPETS = 3;
const MAX_OPS = 4;

function wordsOf(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0);
}

export function expandSearchTerms(rawTerms: string[]): string[] {
  const terms = new Set<string>();
  for (const raw of rawTerms) {
    const term = raw.trim().toLowerCase();
    if (term.length < MIN_TERM_LENGTH || STOP_TERMS.has(term)) continue;
    terms.add(term);
    for (const part of term.split(/[-_/]+/)) {
      if (part.length >= MIN_TERM_LENGTH && !STOP_TERMS.has(part)) terms.add(part);
      for (const syn of TERM_SYNONYMS[part] ?? []) terms.add(syn);
    }
    for (const syn of TERM_SYNONYMS[term] ?? []) terms.add(syn);
  }
  const expanded = new Set<string>();
  for (const term of terms) {
    expanded.add(term);
    for (const part of term.split(/[-_/]+/)) {
      if (part.length >= MIN_TERM_LENGTH && !STOP_TERMS.has(part)) expanded.add(part);
    }
  }
  return [...expanded];
}

interface PropertyIndex {
  spec: PropertySpec;
  exact: Set<string>;
  words: Set<string>;
}

const PROPERTY_INDEX: PropertyIndex[] = [...ELEMENT_PROPERTY_REGISTRY, ...TEXT_STYLE_SPECS].map((spec) => {
  const names = [spec.key, spec.publishedKey ?? "", ...(spec.aliases ?? []), ...(spec.patchSpellings ?? [])]
    .filter(Boolean)
    .map((name) => name.toLowerCase());
  const words = new Set<string>();
  for (const name of names) {
    for (const word of wordsOf(name)) words.add(word);
  }
  return { spec, exact: new Set(names), words };
});

const ENUM_INDEX: Array<{ name: string; values: readonly string[]; words: Set<string> }> = Object.entries(ENUM_MAP).map(
  ([name, values]) => ({
    name,
    values,
    words: new Set([...wordsOf(name), ...values.flatMap((value) => wordsOf(String(value)))])
  })
);

const SNIPPET_INDEX: Array<{ key: string; words: Set<string> }> = Object.keys(SNIPPETS).map((key) => ({
  key,
  words: new Set([...wordsOf(key), ...(SNIPPET_TAGS[key] ?? []).flatMap((tag) => wordsOf(tag))])
}));

const OP_INDEX: Array<{ name: string; doc: OpDoc; words: Set<string> }> = Object.entries(OP_DOCS).map(([name, doc]) => ({
  name,
  doc,
  words: new Set(wordsOf(name))
}));

function scoreProperty(terms: readonly string[], entry: PropertyIndex): number {
  let score = 0;
  for (const term of terms) {
    if (entry.exact.has(term)) {
      score += 8;
      continue;
    }
    if (entry.words.has(term)) {
      score += 4;
      continue;
    }
    if (term.length < 3) continue;
    for (const word of entry.words) {
      if (word.startsWith(term)) {
        score += 2;
        break;
      }
    }
  }
  return score;
}

function scoreWords(terms: readonly string[], words: ReadonlySet<string>): number {
  let score = 0;
  for (const term of terms) {
    if (!words.has(term)) continue;
    score += term.length >= 4 ? 3 : 2;
  }
  return score;
}

function toEntry(p: PropertySpec): SchemaPropertyEntry {
  const note = PROPERTY_NOTES[p.key] ?? p.noCssReason;
  return {
    key: p.key,
    ...(p.publishedKey ? { publishedKey: p.publishedKey } : {}),
    ...(p.aliases ? { aliases: p.aliases } : {}),
    category: p.category,
    ...(p.inputOnly ? { inputOnly: true } : {}),
    ...(p.overridable ? { overridable: p.overridable } : {}),
    ...(p.tokenBindable ? { tokenBindable: p.tokenBindable } : {}),
    ...(p.patchSpellings ? { patchSpellings: p.patchSpellings } : {}),
    ...(note ? { note } : {})
  };
}

export function lookupSchema(query: string, limit = 16): SchemaLookupResult {
  const raw = query.trim().toLowerCase();
  const terms = expandSearchTerms(raw.split(/\s+/).filter(Boolean));

  const properties = PROPERTY_INDEX.map((entry) => ({ entry, score: scoreProperty(terms, entry) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((item) => toEntry(item.entry.spec));

  const enums: Record<string, readonly string[]> = {};
  for (const entry of ENUM_INDEX) {
    if (scoreWords(terms, entry.words) > 0) enums[entry.name] = entry.values;
  }

  const snippets: Record<string, string> = {};
  for (const item of SNIPPET_INDEX.map((entry) => ({ key: entry.key, score: scoreWords(terms, entry.words) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_SNIPPETS)) {
    snippets[item.key] = SNIPPETS[item.key];
  }

  const scoredOps = OP_INDEX.map((entry) => {
    let score = raw === entry.name ? 20 : 0;
    for (const term of terms) {
      if (term === entry.name) score += 12;
      else if (entry.words.has(term)) score += 6;
    }
    return { entry, score };
  })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
  const exactOps = scoredOps.filter((item) => item.score >= 20);
  const ops = (exactOps.length > 0 ? exactOps : scoredOps).slice(0, MAX_OPS).map(({ entry }) => ({
    name: entry.name,
    ...entry.doc
  }));

  return {
    query,
    ...(ops.length > 0 ? { ops } : {}),
    enums,
    properties,
    snippets
  };
}
