# FISH DSL Reference

Authoring reference for FISH single-file HTML documents (`*.fish.html`): Flat DSL syntax, canonical `#design-doc` JSON, tokens/styles, element primitives, CSS deltas, paint/effects, typography, components, and silent traps.

## Reference & Canonical Schema

Container shape (`templates/blank.fish.html`): `#design-doc`, `#fish-assets`, `#fish-comments` hold document data; `#fish-rt-css`, `#fish-rt`, and the inline loader are shell-owned (mutate only via `./tools/fish`).

Authority order:
1. **`fish check` / the normalizer** — executable truth.
2. **`tools/fish.schema.json`** — published canonical spelling (one key per property, no aliases). Inspect via `./tools/fish schema`, `--find <word>`, or `./tools/fish schema <key|Def> [--json]`.
3. **This document** — DSL syntax, semantic deltas, silent traps, and diagnostics (CLI help: `./tools/fish --help`; workflows: `workflow.md`).

### HTML In — Seed vs Embed

- **`fish import page.html` (authoring seed)**: measures rendered flex/grid/text in headless Chromium into editable DSL elements (valid page `id`s are preserved; collisions/invalid chars go to `unmapped`; fixed-viewport baked positions go to `downgraded`). Seed once — never re-import over an edited `.fish.html`.
- **`type: "code"` (interactive code component)**: live React/TSX or HTML/CSS/JS component backed by `doc.codeModules[]`, authored via `write_code_component` / `read_code_component`.

### Diagnostics (`check --geometry` & `check --audit`)

- **`--geometry` (Node, no browser)**:
  - `overflow` — in-flow child extends beyond container content box (often text missing a width mode).
  - `clipped` — child painted box (including rotation) is clipped by an `overflow: "hidden" | "auto"` ancestor.
  - `zero-size` (`warning`) — painted container with children collapsed to `0px` on an axis.
  - `unused-space` (`info`) — downward stack ends well short of a fixed `height` (prefer `fit-content`).
  - `guide-degenerate` (`warning`) — layout guide renders no bands/grid (`count: 0`, `size: 0`, or margin/gutters leave no room).
- **`--audit` (headless browser + report channel; `NOT RUN` on shells without it; `--audit-tolerance N` defaults to `1px`, range `0.25–16`)**:
  - `align-not-applied` / `vertical-align-not-applied` — raw `#design-doc` alignment differs from computed style (`middle ↔ center`, `top ↔ flex-start`).
  - `ink-not-centred` / `ink-not-right` / `ink-not-centred-y` — glyph ink misses box centre/edge by > tolerance (`-y` fires only when vertical alignment was explicitly set).
  - `group-not-centred` (`warning`) — label misses centre of a same-line companion icon.
  - `no-ink` — non-empty text box renders no visible ink (`textPath` skipped).

## Flat DSL

