import type { PublishedOpName } from "./op-registry";

export interface OpDoc {
  shape: string;
  example: string;
  notes?: readonly string[];
}

export type DocumentedOpName = PublishedOpName;

export const OP_DOCS: Record<DocumentedOpName, OpDoc> = {
  "add-page": {
    shape: `{"op":"add-page","name":"Components"}`,
    example: `{"op":"add-page","name":"Components"}`,
    notes: [`appends an empty page with a fresh or explicit "id" without changing the active page; a duplicate name fails`]
  },
  "remove-page": {
    shape: `{"op":"remove-page","name":"Scratch"|"id":"page_2","force":false}`,
    example: `{"op":"remove-page","name":"Scratch"}`,
    notes: [
      `removes a page by "id" or "name"; refuses to delete the last remaining page`,
      `refuses non-empty pages or pages owning masters referenced by other pages unless "force": true`
    ]
  },
  "create-token": {
    shape: `{"op":"create-token","name":"bg","value":"#0F172A"}`,
    example: `{"op":"create-token","name":"ink","value":"#F5F5F7"}`,
    notes: [`reference later as "$bg"`]
  },
  "upsert-shader": {
    shape: `{"op":"upsert-shader","id":"custom-sunlight","name":"Sunlight","source":"vec4 shade(vec2 uv) { ... }","inputs":[{"name":"colorA","label":"Core","kind":"color","default":"#FFF7D6"}]}`,
    example: `{"op":"upsert-shader","id":"custom-sunlight","name":"Sunlight","source":"vec4 shade(vec2 uv) { float d = length(uv - vec2(0.5)); return vec4(mix(u_core.rgb, u_edge.rgb, smoothstep(0.0, 0.8, d)), 1.0); }","inputs":[{"name":"core","label":"Core","kind":"color","default":"#FFF7D6"},{"name":"edge","label":"Edge","kind":"color","default":"#F97316"}]}`,
    notes: [
      `creates or updates a custom GLSL ES 3.00 fill shader in doc.shaders[] (id cannot start with "fish:")`,
      `source must define vec4 shade(vec2 uv) (<=16KB); built-ins: u_resolution, u_time, u_seed, fish_hash, fish_hash2, fish_noise, fish_fbm, fish_voronoi, fish_oklab_mix`,
      `inputs[] kinds: color (vec4 u_<name>), number (float u_<name>), point (vec2 u_<name>), choice (int u_<name>)`
    ]
  },
  insert: {
    shape: `{"op":"insert","parentId":"<id?>","index":0,"position":"side-by-side"|{"x":0,"y":0},"element":{...}}`,
    example: `{"op":"insert","parentId":"screen","element":{"id":"card","type":"frame","name":"Card","width":350,"height":120,"display":"flex","flex-direction":"column","gap":12,"padding":16,"children":[]}}`,
    notes: [
      `element: frame | text | rect | ellipse | polygon | star | path | line | arrow | html | video | component | instance | boolean with id/name/width/height`,
      `live html embed: srcdoc or src + alwaysLive:true`,
      `fish-asset:<id> resolves an embedded asset`
    ]
  },
  "insert-html": {
    shape: `{"op":"insert-html","parentId":"<id?>","html":"<div style=\\"...\\">...</div>"}`,
    example: `{"op":"insert-html","parentId":"root","html":"<section style='width:390px;display:flex;gap:12px;padding:16px'><h1>Title</h1></section>"}`,
    notes: [`compiles HTML into editable native layers (not an iframe)`]
  },
  "insert-icon": {
    shape: `{"op":"insert-icon","parentId":"<id?>","id":"...","name":"Sun","icon":"lucide:sun"|"ri:sun-line","size":24,"color":"$ink","strokeWidth":2,"x":0,"y":0,"left":0,"top":0,"position":"absolute","rotate":"45deg","opacity":1}`,
    example: `{"op":"insert-icon","parentId":"header","id":"icon_sun","name":"Sun","icon":"lucide:sun","size":24,"color":"#F5F5F7"}`,
    notes: [`forwards layout, transform, and visual props (position, left/top, rotate, opacity, effects) onto the created path node`]
  },
  "insert-photo": {
    shape: `{"op":"insert-photo","parentId":"<id?>","id":"...","name":"Hero","query":"sunset","source":"auto"|"openverse"|"wikimedia"|"pixabay","width":342,"height":180,"border-radius":16}`,
    example: `{"op":"insert-photo","parentId":"card","id":"photo_hero","name":"Hero","query":"ocean sunset","source":"auto","width":342,"height":180}`,
    notes: [`pass url or assetId instead of query to reuse an existing asset`]
  },
  "insert-video": {
    shape: `{"op":"insert-video","parentId":"<id?>","id":"...","name":"Clip","url":"..."|"assetId":"asset_1","width":480,"height":270}`,
    example: `{"op":"insert-video","parentId":"card","id":"clip","name":"Clip","url":"https://example.com/clip.mp4","width":480,"height":270}`
  },
  patch: {
    shape: `{"op":"patch","targetId":"<id>","props":{...}}`,
    example: `{"op":"patch","targetId":"card","props":{"padding":20,"gap":12,"border-radius":20}}`
  },
  "batch-patch": {
    shape: `{"op":"batch-patch","targetIds":["..."]|"query":{...},"props":{...}}`,
    example: `{"op":"batch-patch","query":{"type":"text","parentId":"card"},"props":{"color":"#8A8C9C"}}`,
    notes: [`query filters: parentId, pageId, type, name, fill, tokenId, unlinkedFills, unlinkedStrokes, fontSize, fontSizeMin, fontSizeMax, textContains, directChildren`]
  },
  replace: {
    shape: `{"op":"replace","targetId":"<id>","element":{...}}`,
    example: `{"op":"replace","targetId":"card","element":{"id":"card","type":"frame","name":"Card","width":350,"height":120,"display":"flex","children":[]}}`,
    notes: [`targetId is kept on the replacement`]
  },
  remove: {
    shape: `{"op":"remove","targetId":"<id>"|"targetIds":["..."]}`,
    example: `{"op":"remove","targetIds":["old_badge","old_note"]}`
  },
  move: {
    shape: `{"op":"move","targetId":"<id>","parentId":"<id?>","index":0}`,
    example: `{"op":"move","targetId":"title","parentId":"card","index":0}`
  },
  duplicate: {
    shape: `{"op":"duplicate","targetId":"<id>","count":1,"parentId":"<id?>","index":0}`,
    example: `{"op":"duplicate","targetId":"row","count":3,"parentId":"list"}`
  },
  repeat: {
    shape: `{"op":"repeat","parentId":"<id?>","template":{...},"over":[...]|"count":N,"as":"item"}`,
    example: `{"op":"repeat","parentId":"chips","template":{"type":"text","name":"Chip $item","content":"$item","font-size":12},"over":["one","two","three"],"as":"item"}`,
    notes: [`template strings interpolate $item (value) and $i (index)`, `give exactly one of over or count`]
  },
  intent: {
    shape: `{"op":"intent","intent":"wrap-in-stack"|"wrap-in-grid","targetIds":["..."],"params":{"direction":"row"|"column","gap":16,"padding":16}}`,
    example: `{"op":"intent","intent":"wrap-in-stack","targetIds":["a","b","c"],"params":{"direction":"column","gap":12,"padding":16}}`
  },
  boolean: {
    shape: `{"op":"boolean","intent":"union"|"subtract"|"intersect"|"exclude","targetIds":["id","id"],"id":"<outId?>","name":"<name?>"}`,
    example: `{"op":"boolean","intent":"subtract","targetIds":["circle","notch"]}`,
    notes: [`children[0] is the base for subtract; at least two shapes`]
  },
  "make-component": {
    shape: `{"op":"make-component","targetId":"<id>","name":"Card"}`,
    example: `{"op":"make-component","targetId":"card","name":"Card"}`,
    notes: [`returns the component id used by instantiate`]
  },
  "extract-component": {
    shape: `{"op":"extract-component","targetId":"<sourceId>","componentId":"<masterId>","page":"Components?","name":"<name?>"}`,
    example: `{"op":"extract-component","targetId":"nav_item_1","componentId":"nav_item","page":"Components"}`,
    notes: [`clones source to master (creating target page if absent) and replaces source in place with an instance`]
  },
  "swap-instance": {
    shape: `{"op":"swap-instance","targetId":"<oldId>","id":"<newId?>","componentId":"<masterId>"}`,
    example: `{"op":"swap-instance","targetId":"nav_item_2","componentId":"nav_item"}`,
    notes: [`atomically replaces target with an instance inheriting parent, index, size, and placement`]
  },
  instantiate: {
    shape: `{"op":"instantiate","componentId":"<id>","parentId":"<id?>","position":{"x":0,"y":0}}`,
    example: `{"op":"instantiate","componentId":"card","parentId":"screen","position":{"x":24,"y":160}}`,
    notes: ["`position` / Flat DSL `at (x, y)` is in canvas WORLD coordinates (parent origin is subtracted when `parentId` is set); omit `at` and patch `left`/`top` for parent-local offsets."]
  },
  "reset-instance": {
    shape: `{"op":"reset-instance","targetId":"<id>"}`,
    example: `{"op":"reset-instance","targetId":"inst_card"}`
  },
  "detach-instance": {
    shape: `{"op":"detach-instance","targetId":"<id>"}`,
    example: `{"op":"detach-instance","targetId":"inst_card"}`
  },
  "make-variant": {
    shape: `{"op":"make-variant","targetId":"<id>","property":"size","value":"large"}`,
    example: `{"op":"make-variant","targetId":"btn_in_set","property":"state","value":"pressed"}`,
    notes: [`"axis" aliases "property"`]
  },
  "add-variant": {
    shape: `{"op":"add-variant","targetId":"<id>","property":"size"}`,
    example: `{"op":"add-variant","targetId":"btn_variant","property":"state"}`
  }
};
