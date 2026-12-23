import { NODE_BLOCK_TYPES } from "./types";

export const FLAT_DSL_AT_RULES = [
  "page",
  "add-page",
  "remove-page",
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
  "add-variant",
  "ops"
] as const;

export const FLAT_DSL_ESCAPE_ONLY_OPS = ["insert-html", "upsert-shader"] as const;

export const FLAT_DSL_NODE_SUGAR = ["icon", "photo", "video"] as const;

export const FLAT_DSL_GRAMMAR = {
  blockForms: [
    ':root { --token: value; }',
    ':root[theme="<mode>"] { --token: value; }',
    '#id <type> ["Layer Name"] [in #parent] [at <index>] [at (<x>, <y>)] [side-by-side] { prop: value; }',
    "#id { prop: value; }",
    "#a, #b { prop: value; }",
    '@page "<existing page id or name>";',
    '@add-page "<new page name>" [as #page_id];',
    '@remove-page "<page name or #page_id>" [force];',
    "@remove #a, #b;",
    "@move #a in #parent [at <index>];",
    "@duplicate #a [x <count>] [in #parent];",
    "@component #a;",
    '@extract #source as #master [to "Components"];',
    '@swap #old [with #new] of #master { override "<path>" prop: value; }',
    "@variant #a Property=Value;",
    '@boolean subtract #out "Name" from #a, #b;',
    '@instance #i of #component [in #parent] [at <index> | at (<x>, <y>) | side-by-side] { override "<path>" prop: value; }',
    '@replace #id <type> ["Layer Name"] { prop: value; }',
    '@wrap flex|grid [direction=row|column] [columns=<n>] [gap=<n>] [padding=<n>] [border-radius=<n>] #a, #b;',
    "@repeat count=<n>|over=[...] as=<name> in #parent { #item_$i <type> { ... } }",
    "@reset #instance;",
    "@detach #instance;",
    "@add-variant #variant Property;",
    "@ops [ {\"op\": \"...\", ...} ];"
  ],
  nodeTypes: [...NODE_BLOCK_TYPES],
  atRules: [...FLAT_DSL_AT_RULES],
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
  escapeOnlyOps: [...FLAT_DSL_ESCAPE_ONLY_OPS],
  declarationRules: [
    "Declarations terminate on ';' or newline; commas stay inside value lists.",
    "New elements must state their type in the header; a bare #id { ... } only patches an existing id.",
    "@page only scopes an existing page; it never creates one.",
    'Quote ids outside [A-Za-z0-9_$:-] as #"...".'
  ]
} as const;