Default authoring syntax for FISH (`edit_canvas`, `.fish` files, `fish apply --dsl`, or stdin starting with `:root`, `@page`, `#id`, or `@rule`; fenced ```` ```fish ```` blocks accepted for compatibility). Depth-1 CSS-flavored blocks with no nested JSON; stored document remains canonical JSON (`design-doc`, dialect `0.1`).

### Block forms

| Form | Meaning |
| :-- | :-- |
| `#id <type> "Layer Name" { ... }` | Create a new element (`type` required; quoted name optional). |
| `#id <type> "Name" in #parent at 0 { ... }` | Create in parent (optional index), `at (x, y)` free coordinates, or `side-by-side` canvas flow. |
| `#id { color: var(--ink); }` | Patch an existing element. A bare `#id` block never creates a new element. |
| `#a, #b { padding: 16px; }` | Patch multiple existing elements (no type keyword; never creates — use separate blocks or `@repeat` to create). |
| `children: #a, #b;` | Order children inside a parent block (forward references resolve topologically; equivalent to `parent: #parent;` + optional `index: N;`). |
| `:root { --bg: #0E0F14; --radius-card: 20px; }` | Create/update tokens: hex colors → color tokens; numbers/`px` → number tokens. |
| `:root[theme="dark"] { --bg: #08090D; }` | Write color mode overrides (`theme`/`mode`) or number mode overrides (`number-mode`/`density`). Auto-registers modes into `doc.modes[]`/`doc.numberModes[]`; axis/type mismatches fail with a diagnostic. |
| `#id:hover { background: #1A1D26; }` | Patch visual `:hover` or `:active` (pressed) state overrides (visual keys only; use `@variant` for component variants). |

Creation block types: `frame`, `text`, `rect`, `ellipse`, `polygon`, `star`, `path`, `line`, `arrow`, `icon`, `photo`, `video`, `component`, `instance`, `boolean`. (`componentSet` is created via `@variant`; `code` components are created via `write_code_component`.)

Quote ids with `#"my node/1"` when outside `[A-Za-z0-9_$:-]`, or `#"btn:hover"` for literal ids ending in `:hover`/`:active` (internal colons like `#12:34` remain part of the id).

### At-rules

At-rules split into **declarative** rules (page scope, styles, shaders, components/variants/instances, booleans, repeats) and **mutation** rules (in-place edits, refactoring, recolouring).

| At-rule | Kind | Meaning |
| :-- | :-- | :-- |
| `@style text\|paint\|stroke\|effect "name" [as #id] { ... }` | declarative | Create or update a shared document style and resync bound layers. Bind/unbind on nodes via `text-style`, `fill-style`, `stroke-style`, `effect-style` (`none` to unbind). |
| `@remove-style "name" \| #style_id;` | mutation | Delete a shared style and unbind it from layers. |
| `@remove-token --name \| "name" \| #token_id;` | mutation | Delete a design token and clear its bindings. |
| `@recolor [#targetId] [include-bound] #old -> #new [, ...];` | mutation | Bulk-replace colours across a subtree (or active page). Supports block form `@recolor [#targetId] { #old: var(--tok); }` and `var(--tok)` / `$tok` targets. |
| `@shader "id" ["Name"] { source: "..."; inputs: [...]; }` | declarative | Create or update a custom GLSL shader in `doc.shaders[]`. |
| `@remove #a, #b;` | mutation | Remove elements. |
| `@move #a [to "Page 1"] [in #parent] [at 0 \| at (x, y)];` | mutation | Move an element to another page, parent, index, and/or canvas coordinates. |
| `@duplicate #a [x 3] [to "Page 1"] [in #parent] [at (x, y)];` | mutation | Duplicate an element (`x N` optional, default 1; `to "Page"` clones onto another page). |
| `@replace #id <type> "Name" [in #parent] { ... }` | mutation | Replace an element keeping its id (inserts if absent). |
| `@wrap flex|grid [direction=row|column] [columns=N] [gap=N] [padding=N] #a, #b;` | mutation | Wrap siblings into a new flex/grid frame. |
| `@repeat count=N as=item in #parent { #item_$i <type> { ... } }` | declarative | Repeat a template block (`$i`/`$item` interpolate; or `over=[...]`). |
| `@boolean subtract #out "Name" from #a, #b;` | declarative | Non-destructive boolean group (`union`, `subtract`, `intersect`, `exclude`). |
| `@component #a;` | declarative | Promote an element to a component master. |
| `@extract #source as #master [to "Components"];` | mutation | Clone an element to a master (creating target page if absent) and replace it in place with an instance. |
| `@swap #old [with #new] of #master { override "slot" { prop: val; } }` | mutation | Atomically replace an element with an instance of `#master` inheriting placement/size; rolls back on override error. |
| `@instance #i of #component in #parent { override "slot" { content: "Save"; } }` | declarative | Instantiate a component (also accepts `at N`, `at (x, y)`, `side-by-side`); supports block `override "<path>" { ... }` and single-line `override "<path>" <prop>: <value>;`. |
| `@variant #btn [as #new_id] State=Hover [ { override "slot" { ... } } ];` | declarative | Create a component variant (optional inline body patches container props and cloned child overrides). |
| `@add-variant #variant [as #new_id] Property[=Value] [ { override "slot" { ... } } ];` | declarative | Add a variant to the set from an existing variant (optional inline body patches container props and cloned child overrides). |
| `@reset #instance;` | mutation | Clear overrides on an instance. |
| `@detach #instance;` | mutation | Expand an instance into a plain frame. |
| `@page "Page 2";` | declarative | Scope following blocks to an existing page by id or exact name (never creates a page). |
| `@add-page "Components" [as #page_components];` | declarative | Create a new empty page and scope following blocks to it (active viewport page unchanged). |
| `@update-page "Page 1" { name: "Home"; background: #10141C; index: 0; }` | mutation | Update a page's name, background (`none` to clear), presentation backdrop, or order index. |
| `@remove-page "Scratch" [force];` | mutation | Remove a page by name or `#page_id` (`force` required if non-empty or owns referenced masters). |
| `@theme dark [on #id];` / `@number-mode compact [on #id];` / `@density compact [on #id];` | mutation | Change document `activeTheme`/`activeNumberMode` or a subtree's `themeMode`/`numberMode` and resync bound layers. |

### Declarations and values

- Declarations end with `;` or newline; commas separate list items (`children`, `font-family`, gradients, shadows).
- CSS spellings pass through the normalizer (`display: flex|grid`, `gap`, `padding`, `background`, `color`, `border`, `border-radius`, `box-shadow`, `font-size`, `opacity`, `width: fill;`, `height: fit-content;`, `var(--token)`).
- `font: 600 15px/1.2 Inter, sans-serif;` expands in Flat DSL only (`oblique` → `italic`; explicit longhands win).
- Effect shorthands: `backdrop-filter: liquid-glass(frost 12, refraction 80, depth 10, dispersion 50, light-angle -45, light-intensity 95, splay 20);` (or `liquid-glass()`) and `tear: edge(bottom, scale 150, roughness 0.6, fiber 0.2, seed 1);` (or `tear: hole(scallop, inset 12);`) compile to `effects[]`. Multi-layer `background`/`box-shadow` use CSS top-first order.
- Clearing: `background: none;` → `fills: []`, `border: none;` → `strokes: []`, `box-shadow: none;` → `effects: []`, `<prop>: unset;` deletes a stored property, `display: none;` hides while preserving auto-layout.
- Inline JSON values (`effects`, `fills`, `strokes`, `spans`, `sizing`, `network`) require strict double-quoted JSON (single or multi-line, no trailing commas).
- Partial execution commits valid sibling blocks and reports failed blocks with line numbers and hints.

### Example

```css
@page "Page 1";
:root { --bg: #0E0F14; --ink: #F5F6FA; --accent: #FF9F0A; }
#alarm frame "Alarm Screen" side-by-side {
  width: 390px; height: 844px; display: flex; flex-direction: column;
  background: var(--bg); overflow: hidden; children: #hdr, #ico;
}
#hdr text "Title" { content: "9:41"; font: 600 48px/1 Inter, sans-serif; color: var(--ink); width: max-content; }
#ico icon "Sun" { icon: lucide:sun; size: 20px; color: var(--accent); }
#hdr { color: var(--accent); }
```

## Document Structure

```html
<script id="design-doc" type="application/json">
{
  "version": "0.1",
  "name": "My Design",
  "pages": [{
    "id": "page_1",
    "name": "Page 1",
    "background": { "type": "solid", "color": "#0D0D0D" },
    "children": [...]
  }],
  "activePageId": "page_1"
}
</script>
```

- **Dialect**: `"version": "0.1"` is required.
- **Pages**: `pages: [{ id, name, background?, presentBackground?, presentBackdrop?, children }]` + `activePageId` (infinite canvas by default; legacy `canvas` bounds are still read on load).
- **Variables & Math**: `variables: { "--k": "v" }` performs authoring-time substitution (`var(--k, fallback)`), taking precedence over `doc.tokens[]` on name collision; for live mode-aware values use `doc.tokens[]`. Lengths accept `px`, bare numbers, `rem` (16px), and constant `calc()`/`min()`/`max()`/`clamp()`.
- **Presentation backdrop**: per-page `presentBackdrop: { "type": "solid", "color": "#111111" }` or `presentBackground: true` (follows `page.background`); omitted uses the editor's paper surface.
- **Relaxed JSON**: `//` / `/* */` comments and trailing commas are accepted on parse; escape `</` inside strings as `\u003c/`.

## Design Tokens & Styles

Two distinct tables — cross-table references are errors:
- `doc.tokens[]` holds a single value (`color` hex `#RGB`/`#RRGGBB`/`#RRGGBBAA`/`transparent` with no separate `opacity`, or `number` in px with optional `category`). Alias tokens use `{ "ref": "tok_..." }` (or `"$name"` on input) in `value` / `modes[modeId]`, same-type DAG only.
- `doc.styles[]` holds reusable declaration sets (`paint`, `text`, `effect`, `stroke`, `layoutGuide`). Styles have **no `modes`** — to vary by mode, bind tokens inside the style (`paints[].tokenId`, `style.tokenBindings`, `effects[].tokenId`). Use a colour token (not a paint style) for a single colour.

| Table | `type` / `styleType` | Payload | Layer reference |
| :-- | :-- | :-- | :-- |
| `tokens` | `color` | `value`, `modes?` | `fills[].tokenId`, `fills[].stops[].tokenId`, `strokes[].tokenId`, `effects[].tokenId` |
| `tokens` | `number` | `value`, `category?`, `modes?` | `tokenBindings: { prop: tokenId }` |
| `styles` | `paint` | `paints` | `fillStyleId` |
| `styles` | `text` | `style` | `textStyleId` |
| `styles` | `effect` | `effects` | `effectStyleId` |
| `styles` | `stroke` | `strokes` | `strokeStyleId` |

**Referencing** (materialised values live beside ids and resync on token/style edits):

| Field | Points at | Use |
| :-- | :-- | :-- |
| `fills[].tokenId` / `fills[].stops[].tokenId` | colour token | Paint layer or gradient stop follows token (editing stop colour detaches it). |
| `strokes[].tokenId` / `strokes[].paint.tokenId` | colour token | Stroke colour follows token. |
| `effects[].tokenId` / `effects[].tokenBindings` | colour / number token | Shadow colour or blur radius follows token. |
| `tokenBindings: { prop: tokenId }` | number token | `border-radius`, `border-top-left-radius`, `border-top-right-radius`, `border-bottom-right-radius`, `border-bottom-left-radius`, `gap`, `row-gap`, `column-gap`, `padding`, `padding-top`, `padding-right`, `padding-bottom`, `padding-left`, `stroke-width`, `font-size`, `line-height`, `letter-spacing`, `width`, `height` (camelCase accepted on input). |
| `fillStyleId` / `strokeStyleId` / `effectStyleId` / `textStyleId` | style id | Layer inherits style values; do not duplicate the same declarations on the layer. |

### Authoring & Applying Styles

Create/update shared styles with `@style` and bind/unbind them on nodes with `text-style`, `fill-style`, `stroke-style`, or `effect-style` (`get_brief` lists existing styles):

```css
@style text "type/heading" { font: 700 48px/1.05 Inter, sans-serif; letter-spacing: -0.02em; }
@style paint "surface/card" { background: linear-gradient(135deg, #1E2028, #14161D); }
@style effect "shadow/card" { box-shadow: 0 8px 24px rgba(0,0,0,0.35); }
#hero_title, #sec_title { text-style: "type/heading"; }
#hero_title { text-style: none; } // unbinds
@remove-style "type/heading";
```

- **Payloads**: `paint` → `background`/`fills`/`paints`, `stroke` → `border`/`strokes`, `effect` → `box-shadow`/`effects`/`backdrop-filter`/`tear`, `text` → `font` or `font-family`/`font-size`/`font-weight`/`font-style`/`line-height`/`letter-spacing`/`text-decoration`/`text-transform`.
- **Text styles declare type only**: `color` (layer `fills`), `align`/`verticalAlign`, `maxLines`/`textOverflow`, and `fontVariantNumeric` belong on the layer and are rejected inside a text style.
- **Create/update/bind**: omitting `as #id` mints one; matching `#id` or case-insensitive `name` updates and resyncs all bound layers. `text-style: "name"` binds `*StyleId` and copies values onto matching targets (`text` styles bind to `text` nodes only); setting `none` unbinds while keeping current values.

### Token shorthand (`$name` and `var(--name)`)

Reference tokens by id, exact `name` (`$color/surface`), or lower-cased `-` slug (`$color-surface`, `var(--color-surface)`). Lookup order: id → name → slug (ambiguous slugs error). `doc.variables` wins over `doc.tokens[]` for `var(--x)`; `var(--x, fallback)` unwraps fallback when absent from both.

- **Bindable slots**:
  - Colour: `background`, `color`, colour inside `border`, `fills[i].color`, `strokes[i].color`, `effects[i].color`, `doc.styles[]`, and `spans[i].style.color` (materialised only on spans, no `tokenId`).
  - Number: `gap`, `row-gap`, `column-gap`, `padding` (scalar, 1–4 array/string, or `{ top, right, bottom, left }` / `{ t, r, b, l }`), `width`/`height` (pins axis to `"fixed"`), `border-radius` + four corners, `stroke-width`, `font-size`, `line-height`, `letter-spacing`, and `spans[i].style.fontSize`/`letterSpacing`.
  - Inside `calc()` or non-bindable keys (`margin`), `var(--name)` substitutes the active-mode value without creating a binding.
- **Output & errors**: lowers to the canonical binding (`tokenId` / `tokenBindings`) plus materialised value in active modes (`tokenId` and `tokenBindings` also accept token names on input). Unsupported: tokens inside per-side `border-top`, `box-shadow` strings (use `effects[]`), or per-side `border-top-width` (bind `stroke-width`). Unresolved `$x` or `var(--x)` without fallback fails `fish check`; dangling ids warn, wrong-table ids error.

### Modes

Two independent mode axes live on the document:
- **Colour axis**: `modes: [{ id, name }]`, document default `activeTheme`, container subtree override `themeMode`.
- **Number axis**: `numberModes: [{ id, name }]`, document default `activeNumberMode`, container subtree override `numberMode` (valid in `overrides[].property`). Omit `numberModes` if density does not vary.

Rules:
- Per-mode values live on `tokens[].modes` (keyed by colour mode ids for color tokens, number mode ids for number tokens). In Flat DSL, `:root[theme="..."]` / `:root[density="..."]` auto-registers modes and errors on axis/type mismatch; in raw JSON, an unregistered or wrong-axis key falls back to `value` and is flagged by `fish check`.
- Resolution: `element.numberMode → activeNumberMode → effectiveTheme → token.value`. Only token-/style-bound values switch (literal colours do not). Name modes by role (`light`, `dark`, `compact`, `mobile`).

## Element Primitives

| `type` | Payload keys | Notes |
| :-- | :-- | :-- |
| `frame` | `children`, auto-layout keys, `overflow`, `border-radius`, `cornerSmoothing`, `section`, `fills`, `strokes` | Structural container. `section: true` marks a page region (see below). |
| `component` | as `frame` + `setId`, `variantProperties` | Reusable master component or variant. |
| `componentSet` | `children`, `name`, `variantGroupProperties`, auto-layout keys | Variant container (`component` children only; optional `display: flex|grid`). |
| `boolean` | `booleanOp`, `children`, `fills`, `strokes`, `border-radius` | Non-destructive boolean silhouette (`union`/`subtract`/`intersect`/`exclude`, `evenodd`). Rejects layout/overflow/scroll/guides/slide. |
| `instance` | `componentId`, `width`, `height`, `sizeOverride`, `overrides` (+ base keys) | Renders master subtree; no `children`. `componentId` must target `type: "component"` (omitted size copies master). |
| `text` | `content`, `style`, `spans`, `onPath` | Text node; glyphs paint via `fills` (default black). |
| `rect` | `fills`, `strokes`, `border-radius`, `cornerSmoothing` | Rectangle / card. |
| `ellipse` | `fills`, `strokes`, `sweep`, `startAngle`, `innerRadius`, `gap` | Ellipse, arc, pie, donut. |
| `polygon` | `sides` (3..24), `border-radius`, `cornerSmoothing`, `fills`, `strokes` | Regular polygon. |
| `star` | `points` (3..24), `innerRadius` (0..0.99), `border-radius`, `cornerSmoothing`, `fills`, `strokes` | Regular star (`points` = spikes). |
| `path` | `d` or `network`, `fills`, `strokes`, `fill-rule` | Freeform vector path or multi-curve vector network. |
| `line` | `dx`, `dy`, `strokes` | Segment from `(x, y)` to `(x+dx, y+dy)`. |
| `arrow` | `dx`, `dy`, `strokes` | Vector arrow with head at `(x+dx, y+dy)`. |
| `video` | `assetId`, `autoplay`, `loop`, `muted`, `controls`, `border-radius` | Embedded/external video player. |
| `code` | `codeId`, `props`, `border-radius`, `alwaysLive` | Interactive code component referencing `doc.codeModules[]` (`tsx` or `html`). Author via `write_code_component` / `read_code_component` tools. Reference document images via `asset:<assetId>` (e.g. `<img src="asset:asset_...">`) or `window.FISH.getAsset("<assetId>")`; declare Inspector-editable props with `defineProperties(...)` (TSX) or `data-fish-props` (HTML). |

- **Sections** (`{ "type": "frame", "section": true }`): top-level page region grouping hand-placed layers. `display`, `overflow*`, `scroll-*`, and `slide` transitions are dropped with a repair (`slide.skip: true` is kept and propagates to child frames). Its name pill is editor chrome (never exported); its `fills` and `border-radius` export normally.
- **Boolean groups** (`{ "type": "boolean", "booleanOp": "union" | "subtract" | "intersect" | "exclude", "children": [...] }`): evaluates visible `children` bottom-up (`children[0]` is base for `subtract`), composes nested booleans recursively, and paints only the compiled `evenodd` silhouette with the group's own `fills`, `strokes`, `effects`, and uniform `border-radius`. Hidden children are skipped; layout/overflow/scroll/guides/slide keys are dropped with a repair.

## CSS-Diff (How FISH Differs From Standard CSS)

Write canonical CSS kebab-case where CSS has a property (`border-radius`, `flex-direction`, `font-size`, and disk keys inside `tokenBindings` / `overrides[].property`), and DSL camelCase only where CSS has no equivalent (`layoutGuides`, `componentId`, `tokenBindings`; verify spellings via `./tools/fish schema`). CamelCase CSS aliases are input-only; `snake_case` and unknown keys are rejected with repairs.

### 1. Coordinates & Box Model
- **Local Coordinate Convention**: Top-level artboards sit at canvas `(x, y)`; children of `frame`/`component` use **local coordinates relative to parent `(0, 0)`**. `left`/`top` fold to `x`/`y` on load; on `position: "absolute"` children, `inset`/`right`/`bottom` also resolve against parent bounds (opposite edges stretch `width`/`height`).
- **Free Placement vs Auto-Layout**: Omitting `display` creates a free-placement canvas (not CSS block flow) — children need explicit `x`/`y` or overlap at `(0, 0)`. Declare `overlap: "allowed"` on a free-placement container when intentional overlaps (e.g. caption over photo) should silence text-overlap findings.
- **In-Flow & Absolute**: Auto-layout children (`display: "flex" | "grid"`) ignore `x`/`y` (reported by `fish check`) unless `position: "absolute"` is set.
- **Box Sizing**: Always `border-box`. Enabled `align: "inside"` strokes (including CSS `border*`) deduct from container content boxes alongside `padding`.
- **Transforms**: `rotate: "45deg"`, `scale: "-1 1"` / `"1 -1"` (mirror only), `transform: "rotateX(20deg) translate(8px, -4px)"` (3D tilt / shear / paint offsets `offsetX`/`offsetY`), `skewX`/`skewY` (±89°; singular pairs where `tan(skewX)*tan(skewY) == 1` are refused), `perspective` (px, default 800). Baked to bitmap on export.
- **Constraints** (free/absolute children): `constraints: { horizontal: "left"|"right"|"center"|"stretch"|"scale", vertical: "top"|"bottom"|"center"|"stretch"|"scale" }`.
- **Clipping & Scrolling**: `overflow: "hidden"` clips; `"auto"` clips and scrolls whichever axis overflows (measured from children; lock one axis with `overflow-x: "hidden"` / `overflow-y: "hidden"`; never write `"scroll"`). Scroll position is `scroll-x` / `scroll-y` (px). Children pin via `scroll-behavior: "scroll" | "fixed" | "sticky"`.

### 2. Auto-Layout (Flex & Grid)
- `display: "flex" | "grid"` (omit for free placement; `"block"` is free placement and reported; `"none"` hides via `visible: false`). Layout keys (`gap`, `padding`, `flex-direction`) on a free frame are dropped and reported.
- `gap`, `row-gap`, `column-gap`, `padding`, `margin` accept numbers, tuples, or CSS shorthands (physical `*-top/right/bottom/left` and logical `*-inline/block` fold in; `margin: "0 auto"` centers flex cross axis via `align-self: "center"`). `padding` floors at 0; `gap` and `margin` may be negative. Two-value `gap` splits into `row-gap`/`column-gap`.
- `align-items` (grid cell / flex cross) and `align-content` (wrapped flex line axis, defaults to `start`, not `stretch`); `flex-start`/`flex-end` alias `start`/`end`.
- `align-self` overrides parent `align-items`. Positive `flex-grow` (or `flex: "auto"` / `"1 1 0"`) sets main-axis sizing to `"fill"`; `flex: "none"` keeps `"fixed"`; `flex: "0 0 240px"` sets main axis to `240px` `"fixed"`.
- `align-items: "baseline"` / `align-self: "baseline"` aligns first baselines on row flex (on column flex it falls back to `start` and is reported; positions bake on export).
- Grid: `grid-template-columns` / `grid-template-rows` accept track counts, px/`{ fr }` arrays, or CSS track strings (`repeat(N, ...)`, `repeat(auto-fit|auto-fill, minmax(Npx, 1fr))`). Child placement writes `grid-column` / `grid-row` (`"2 / span 2"`, `"span 2"`, `"3"`; `grid-area` is an input alias). Also supports `grid-auto-flow: "row"|"column"`, `masonry: true`, and `columns-mode: "auto"` with `column-width-min`.

### 3. Sizing Modes
`sizing: { width?, height? }` (or `width`/`height` directly) plus `min-width`, `max-width`, `min-height`, `max-height` (also accepted inside `sizing`):
- Modes: `"fixed"`, `"fit-content"` (hug), `"max-content"` (hug without wrap), `"fill"` (expand to parent/track).
- **`%`, Math & `"auto"`**: size/bound keys accept `%`, mixed-unit `calc()`/`min()`/`max()`/`clamp()` (live against parent content box), and `"100%"` (`"fill"` in flow; dynamic expr in free/absolute). `"auto"` resolves to `"fill"` on a parent-stretched layout axis (non-text) and `"fit-content"` otherwise.
- **Container Defaults**: Auto-layout frames with an omitted axis default to `"fill"` along a parent-stretched definite axis and `"fit-content"` elsewhere; an explicit px value pins `"fixed"`. Free frames (no `display`) ignore `fit-content` and stay `0×0` (with a `check` warning) if `width`/`height` are omitted.
- **Text Defaults**: Omitted `height` is always `"fit-content"` (explicit `height` pins `"fixed"`). Omitted `width` is `"fit-content"` inside auto-layout, or a character estimate (`200px` only when empty) on a free canvas. For single-line buttons/chips/nav items, declare `sizing: { width: "max-content", height: "fit-content" }` or `white-space: "nowrap"`.
- **Bounds**: `min-*`/`max-*` clamp both layout-derived and fixed/free/absolute elements (`max` first, then `min`).

### What CSS has and this dialect does not
- **Positioning / flow**: `margin: auto` on flex main axis or single side, normal flow, `float`, `position: fixed` / `sticky`, `z-index`.
- **Flex / Grid**: `row-reverse` / `column-reverse` / `wrap-reverse`, `flex-basis`, `flex-shrink`, `flex-flow`, `order`, `grid-template-areas`, `grid-template`/`grid` shorthands, `%`/`auto`/`min-content`/`max-content` grid tracks, `justify-items` / `justify-self`. (`place-items`, `place-content`, and row `baseline` are supported.)
- **Units**: `vw`/`vh`, `em` (except `line-height` and `letter-spacing`), and `%` on spacing/coordinates/font-size. Box sizes and `border-radius` support `px`, `rem`, `%`, and CSS math; `rem` also works on `x`/`y`/`gap`/`padding`/`margin`/`font-size`/`line-height`/`box-shadow`.
- **Paint / box**: `background-size`, `background-position`, `background-repeat`, `mask-image`, `clip-path`, `object-position` (use image fill `focalPoint`/`crop`), `outline` on shapes (use `strokes`; `outline` is text-glyph outline only).
- **Text / CSS**: `font` shorthand in stored JSON (Flat DSL expands it), `text-decoration-line`/`-color`, `word-spacing`, `text-indent`, `word-break`, `oblique` (folded to `italic`), pseudo-elements, media queries, `scroll-snap` (use `scroll-behavior: "fixed"|"sticky"`).

### What this dialect has and CSS does not
`component`/`variant`/`instance` with restricted `overrides`, `cornerSmoothing` (squircle), text-on-path, `ellipse` arcs, `polygon`/`star`, `masonry` grid, `angular-gradient`/`diamond-gradient`, `liquid-glass`, procedural `tear` edges/holes, paint-only `offsetX`/`offsetY`/`scaleX`/`scaleY`, slide transitions, multi-page documents, sibling masking, per-element `mix-blend-mode` + per-layer `blendMode`/`opacity`, and `scroll-x`/`scroll-y`.

## Silent Traps
- **Free-canvas text width**: omitted `width` defaults to a character estimate (`200px` only when empty) — set `width`, `sizing: { width: "max-content" }`, or `white-space: "nowrap"` when exact wrapping or single-line measurement matters.
- **`@instance ... in #p at (x, y)` uses canvas coordinates**, not parent-local ones (use `left`/`top` inside `{ ... }` for local placement). `@move` preserves canvas coordinates, rewriting local `x`/`y`.
- **`:root` holds colour and number tokens only** (not font stacks).
- **Unresolved `var(--x)` without fallback errors** (use `var(--x, fallback)` when a default is needed); `var(--x)` binds live only when resolving to `doc.tokens[]` in a bindable slot.
- **Stack order**: stored `fills[]`, `strokes[]`, and `effects[]` are **bottom-first** (`[0]` underneath, last on top); CSS strings (`background`, `box-shadow`, `text-shadow`) are **top-first** and reversed on load.
- **Text ink is `fills` (flat `color` for a single solid); `style.color` is not stored.** Do not send both `fills` and `background` in one patch (`background` replaces the whole `fills` stack).
- **`opacity` is `0..1`** (`"50%"` → `0.5`; numbers `> 1` clamp to `1`).
- **Default border width is `1px`** (not CSS `medium` 3px) when `border-style` or `border-*-width` is written alone.
- **`text-overflow` requires `line-clamp` / `maxLines`** or it is dropped and reported; **`text-decoration` drops colours** (`"underline #f00"` keeps underline only).
- **`background: "url(<assetId>)"` (`background-image`) resolves to an image fill**; external URLs/local paths are rejected — register in `doc.assets[]` first.
- **`scale` is mirror-only** (`"-1 1"` / `"1 -1"`); magnitudes `!== 1` are refused (resize with `width`/`height`).
- **`line-height` bare numbers are multipliers**, not px (`27` on 23px font = 621px; `check` flags bare numbers `> 4`). Write `"27px"` for px.
- **`path` `d` is raw geometry**, not scaled by `width`/`height`. Pass `viewBox: "0 0 24 24"` to bake scale once on load (scale `strokes[].width` by `size / 24` for outline icons; resizing via canvas/patch also bakes into `d`). For branching graphs or multi-region fills, supply `network: { vertices: [{ x, y, mirror?, cornerRadius?, strokeCap?, strokeJoin? }], segments: [{ start, end, tangentStart?, tangentEnd? }], regions?: [{ windingRule?, loops: number[][], fills? }] }` instead of `d` (`network` wins if both given; `viewBox` bakes into `network` too).
- **Top-level frame names are editor chrome** — never exported or rendered in `?view=canvas`.

## Layout Guides

Editor-only rulers on `frame` and `component` (`layoutGuides`; ignored by layout, never exported, rejected on `componentSet`/`instance`). Saved `layoutGuide` styles (`guides: LayoutGuide[]`) copy by value.

```jsonc
"layoutGuides": [
  { "kind": "columns", "count": 5, "align": "stretch", "gutter": 20, "margin": 0, "color": "#FF00001A" },
  { "kind": "rows",    "count": 3, "align": "start", "height": 96, "gutter": 16, "margin": 40 },
  { "kind": "grid",    "size": 8, "color": "#0000000D", "visible": false }
]
```

| key | applies to | meaning |
|---|---|---|
| `kind` | all | `columns` \| `rows` \| `grid` (required). |
| `count` | columns, rows | Number of bands (required). |
| `align` | columns, rows | `start` \| `center` \| `end` \| `stretch` (default `stretch`). |
| `width` / `height` | columns / rows | Band size; required unless `align: "stretch"`. |
| `size` | grid | Cell size (required). |
| `gutter` | columns, rows | Gap between bands (default `0`). |
| `margin` | columns, rows | Both ends for `stretch`; starting edge (`left`/`top`) for `start`/`center`/`end` (default `0`). |
| `color` | all | `#RRGGBB` / `#RRGGBBAA` (default `#FF00001A`). |
| `visible` | all | `false` hides guide. |

## Paints, Strokes & Fills

- **Fill Stack**: `fills: [...]` (stored **bottom-first**; `fills: []` = transparent). Non-text writes canonical `fills[]`; plain single solid text fill compacts to `color: "#..."`.
- **Bulk Recolour**: `@recolor [#targetId] [include-bound] #FFFFFF -> var(--ink), #8B94F5 -> #6366F1;` (or block form `@recolor #targetId { #FFFFFF: var(--ink); }`) simultaneously rewrites fills, gradient stops, strokes, shadow colours, and `spans[].style.color` across `#targetId` (or active page). `var(--token)` / `$token` targets bind `tokenId`; existing token/style bindings stay untouched unless `include-bound` is set.
- **Image Fills**: An image is a **fill layer**, not an element type (`{ "type": "image", "assetId": "asset_1", "fit": "cover", "focalPoint": { "x": 0.5, "y": 0.5 } }`).
  - `fit`: `"cover"` (default), `"contain"`, `"fill"`, `"crop"`.
  - `focalPoint` (0..1) snaps each axis to 3 bands (cutoffs `0.34` / `0.66`: start / middle / end).
  - For precise framing, use `fit: "crop"` with `crop: { x, y, scale, rotation? }` (requires `assets[].width`/`height`, ignored on other fits): `x`/`y` are bitmap top-left offsets as fractions of box width/height, `scale` multiplies cover scale (`1` = exact cover), `rotation` is clockwise degrees. To match CSS `object-position: fx fy` at cover scale: with `base = max(boxW/natW, boxH/natH)`, set `scale: 1`, `x: (boxW − natW·base)·fx / boxW`, `y: (boxH − natH·base)·fy / boxH`.
- **Gradients**:
  - `linear-gradient`: `angle` (90 = left-to-right), `stops: [{ color, offset: 0..1 }]` (or two-stop shorthand `{ from, to, fromOffset, toOffset }`, never mixed with `stops`).
  - `radial-gradient` / `diamond-gradient`: `center: { x, y }` (box fractions), `radius` or `rx`/`ry` (box fractions, not px: `0.5` reaches edges, `0.71` corners), `angle`, `stops`. CSS `radial-gradient(circle ...)` resolves against element box. Put a transparent stop at `offset: 1` for soft falloff.
  - `angular-gradient` (accepts CSS `conic-gradient()`): `center`, `angle` (clockwise from top), `stops`.
  - Stops must be `{ color, offset }` objects with parseable colours (hex, colour function, named, `$token`, `var()`); invalid colours or tuples are refused with a repair.
- **Pattern Fills**: `{ "type": "pattern", "motif": "dots"|"grid"|"diagonal-stripes"|"crosshatch"|"checker", "tile": { "width": 16, "height": 16 }, "scale"?, "spacing"?: { "x", "y" }, "angle"?, "weight": 6, "alignment"?: "start"|"center"|"end", "foreground": "#0F172A", "background"?, "tileType"?: "rectangular"|"horizontal-hexagonal"|"vertical-hexagonal" }`. Also valid in `strokes[].paint`. Hexagonal stagger applies to `dots`/`grid`/`checker`.
- **Shader Fills**: `{ "type": "shader", "shader": "fish:mesh-gradient", "params": {...}, "seed": 7, "time": 0, "speed": 0 }` (also valid in `strokes[].paint`).
  - Built-ins (read-only): `fish:mesh-gradient`, `fish:grain`, `fish:warp`, `fish:dither`, `fish:halftone`, `fish:liquid-metal`.
  - Custom shaders in `doc.shaders[]` (authored via `@shader "custom-..." "Name" { source: "vec4 shade(vec2 uv) { ... }"; inputs: [...]; }`; `id` cannot start with `fish:`). GLSL ES 3.00 body ≤ 16 KB, y-down UV `0..1`, uniforms `u_resolution`, `u_time`, `u_seed`, helpers `fish_hash`, `fish_hash2`, `fish_noise`, `fish_fbm`, `fish_voronoi`, `fish_oklab_mix`; typed `inputs[]` (`number`/`color`/`point`/`choice`) map to `u_<name>`. `speed` (`0..10`) animates in preview/present; exports bake at `time`.
- **Strokes**: `strokes: [{ color, width, style: "solid"|"dashed"|"dotted", align: "inside"|"center"|"outside", side: "all"|"top"|"right"|"bottom"|"left"|"custom", dashArray?: [dash, gap], paint? }]` (bottom-first). CSS `border*` shorthands draw `align: "inside"` (deducted from content boxes) and split into multiple rows when sides differ in colour/style; bare `strokes[]` rows default to `align: "center"`. `"dotted"` renders round dots (`0 2w`, round cap) unless `dashArray` or `cap: "butt"` (square `w w`) is set.
- **Corner Smoothing**: `border-radius` accepts `12`/`"12px"`, `"50%"` (elliptical `w/2 × h/2` on non-squares; use `9999px` for a stadium pill), elliptical `"rx / ry"`, 4-corner shorthands, and corner longhands (`border-top-left-radius`, etc.). `cornerSmoothing: 0..1` (iOS squircle `0.6`, disabled on elliptical radii).
- **Arcs**: `ellipse` supports `sweep` (`0..360`), `startAngle` (`0` = 12 o'clock, clockwise), `innerRadius` (`0..0.99`), `gap`.

## Effects, Filters & Blending

- **Effects**: `effects: [{ type: "drop-shadow" | "inner-shadow" | "layer-blur" | "backdrop-blur" | "liquid-glass" | "tear", color, offset: { x, y }, blur, spread?, blendMode?, enabled? }]` (stored **bottom-first**; CSS `box-shadow`/`text-shadow` strings are top-first and reversed on load). `blur` is radius in px (`layer-blur`/`backdrop-blur` use `blur`, never `radius`; unknown keys are rejected). On `text`, only `drop-shadow` applies (via `text-shadow`).
  - **`tear`**: `{ type: "tear", form?: "edge"|"hole"|"scrap", profile?: "torn"|"scallop"|"zigzag", side?: "top"|"right"|"bottom"|"left", at?: 0..1 | [0..1, 0..1], scale?: 150, roughness?: 0.6, fiber?: 0, seed?: 1, inset?: N | [t, r, b, l] }`. `side` required when `form: "edge"` (default); `at` (`1` = named edge, `[start, end]` tilts); `scale` (`16–900` px, `0` = straight cut); `roughness`/`fiber`/`seed` apply to `"torn"`; `inset` (`0..100%`) sets `"hole"`/`"scrap"` loop margin. Exports as plain path.
  - **`liquid-glass`**: `{ type: "liquid-glass", frost?: 0, refraction?: 80, depth?: 10, dispersion?: 50, lightAngle?: -45, lightIntensity?: 95, splay?: 20 }` (`frost`/`refraction`/`dispersion`/`lightIntensity`/`splay` `0..100`, `depth` `1..100` capped at 50% short side, `lightAngle` `-180..180°`).
- **Color filter**: image fill `fills[].adjust` (image layer only; element-level `adjust` is import-only). Offsets (`0` neutral): `exposure`, `temperature`, `tint`, `highlights`, `shadows`, `hueRotate`, `invert`, `grayscale`. Multipliers (`1` neutral, not percentages): `brightness`, `contrast`, `saturation`.

  | axis | neutral | range | effect |
  |---|---|---|---|
  | `exposure` | 0 | -5..5 (clamped) | stops (`2^v`) |
  | `brightness` | 1 | ≥0 (slider 0..2) | gain (folds with `exposure`) |
  | `contrast` | 1 | ≥0 (slider 0..2) | distance from mid-grey |
  | `saturation` | 1 | ≥0 (slider 0..2) | chroma (`0` = grey) |
  | `temperature` | 0 | -1..1 (clamped) | cool → warm |
  | `tint` | 0 | -1..1 (clamped) | magenta → green |
  | `highlights` / `shadows` | 0 | -1..1 (clamped) | top / bottom tone curve |
  | `hueRotate` | 0 | deg mod 360 | clockwise hue shift |
  | `invert` / `grayscale` | 0 | 0..1 (clamped) | full invert / grey |

  Values past an axis's hard bound clamp with a repair; values past a slider's `0..2` track render but trigger a `check` warning.
- **Masking**: `isMask: true` masks subsequent siblings (`mask-mode: "alpha" | "luminance"`, `mask-invert: true` in `luminance` mode only).
- **Lock**: `locked: true` disables canvas selection; pointer events pass through.
- **Blend mode**: `normal` (default), `darken`, `multiply`, `color-burn`, `lighten`, `screen`, `plus-lighter`, `color-dodge`, `overlay`, `soft-light`, `hard-light`, `difference`, `exclusion`, `hue`, `saturation`, `color`, `luminosity`. Accepted per element (`mix-blend-mode`) or per paint layer (`blendMode`).

## Typography, Spans & Text-on-Path

- **Text Style**: element-level CSS keys — `font-family`, `font-size`, `font-weight`, `font-style`, `line-height`, `letter-spacing`, `font-variant-numeric`, `text-align`, `vertical-align`, `text-transform`, `text-decoration`, `line-clamp`, `text-overflow`, `text-shadow` (folds into `effects[]`). `white-space: "nowrap"` sets width sizing to `max-content` (explicit `width` wins). Text ink is `fills` (compacted to `color` for a single solid); text styles carry typography only (see Design Tokens & Styles).
- **Vertical alignment**: a box taller than its text defaults to `vertical-align: "top"`. Set `vertical-align: "middle"` (or `"bottom"`) explicitly when centering inside badges/circles (`--audit` only checks vertical centering when explicitly declared).
- **Vertical text**: `writing-mode: "vertical-rl" | "vertical-lr" | "sideways-rl" | "sideways-lr"` on `text` folds to `rotation: 90` with swapped width/height about centre (`text-orientation: "upright"` / CJK `mixed` is reported, not rotated; rejected on non-text).
- **Fonts**: canvas resolves `fontFamily` from the host OS; declare embedded fonts in `fonts[]` with `src` for portable SVG export, or include a generic fallback (`"Inter, sans-serif"`) to signal intentional substitution (see Fonts, Assets, Links & Slides).
- **Spans**: `spans: [{ text, style: { color?, fontFamily?, fontSize?, fontWeight?, fontStyle?, letterSpacing?, textDecoration? } }]`. Run colours are literal (no `tokenId`; `$token`/`var(--name)` materialise on load/op). Reserve `spans` for ranges that differ from the paragraph — full-length spans duplicating properties owned by `textStyleId` pin those properties and trigger a `check` warning.
- **Text on Path**: `onPath: { pathId: "shape_id", startOffset: 0..100, side: "out" | "in" }`.

## Components & Instances

- **System & Masters**: Promote repeated UI (buttons, cards, nav items, badges) to `type: "component"` masters (or `componentSet` variants) on a dedicated `Components` page (`@add-page "Components";`, exclude via `check --skip-page`), then place `type: "instance"` nodes on screen pages. Masters must live in the same document (`componentId` pointing at a `frame` or missing id renders a dashed box and errors in `fish check`).
- **Instance element vs overrides**: Transforms (`rotate`, `scale`, `transform`), placement (`x`, `y`, `position`), opacity, and outer styling (`fills`, `strokes`, `border-radius`, `overflow`, `instanceScale`) go directly on the `instance`. `overrides[]` targets child layers inside the master (`"slot/dot"` addresses nested instances; recursion caps at 32 levels). Instances carry **no `children`** — edit the master or `@detach` first.
- **Instance sizing**: Omitted `width`/`height` copies the master; explicit `0` stays `0`; use `sizeOverride: true` to pin a non-master size (including overriding a master's `fit-content`/`max-content` axis). For stretchable instances (`sizing: { width: "fill" }` or `align-items: "stretch"`), give the **master** `display: "flex"` with child `sizing: { width: "fill" }`.
- **Slot addressing (`master child id` vs `name` vs derived id)**: Inside `@instance #inst of #master { override "<slot>" { ... } }`, `<slot>` targets the **master child's `id`** (or a unique child `name` when unambiguous; nested instances use `"slot/child"`). On the canvas, each derived child has id `${instanceId}_${masterChildId}`. Use `inspect_node({ id, allSlots: true })` to get a ready-to-paste `overrideTemplate`.
- **Placement (`at (x, y)` vs `left`/`top`)**: `@instance #i of #cmp in #parent at (x, y)` sets **canvas coordinates**; for parent-local placement inside a free frame, use `left: Npx; top: Npx;` inside the `{ ... }` block.
- **Sparse overrides & swap survival**: Override only what differs (absent keys inherit; explicit keys like `fills: []` override). `overrides[].targetId` targets a master node id; swapping `componentId` remaps overrides by matching layer `name` (same occurrence) only when both masters share the same base value for that property.
- **Allowed Overrides**: `overrides[].property` is restricted to: `content`, `style`, `spans`, `fills`, `strokes`, `effects`, `adjust`, `border-radius`, `cornerSmoothing`, `mix-blend-mode`, `interactions`, `visibility`, `opacity`, `fillEnabled`, `assetId`, `locked`, `overflow`, `componentId`, `fillStyleId`, `strokeStyleId`, `textStyleId`, `effectStyleId`, `tokenBindings`, `themeMode`, `numberMode`, `scroll-x`, `scroll-y`, `scroll-behavior` (camelCase aliases accepted on input).
- **Non-overridable properties**: Layout and geometry keys (such as `width`, `height`, `padding`, `gap`, `x`, `y`, `icon`) cannot be overridden on derived instance children — attempting to patch them emits a warning/error listing the ignored keys and allowed properties.
- **Swappable Icon Slots**: `icon` is not overridable on a resolved path — make each icon a small `component` master, place an `@instance` inside the parent master, and override `componentId` on that nested slot (`override "icon_slot" { componentId: "#ic_search"; }`).

## Fonts, Assets, Links & Slides

- **Fonts**: `fonts: [{ family, src?, weight?, style? }]`. Both the interactive canvas (`@font-face` injection) and `exportCanvasSvg` load entries with `src` (relative paths resolve against the document directory; only `data:` URIs travel in standalone `.fish.html`; `fish check` verifies `src`). Unlisted font families trigger a `check` warning unless a generic fallback is included (`"PingFang SC, sans-serif"`, `"SF Pro Display, sans-serif"`), which also silences `--strict-assets`.
- **Assets**: `assets: [{ id, name, uri, width?, height?, credit? }]` (sourcing/licences/4K limit in `assets.md`). Authoring JSON may pass `file: "./assets/x.avif"` and `trim: true` (alpha-crop); `./tools/fish compose` inlines `file` into `uri` and drops both authoring keys. Every `assetId` must exist in `assets[]` (`check` error if missing). In Flat DSL, `#id photo { assetId: "..."; }` creates an image-filled `rect`, and patching `assetId: "..."` on a paintable node updates its image fill directly.
- **Interactions**: `interactions: [{ trigger?, action, ... }]` (top-to-bottom per trigger; `navigate`, `url`, `back`, `open-overlay`, `swap-overlay`, `close-overlay` are terminal).
  - **Triggers**: `click` (default), `drag`, `hover` (leave closes hover-opened overlay), `press` (release closes press-opened overlay), `delay` (`delayMs`, default `1000`, `0..60000`), `mouse-enter`, `mouse-leave`, `mouse-down`, `mouse-up`.
  - **Actions**: `navigate` (`{ frame, transition?, durationMs?, easing?, direction? }`), `open-overlay` (`{ frame, overlay?: { position?, x?, y?, width?, height?, backdrop?, closeOn? }, transition?, ... }`; `position`: `center`, `top-left`, `top-center`, `top-right`, `bottom-left`, `bottom-center`, `bottom-right`, `left`, `right`, `custom`), `swap-overlay`, `close-overlay`, `back`, `scroll-to` (`{ target, offset?: { x?, y? } }`), `change-to` (`{ variant: { Prop: "Val" }, target?, transition?, durationMs?, easing? }`; `hover`/`press` auto-revert), `url` (`{ url }`; unconditional `click` → `url` works in `?view=canvas` and SVG `<a>`).
  - **Hover & pressed states**: sparse visual overrides in `hover` / `pressed` (`fills`, `fillEnabled`, `strokes`, `effects`, `opacity`, `mix-blend-mode`, `border-radius`, `rotate`, transforms `offsetX`/`offsetY`/`scaleX`/`scaleY`, shape geometry `sweep`/`startAngle`/`innerRadius`/`gap`/`sides`/`points`, `color`, `style`, `textStyleId`), optional `stateTransition: { durationMs?, easing? }` (default `150ms` `ease-out`; `0` instant), and `followParentState: true` to transition nested text/icons with their parent.
- **Presentations**: Top-level `frame`, `component`, `componentSet`, `code`, and `instance` nodes form slides in reading order (hidden, zero-area, or overlay-only frames are skipped; `startFrameId` selects the first slide). `slide: { transition: "none"|"dissolve"|"push"|"slide"|"morph", durationMs: 600, easing: "ease-in-out", direction: "right", skip: false }` describes leaving a slide (`morph` matches layers by name; `skip: true` omits from linear paging while still navigable via `navigate`; dropped with a repair on other types).

## Code Components

- **Tools**: Author and update live code components via `write_code_component` and `read_code_component` (never put component source into `edit_canvas`).
- **TSX mode (`lang: "tsx"`)**: Import React hooks from `"react"`, style with Tailwind CSS classes (template literals supported) or inline styles, and default-export a function component. Expose Inspector controls with `import { defineProperties } from "fish:react"` (or `"figma:react"`):
  `defineProperties(Card, { title: { label: "Title", kind: "string", default: "Hello" }, count: { label: "Count", kind: "number", default: 1, min: 0, max: 10, step: 1 }, active: { kind: "boolean", default: true }, accent: { kind: "color", default: "#E8A33D" }, mode: { kind: "choice", options: ["a", "b"], default: "a" } });`
  Prop kinds: `string` (`multiline?`), `number` (`min?`, `max?`, `step?`), `boolean`, `color`, `choice` (alias `enum`).
- **HTML mode (`lang: "html"`)**: Raw HTML/CSS/JS running inside a sandboxed iframe. Read live state with `window.FISH.getState()` (`{ props, tokens, theme, numberMode, size }`), subscribe to hot updates with `window.FISH.onUpdate(cb)`, resolve assets with `window.FISH.getAsset(id)`, and optionally declare Inspector props via `<script type="application/json" data-fish-props>[{"name":"title","kind":"string","default":"Hello"}]</script>`.
- **Assets & Tokens**: Reference document images with `src="asset:<assetId>"`, `url(asset:<assetId>)`, or `window.FISH.getAsset("<assetId>")`. Read document tokens via `var(--fish-token-<slug>)` or `window.FISH.getState().tokens`.
- **Incremental edits & identity**: When updating an existing module, pass `codeId` (and optionally `elementId` / `targetElementId`) with `edits: [{ oldText, newText }]` instead of resending full `source`. If a `codeId` has exactly one instance on the target page, passing `codeId` updates it in place.
- **Network**: Sandboxes run offline by default (`allowNetwork: false`, no `allow-same-origin`). Set `allowNetwork: true` only when importing npm packages or `https://` URLs.

## Inspection & Verification APIs

**Headless URL protocol** (`chrome --headless --dump-dom "file://...?report=1"`):
- `?view=canvas`: viewport-uncull artboard render (`&page=<id>`).
- `?report=1&page=<id>&element=<id>&scale=N`: emits `<script id="fish-report">` JSON (`repairs`, `validate`, `layout`, cropped `element` bounds).

**Runtime bridge (`window.__fish`)**:

| Member | Signature / Type | Description |
| :-- | :-- | :-- |
| `id` | `string` | Current document ID. |
| `options` | `object` | Workbench viewer options. |
| `doc` | `DesignDocument` | Live design document state. |
| `normalize(candidate)` | `(doc) => { document, repairs }` | Normalizes candidate JSON and returns repairs. |
| `validate()` | `() => [{ level, message, elementId }]` | Semantic validation diagnostics. |
| `check(options?)` | `(opts) => CheckReport \| Promise<CheckReport>` | Returns `{ ok, counts, lossyRepairs, findings, repairs, failReason, geometry?, ink? }`. `{ doc }` checks authored JSON; `{ ink: true }` runs DOM text-ink audit on open page (async; incompatible with `{ doc }`). |
| `measure(id)` | `(id) => Box \| null` | Canvas bounds of element. |
| `measureAll()` | `() => Box[]` | Bounds for all elements. |
| `layoutDebug()` | `() => [{ id, box, childrenBox, delta, overflow }]` | Layout container deltas and overflow. |
| `exportCanvasPng(options?)` | `(opts) => Promise<string>` | Exports artboard/selection to PNG data URL. |
| `exportCanvasSvg(options?)` | `(opts) => Promise<string>` | Exports artboard/selection to SVG markup. |
