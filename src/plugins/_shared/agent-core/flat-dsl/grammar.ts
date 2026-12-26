import { NODE_BLOCK_TYPES } from "./types";

export const FLAT_DSL_DECLARATIVE_AT_RULES = [
  "page",
  "add-page",
  "style",
  "shader",
  "component",
  "variant",
  "add-variant",
  "instance",
  "boolean",
  "repeat"
] as const;

export const FLAT_DSL_MUTATION_AT_RULES = [
  "remove-page",
  "update-page",
  "theme",
  "number-mode",
  "density",
  "remove-style",
  "remove-token",
  "recolor",
  "remove",
  "move",
  "duplicate",
  "extract",
  "swap",
  "replace",
  "wrap",
  "reset",
  "detach"
] as const;

export const FLAT_DSL_AT_RULES = [
  "page",
  "add-page",
  "remove-page",
  "update-page",
  "theme",
  "number-mode",
  "density",
  "style",
  "remove-style",
  "remove-token",
  "recolor",
  "shader",
  "remove",
  "move",
  "duplicate",
  "component",
  "extract",
  "swap",
  "variant",
  "boolean",
  "instance",
  "replace",
  "wrap",
  "repeat",
  "reset",
  "detach",
  "add-variant"
] as const;

export const FLAT_DSL_ESCAPE_ONLY_OPS = [
  "insert-html"
] as const;

export const FLAT_DSL_NODE_SUGAR = ["icon", "photo", "video"] as const;

export const FLAT_DSL_GRAMMAR = {
  blockForms: [
    ':root { --token: value; }',
    ':root[theme="<mode>"] { --token: value; }',
    ':root[number-mode="<mode>"] { --token: value; }',
    '#id <type> ["Layer Name"] [in #parent] [at <index>] [at (<x>, <y>)] [side-by-side] { prop: value; }',
    "#id { prop: value; }",
    "#a, #b { prop: value; }",
    "#id:hover { prop: value; }",
    "#id:active { prop: value; }",
    '@page "<existing page id or name>";',
    '@add-page "<new page name>" [as #page_id];',
    '@remove-page "<page name or #page_id>" [force];',
    '@update-page ["<page name or #page_id>"] { background: #0B0D12; name: "New Name"; }',
    '@theme "<mode>" [on #targetId];',
    '@number-mode "<mode>" [on #targetId];',
    '@style text|paint|stroke|effect "<name>" [as #id] { prop: value; }',
    '@remove-style "<name>" | #style_id;',
    '@remove-token --name | #token_id;',
    '@recolor [#targetId] [include-bound] #old -> #new [, #old2 -> var(--token)];',
    '@shader "<id>" ["Name"] { source: "vec4 shade(vec2 uv) { ... }"; inputs: [...]; }',
    "@remove #a, #b;",
    '@move #a [to "<page>"] [in #parent] [at <index> | at (<x>, <y>)];',
    '@duplicate #a [x <count>] [to "<page>"] [in #parent] [at (<x>, <y>)];',
    "@component #a;",
    '@extract #source as #master [to "Components"];',
    '@swap #old [with #new] of #master { override "<path>" { prop: value; } }',
    '@variant #a [as #new_id] Property=Value [ { override "<path>" { prop: value; } } ];',
    '@boolean subtract #out "Name" from #a, #b;',
    '@instance #i of #component [in #parent] [at <index> | at (<x>, <y>) | side-by-side] { override "<path>" { prop: value; } }',
    '@replace #id <type> ["Layer Name"] { prop: value; }',
    '@wrap flex|grid [direction=row|column] [columns=<n>] [gap=<n>] [padding=<n>] [border-radius=<n>] #a, #b;',
    "@repeat count=<n>|over=[...] as=<name> in #parent { #item_$i <type> { ... } }",
    "@reset #instance;",
    "@detach #instance;",
    '@add-variant #variant [as #new_id] Property[=Value] [ { override "<path>" { prop: value; } } ];'
  ],
  nodeTypes: [...NODE_BLOCK_TYPES],
  atRules: [...FLAT_DSL_AT_RULES],
  declarativeAtRules: [...FLAT_DSL_DECLARATIVE_AT_RULES],
  mutationAtRules: [...FLAT_DSL_MUTATION_AT_RULES],
  nodeSugar: [...FLAT_DSL_NODE_SUGAR],
  inlineJsonProps: [
    "effects",
    "network",
    "spans",
    "fills",
    "strokes",
    "interactions",
    "guides",
    "layoutGuides",
    "hover",
    "pressed",
    "stateTransition",
    "slide",
    "sizing",
    "adjust",
    "onPath",
    "overrides",
    "variantProperties"
  ],
  declarationRules: [
    "Declarations terminate on ';' or newline; commas stay inside value lists.",
    "New elements must state their type in the header; a bare #id { ... } only patches an existing id.",
    "@page only scopes an existing page; it never creates one.",
    'Quote ids outside [A-Za-z0-9_$:-] as #"...".'
  ]
} as const;
