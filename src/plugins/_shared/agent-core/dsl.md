# FISH DSL Reference

This reference is for agents authoring FISH single-file HTML documents (`*.fish.html`): the Flat DSL authoring syntax, the stored JSON document model, tokens and styles, element primitives, CSS deltas, paint, typography, components, and the traps that do not announce themselves.

## Reference & Canonical Schema

Inspect `templates/blank.fish.html` for the container shape (`#design-doc`, `#fish-assets`, `#fish-comments` hold document data; `#fish-rt-css`, `#fish-rt`, and the inline loader are shell-owned — mutate only through `./tools/fish`).

Three layers, in order of authority:

1. **`fish check` / the normalizer** — the executable truth.
2. **`tools/fish.schema.json`** — the published contract: one spelling per key, the one the file writes. Aliases are not published. It is a large reference file: instead of loading it whole, run `./tools/fish schema` to list definitions and keys, `--find <word>` to search descriptions/enums, or `./tools/fish schema <key|Def>` (`--json` for a machine) to inspect one. It is descriptive, not the runtime validator.
3. **This document** — DSL structure, tokens/styles, element primitives, CSS deltas, silent traps, and `--geometry`/`--audit` diagnostic definitions. CLI command syntax lives in `./tools/fish --help`; end-to-end authoring workflows live in `workflow.md`. If this file disagrees with the schema or engine, the schema/engine wins.

### HTML In — Seed vs Embed

- **`fish import page.html` (authoring seed)**: measures rendered flex/grid/text in headless Chromium into editable DSL elements (`workflow.md §2`). Page `id` attributes (`A-Za-z0-9_-`) become element `id`s (collisions or invalid chars mint new ids listed in `unmapped`; fixed-viewport; baked positions listed in `downgraded`). Seed only — never re-import over an edited `.fish.html`.
- **`type: "html"` (view-only iframe)**: displays external `src`, inline `srcdoc`, or a `fish-html:<key>` reference into `htmlSources` (the table stores each distinct document once) with optional `posterAssetId`; contents are not FISH elements, cannot be edited, and drop from static SVG/PNG exports.

### Diagnostics (`check --geometry` & `check --audit`)

- **`--geometry` (Node, no browser)**:
  - `overflow` — in-flow child extends beyond container content box (often text missing a width mode).
  - `clipped` — child painted box (including rotation) is clipped by an ancestor with `overflow: "hidden" | "auto"`.
  - `zero-size` (`warning`) — painted container with children collapsed to `0px` on an axis.
  - `unused-space` (`info`) — downward stack ends well short of a fixed `height` (prefer `fit-content`).
  - `guide-degenerate` (`warning`) — layout guide renders no bands/grid (`count: 0`, `size: 0`, `margin` leaves no room, or gutters eat box).
- **`--audit` (headless browser + report channel; reports `NOT RUN` on shells without it)**:
  - `align-not-applied` / `vertical-align-not-applied` — raw `#design-doc` alignment differs from computed style (vertical compares stored `vertical-align` against flex `justify-content`: `middle ↔ center`, `top ↔ flex-start`).
  - `ink-not-centred` / `ink-not-right` / `ink-not-centred-y` — glyph ink misses box centre/edge by > tolerance (`vertical` fires only when vertical alignment was explicitly claimed).
  - `group-not-centred` (`warning`) — label misses centre of a same-line companion icon (within one gutter, comparable height, excluding background/full-bleed textures).
  - `no-ink` — text box has content but renders no visible ink (`textPath` is skipped with reason; empty boxes are skipped).
  - **Tolerance**: defaults to `1px`; pass `--audit-tolerance N` (`0.25–16` canvas px) for graphic layouts.

## Flat DSL

Flat DSL is the default authoring syntax for FISH documents (`edit_canvas` tool calls, `.fish` files, `fish apply --dsl`, or stdin starting with `:root`, `@page`, `#id`, or `@rule`; fenced ```` ```fish ```` blocks are also accepted for legacy compatibility). It is a depth-1 block language: top-level blocks hold declarations with CSS-flavored property spellings and no nested JSON. The stored document stays canonical JSON (`design-doc`, dialect `0.1`).

### Block forms

| Form | Meaning |
| :-- | :-- |
| `:root { --bg: #0E0F14; --radius-card: 20px; }` | Create or update tokens: hex colors become color tokens, numbers and `px` values become number tokens. |
| `:root[theme="dark"] { --bg: #08090D; }` | Write token mode overrides (`theme` or `mode` attribute). |
| `#id <type> "Layer Name" { ... }` | Create a new element. The type is required; the quoted name is optional. |
| `#id <type> "Name" in #parent at 0 { ... }` | Create inside a parent (at an optional index), or use `at (x, y)` for free coordinates or `side-by-side` for canvas flow. |
| `#id { color: var(--ink); }` | Patch an existing element. A bare `#id` block never creates a new element. |
| `#a, #b { padding: 16px; }` | Patch several existing elements with the same declarations. |
| `children: #a, #b;` | Order children inside a parent block (forward references resolve topologically). Equivalent to `parent: #parent;` plus optional `index: N;` on the child. |

Element types accepted in a creation block: `frame`, `text`, `rect`, `ellipse`, `polygon`, `star`, `path`, `line`, `arrow`, `icon`, `photo`, `video`, `html`, `component`, `instance`, `boolean`. (`componentSet` containers are created via `@variant`, not directly as a `#id componentSet` block.)

Use `#"my node/1"` when an element id contains characters outside `[A-Za-z0-9_$:-]`.

### At-rules

| At-rule | Meaning |
| :-- | :-- |
| `@page "Page 2";` | Scope all following blocks to an existing page by id or exact name. It never creates a page; omit it for the active page. `pageId` on `edit_canvas` (or ` ```fish page="Page 2" ` on legacy fenced blocks) sets the initial page scope. |
| `@add-page "Components" [as #page_components];` | Create a new empty page and scope all following blocks to it (the active viewport page is unchanged). Fails when a page with that name or id already exists, and is available as the `add-page` op. |
| `@remove-page "Scratch" [force];` | Remove a page by name or `#page_id` (refuses the last remaining page, non-empty pages, or pages owning masters referenced from other pages unless `force` is passed). Available as the `remove-page` op. |
| `@remove #a, #b;` | Remove elements. |
| `@move #a in #parent at 0;` | Move an element to a parent and optional index. |
| `@duplicate #a x 3 in #parent;` | Duplicate an element (`x N` optional, default 1). |
| `@component #a;` | Turn an element into a component master. |
| `@extract #source as #master [to "Components"];` | Clone an existing element to a master (creating the target page if absent) and atomically replace it in place with an instance inheriting parent, index, size, and placement. |
| `@swap #old [with #new] of #master { override "slot" prop: val; }` | Atomically replace an existing element with an instance of `#master` inheriting parent, index, size, and placement; rolls back on override error. |
| `@variant #btn State=Hover;` | Create a component variant. |
| `@boolean subtract #out "Name" from #a, #b;` | Boolean operation (`union`, `subtract`, `intersect`, `exclude`). |
| `@instance #i of #component in #parent { override "slot" content: "Save"; }` | Instantiate a component (also accepts `at N`, `at (x, y)`, `side-by-side`); `override "<path>" <prop>: <value>;` patches a slot or nested target (`"slot/child"`). |
| `@replace #id <type> "Name" [in #parent] { ... }` | Replace an existing element keeping its id (idempotent: inserts if `#id` does not yet exist). |
| `@wrap flex|grid [direction=row|column] [columns=N] [gap=N] [padding=N] #a, #b;` | Wrap sibling elements into one new flex/grid frame (`columns` applies to `grid`). |
| `@repeat count=N as=item in #parent { #item_$i <type> { ... } }` | Repeat one template block; `$i` and `$item` interpolate (`over=["A","B"]` instead of `count=N`). |
| `@reset #instance;` | Clear overrides on an instance. |
| `@detach #instance;` | Expand an instance into a plain frame. |
| `@add-variant #variant Property;` | Add a new variant to the set from an existing variant. |
| `@ops [ { "op": "...", ... } ];` | Escape hatch: apply a non-empty low-level JSON op array directly (e.g. `insert-html`, or any op not yet given flat syntax). |

### Declarations and values

- Declarations end with `;` or a newline; commas belong inside value lists (`children: #a, #b;`, `font-family: Inter, sans-serif;`, gradients, shadows).
- Property values use CSS spellings and pass through the normalizer: `display: flex` / `grid`, `flex-direction`, `gap`, `padding`, `background`, `color`, `border`, `border-radius`, `box-shadow`, `font-size`, `letter-spacing`, `opacity`, `width: fill;`, `height: fit-content;`, `var(--token)`.
- `font: 600 15px/1.2 Inter, sans-serif;` expands shorthands into font style/weight/size/line-height/family (Flat DSL only; `oblique` folds to `italic`, and explicit longhands win).
- Clearing: `background: none;` → no fills, `border: none;` → no strokes, `box-shadow: none;` → no effects, `<prop>: unset;` removes a stored property. `display: none;` hides the element while preserving its auto layout.
- Complex values such as `effects: [{"type":"liquid-glass"}];`, `fills`, or `network` take strict double-quoted JSON (single-line or formatted across multiple lines, including after a newline such as `fills:\n[...]`). No trailing commas or single quotes inside JSON literals.
- The agent host commits valid blocks and reports failures with block line numbers and hints; partial execution keeps successful sibling blocks.
- `@ops [ ... ];` accepts any published low-level op array when no flat form exists (`insert-html`, query-based `batch-patch`, nested `@repeat` templates, or `position` on `@move`/`@duplicate`); prefer flat syntax for routine authoring.

### Example

```css
@page "Page 1";

:root {
  --bg: #0E0F14;
  --ink: #F5F6FA;
  --accent: #FF9F0A;
}

#alarm frame "Alarm Screen" side-by-side {
  width: 390px;
  height: 844px;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  overflow: hidden;
  children: #hdr, #ico;
}

#hdr text "Title" {
  content: "9:41";
  font: 600 48px/1 Inter, sans-serif;
  color: var(--ink);
  width: max-content;
}

#ico icon "Sun" { icon: lucide:sun; size: 20px; color: var(--accent); }
#hdr { color: var(--accent); }
```

## Document Structure

FISH documents encapsulate state in a single JSON block:

```html
<script id="design-doc" type="application/json">
{
  "version": "0.1",
  "name": "My Design",
  "canvas": { "unit": "px", "background": { "type": "solid", "color": "#0D0D0D" } },
  "pages": [{ "id": "page_1", "name": "Page 1", "children": [...] }],
  "activePageId": "page_1"
}
</script>
```

- **Dialect**: `"version": "0.1"` is required.
- **Canvas bounds**: Infinite by default — omit `canvas.width` and `canvas.height` (and `pages[].canvas.width`/`height`) so exports, previews, and camera fit follow the visible content bounds. Declare both positive `width` and `height` (e.g. `{ "width": 1920, "height": 1080, "unit": "px", "background": ... }`) only for fixed-size decks, posters, or bounded artboards; incomplete or non-positive dimensions are ignored with a `canvas` repair.
- **Variables & Math**: `variables: { "--color": "#FFF" }` resolves `var(--color, fallback)` — and `var(--token-name)` also falls back to matching `doc.tokens[]` entries (`variables` takes precedence). Inside a bindable token slot, a whole-value `var(--token-name)` binds live (`tokenId` / `tokenBindings`) just like `$token-name`; inside compound `calc()` or non-bindable slots, `var(--token-name)` substitutes the token's value for the node's active mode at load/op time. Length values support px, bare numbers, `rem` (16px), and constant `calc()` / `min()` / `max()` / `clamp()`.
  This `variables` table is **authoring-time substitution only** when not backed by `doc.tokens[]`. For reusable, mode-aware values across edits, declare them in [Design Tokens & Styles](#design-tokens--styles).
- **Pages**: A page holds its tree in `children`, and that is the only place it lives: `pages: [{ id, name, canvas, children }]` + `activePageId`.
- **Presentation backdrop**: the colour painted behind every slide while presenting is a page property. `canvas.presentBackdrop: { "type": "solid", "color": "#111111" }` sets it; `canvas.presentBackground: true` binds it to that canvas `background` instead, so the deck follows the canvas. With neither, the stage is the editor's paper surface. Both are deck settings only — the editing canvas is unchanged, and the inspector's **Prototype → Background** section writes them per page.
- **Relaxed JSON**: Comments (`//`, `/* */`) and trailing commas are accepted on parse. String values containing `</` must escape it as `\u003c/`.

## Design Tokens & Styles

Two tables, and which table an entry is in **is** its role: `doc.tokens[]` holds a value (a colour or a number), `doc.styles[]` holds a set of declarations a layer applies. A reference that crosses the tables is an error, not a warning.

```json
{
  "tokens": [
    { "id": "tok_surface", "name": "color/surface", "type": "color",
      "value": "#FFFFFF", "modes": { "dark": "#0A0A0A" } },
    { "id": "tok_scrim", "name": "color/scrim", "type": "color", "value": "#00000066" },
    { "id": "tok_radius", "name": "radius/card", "type": "number", "value": 12, "category": "radius" }
  ],
  "styles": [
    { "id": "style_card", "name": "surface/card", "styleType": "paint",
      "paints": [{ "type": "solid", "color": "#FFFFFF", "tokenId": "tok_surface" }] }
  ],
  "modes": [{ "id": "light", "name": "Light" }, { "id": "dark", "name": "Dark" }],
  "activeTheme": "dark"
}
```

| Table | `type` / `styleType` | Payload | How a layer points at it |
| :-- | :-- | :-- | :-- |
| `tokens` | `color` | `value`, `modes?` — one hex, alpha in the last byte | `fills[].tokenId`, `fills[].stops[].tokenId`, `strokes[].tokenId`, `effects[].tokenId` |
| `tokens` | `number` | `value` (px), `category?`, `modes?` | `tokenBindings: { prop: tokenId }` |
| `styles` | `paint` | `paints` (one solid, a gradient, or a stack) | `fillStyleId` |
| `styles` | `text` | `style` | `textStyleId` |
| `styles` | `effect` | `effects` | `effectStyleId` |
| `styles` | `stroke` | `strokes` | `strokeStyleId` |

Consequences worth knowing before authoring:

- **A colour token is one value, not a paint.** `value` is `#RGB`, `#RRGGBB` or `#RRGGBBAA` (or `transparent`); translucency is the last byte, and there is no `opacity` field on a token.
- **A style has no `modes`.** A style that must change per mode follows a token: `paints[0].tokenId`, `style.tokenBindings`, `effects[].tokenId`. The chain resolves token → style → layer.
- **A one-solid paint style is a legal style** — but if the thing you are naming IS the colour, use a colour token. The UI only creates tokens for single colours.
- **Alias tokens are direct, same-type references.** Any `tokens[].value` or `tokens[].modes[modeId]` slot may hold `{ "ref": "tok_..." }` pointing to another token of the same `type` (`color → color`, `number → number`), forming a DAG (no cycles, no modifiers/expressions). When authoring by hand, write `"$name"` (id, exact name, or slug) in that slot — `normalize` expands it to `{ "ref": "<id>" }`.

**Referencing** (the value stays materialised beside the id; the engine rewrites it in the same commit when the token changes):

| Field | Points at | Use |
| :-- | :-- | :-- |
| `fills[].tokenId` | colour token | One paint layer follows the token. |
| `fills[].stops[].tokenId` | colour token | One gradient stop follows the token; `color` stays materialised beside it. Editing that colour detaches the stop. |
| `strokes[].tokenId` / `strokes[].paint.tokenId` | colour token | Stroke colour follows the token. |
| `effects[].tokenId` / `effects[].tokenBindings` | colour token / number token | Shadow colour or radius follows the token. |
| `tokenBindings: { prop: tokenId }` | number token | `border-radius`, the four corners `border-top-left-radius` / `border-top-right-radius` / `border-bottom-right-radius` / `border-bottom-left-radius`, `gap`, `row-gap`, `column-gap`, `padding`, `padding-top` / `padding-right` / `padding-bottom` / `padding-left`, `stroke-width`, `font-size`, `line-height`, `letter-spacing`, `width`, `height` (camelCase aliases accepted on input). |
| `fillStyleId` / `strokeStyleId` / `effectStyleId` / `textStyleId` | a style id | The layer uses that named style; the engine copies its values in — naming it is enough, do not spell the same declarations out on the layer as well. |

- **Modes** are token configuration, not a second set of styles. See [Modes](#modes).

### Token shorthand (`$name` and `var(--name)`)

An id is minted (`tok_<replica>_<time>_<n>`), so a hand-written document cannot name a token by id. Write the **name** instead (`$name` or `var(--name)`), in the slot the value belongs to:

```jsonc
{ "type": "frame", "display": "flex",
  "gap": "$space-md", "padding": "$space-lg", "border-radius": "var(--radius-card)",
  "background": "$color-surface", "border": "1px solid $color-border" }
```

- **What `$x` / `var(--x)` may be**: the token id, its exact `name` (`$color/surface`), or its slug — same name lower-cased with `/` and spaces folded to `-` (`$color-surface`, `var(--color-surface)`). Id first, then name, then slug; two tokens landing on one slug is reported, never guessed. `variables` overrides `var(--x)` when the same name appears in both `doc.variables` and `doc.tokens[]`; `var(--x, fallback)` unwraps the fallback when `--x` is absent from both.
- **Where it is read**: colour — `background`, `color`, the colour inside `border`, `fills[i].color` / `strokes[i].color` / `effects[i].color`, `doc.styles[]`, and `spans[i].style.color`. Number — `gap`, `row-gap`, `column-gap`, `padding` (scalar, 1–4 array/string shorthand, or `{ top, right, bottom, left }` / `{ t, r, b, l }` side objects), `width`, `height`, `border-radius` and the four corner radii, `stroke-width`, `font-size`, `line-height`, `letter-spacing`, and `spans[i].style.fontSize` / `letterSpacing`. Inside compound expressions such as `calc(100% - var(--space-md))` or unbindable properties such as `margin`, `var(--name)` resolves against active element modes without creating a binding.
- **What it writes**: the reference AND the value, in the active modes — the same pair the inspector writes when you bind a token (`fills[].tokenId` + `color`, `tokenBindings` + the number). Authoring numeric `width` / `height` tokens also pins that axis to `"fixed"` sizing (`fills`/`spans` follow the rules below). The stored file never contains `$` or resolved `var()`.
- **`tokenId` and `tokenBindings` accept a name too**, so `"tokenBindings": { "gap": "space/md" }` resolves to the same entry without you knowing its id.
- **Not supported**: a token inside a per-side `border-top` (one colour covers every side; write it in `border`), a token inside a `box-shadow` string (write the shadow as an `effects[]` entry with `color` + `tokenId`), and per-side `border-top-width` (bind `stroke-width`).
- **A wrong `$x` (or a `var(--x)` with no entry in `variables` or `tokens[]` and no fallback) is an error, not a guess**: the declaration is dropped or reported as an unresolved custom property, which fails `fish check`.

- **Dangling references**: an id no `doc.tokens[]` / `doc.styles[]` entry backs still renders from the materialised literal, but it cannot be edited and every edit detaches it. `fish check` warns about one, and errors when an id is in the WRONG table.
- **Authoring rule**: if a value repeats, or is one of a scale (spacing steps, radii, type sizes, palette), make it a token and reference it. Two layers that must change together should share an id, not two identical literals.

### Modes

A mode is a named variant of the token table, not a parallel document. Define it once; every layer bound to a token follows it.

```json
"tokens": [
  { "id": "tok_surface", "type": "color", "value": "#FFFFFF",
    "modes": { "dark": "#0A0A0A" } }
],
"modes": [{ "id": "light", "name": "Light" }, { "id": "dark", "name": "Dark" }],
"activeTheme": "dark"
```

- `activeTheme` selects the document default; `themeMode` on a container overrides it for that subtree.
- Put per-mode values on the token (`tokens[].modes`), not on a style. A style has no `modes`; it follows a token through `paints[].tokenId`, `tokenBindings`, or `effects[].tokenId`.
- Only token- and style-bound values switch. Literal colours, `page.canvas.background`, and nodes outside the `themeMode` subtree keep the mode they resolved under. A token with no entry for the active mode falls back to `value`.
- Name modes by role (`light`, `dark`, `brand`), not by the colour they happen to use.

There is a **second, independent axis for NUMBER tokens**. Brightness (colour) and density (number) are different concerns: a dark-mode switch must never move every radius. Both axes therefore live side by side on the document:

```json
{
  "modes": [{ "id": "light", "name": "Light" }, { "id": "dark", "name": "Dark" }],
  "activeTheme": "dark",
  "numberModes": [{ "id": "compact", "name": "Compact" }, { "id": "mobile", "name": "Mobile" }],
  "activeNumberMode": "compact",
  "tokens": [
    { "id": "tok_radius", "type": "number", "value": 12, "category": "radius",
      "modes": { "compact": 8, "mobile": 6 } }
  ]
}
```

- `numberModes[]` / `activeNumberMode` mirror `modes[]` / `activeTheme` exactly: `activeNumberMode` selects the document default, `numberMode` on a container overrides it for that subtree (and is an allowed `overrides[].property`). Omitted `numberModes` means a single default mode — a document that never varies by density should not declare any.
- A **number token's `modes` map is keyed by NUMBER mode ids**, never by colour mode ids. The two key spaces are separate registries; putting a colour-mode key on a number token (or vice versa) silently falls back to `value`.
- Resolution is `element.numberMode → activeNumberMode → effectiveTheme → token.value`.
- Same fallback rules as the colour axis: a token with no entry for the active number mode uses `value`, and only token-bound values switch (`tokenBindings`, `effects[].tokenId` for radius). `fish check` warns when `activeNumberMode` names a mode `numberModes[]` does not declare.
- Name number modes by role (`compact`, `mobile`), not by the values they happen to hold.

## Element Primitives

All scene nodes belong to one of these types:

| `type` | Payload keys | Notes |
| :-- | :-- | :-- |
| `frame` | `children`, auto-layout keys, `overflow`, `border-radius`, `cornerSmoothing`, `section`, `fills`, `strokes` | Sole structural container. `section: true` makes it a named page region rather than a screen — see below. |
| `component` | as `frame` + `setId`, `variantProperties` | Reusable master component or set variant. |
| `componentSet` | `children`, `name`, `variantGroupProperties`, auto-layout keys | Container for component variants. Holds `component` children only; opt into Auto-Layout (`display: flex` / `grid`) or omit `display` for free-form positioning. |
| `boolean` | `booleanOp`, `children`, `fills`, `strokes`, `border-radius` | Non-destructive boolean container (`union`, `subtract`, `intersect`, `exclude`). Evaluates visible `children` bottom-up (`children[0]` is the base for `subtract`) and paints only the compiled silhouette with `evenodd` fill rule — never draws children individually. Rejects `display`, `overflow`, `scroll-x`/`scroll-y`, `layoutGuides`, and `slide`. |
| `instance` | `componentId`, `width`, `height`, `sizeOverride`, `overrides` (+ base element keys) | Renders master subtree; carries no `children`. As a canvas element, the instance itself supports all standard transforms (`rotate`, `scale`), coordinates, opacity, and paint. `componentId` must point at a `type:"component"` node — a `frame` is not a master and renders as a dashed empty box. An omitted width/height is copied from the master. |
| `text` | `content`, `style`, `spans`, `onPath` | Text element. Glyphs paint via `fills` (default black). |
| `rect` | `fills`, `strokes`, `border-radius`, `cornerSmoothing` | Rectangle / card shape. |
| `ellipse` | `fills`, `strokes`, `sweep`, `startAngle`, `innerRadius`, `gap` | Ellipse, pie slice, donut, gauge. |
| `polygon` | `sides` (3..24), `border-radius`, `cornerSmoothing`, `fills`, `strokes` | Regular polygon. |
| `star` | `points` (3..24), `innerRadius` (0..0.99), `border-radius`, `cornerSmoothing`, `fills`, `strokes` | Regular star. `points` counts spikes. |
| `path` | `d` or `network`, `fills`, `strokes`, `fill-rule` | Freeform vector path or multi-curve vector network. |
| `line` | `dx`, `dy`, `strokes` | Line segment from `(x, y)` to `(x+dx, y+dy)`. |
| `arrow` | `dx`, `dy`, `strokes` | Vector arrow with head at `(x+dx, y+dy)`. |
| `video` | `assetId`, `autoplay`, `loop`, `muted`, `controls`, `border-radius` | Embedded or external video player. |
| `html` | `src` or `srcdoc`, `border-radius` | Embedded web page. Dropped on static PNG/SVG export. `srcdoc` may be literal HTML or a `fish-html:<key>` reference into the document-level `htmlSources` table (keyed by content hash). Writing literal HTML is fine: the next save registers it. |

**Sections.** `{ "type": "frame", "section": true, "name": "Onboarding" }` is a named region of the page — Figma's section, modelled as a flag rather than a type so every tree operation (move, resize, reparent, nest, marquee, export) sees an ordinary container. It is a frame in every structural sense: children use its local coordinates and travel with it. It is not a screen, and the engine says so rather than pretending:

- `display`, `overflow`, `overflow-x`, `overflow-y`, `scroll-x`, `scroll-y` and `slide` transition keys are **dropped with a repair** — a section groups hand-placed layers, it does not place or clip them, and it does not present. `slide.skip: true` is kept and propagates to top-level frames inside the section.
- It lives at the **top level of the page**; the editor never places one inside another frame.
- Its `name` paints as an opaque pill just **above** the box while editing — chrome, like every frame title, never in an export or `?view=canvas`.
- Its plate is ordinary `fills` (`#1E1E1E` on the default dark page, `#FFFFFF` on a light one) and `border-radius` is ordinary too, so an export carries exactly what the canvas shows.

**Non-destructive boolean groups.** `{ "type": "boolean", "booleanOp": "subtract", "children": [...] }` combines its visible shape `children` live without baking them into a static path:

- `booleanOp` is `"union" | "subtract" | "intersect" | "exclude"`. `children[]` is ordered bottom-up (`children[0]` is the bottom-most layer, so `subtract` subtracts `children[1..]` from `children[0]`). Hidden children (`visible: false`) are skipped without deleting them, and nested `boolean` containers compose recursively.
- Only the compiled silhouette is painted (`fill-rule: evenodd`) using the boolean group's own `fills`, `strokes`, `effects`, and uniform `border-radius`; children are never drawn separately.
- `display`, `autoLayout`, `overflow`, `scroll-x`/`scroll-y`, `layoutGuides`, and `slide` are dropped with a repair.

```jsonc
{
  "type": "boolean",
  "booleanOp": "subtract",
  "name": "Badge Cutout",
  "x": 40,
  "y": 40,
  "width": 120,
  "height": 120,
  "fills": [{ "type": "solid", "color": "#E8A33D" }],
  "children": [
    { "type": "rect", "x": 0, "y": 0, "width": 120, "height": 120 },
    { "type": "ellipse", "x": 30, "y": 30, "width": 60, "height": 60 }
  ]
}
```

## CSS-Diff (How FISH Differs From Standard CSS)

FISH reads a fixed subset of CSS. This document names the common surface and the known deltas; it is not an exhaustive key list. The authoritative accepted surface is the normalizer and `tools/fish.schema.json` — run `./tools/fish schema` to list definitions/keys, `--find <word>` to search, or `./tools/fish schema <key|Def>` instead of reading that file whole; when unsure, run `fish check`, which reports an unknown property instead of guessing.

**Spelling — one per key.** The file speaks CSS. Write the CSS property name where CSS has one (`border-radius`, `flex-direction`, `font-size`), and the DSL name only where CSS has no equivalent (`layoutGuides`, `componentId`, `tokenBindings`). `tools/fish.schema.json` publishes exactly that one spelling; `./tools/fish schema <key>` inspects it and resolves element aliases.

The other spellings are **input-only aliases**: the normalizer accepts them on input but never writes them back, and they are not in the schema. Do not author them. On disk, both `tokenBindings` keys and `overrides[].property` use CSS kebab-case where CSS has a name (`border-radius`, `border-top-left-radius`, `padding-top`, `font-size`, `stroke-width`, `mix-blend-mode`, `visibility`, `scroll-x`, `scroll-y`, `scroll-behavior`), while camelCase aliases are still accepted on input.

A key in `snake_case` is refused by name. A declaration the engine cannot carry is reported as a dropped property; nothing is accepted and then quietly ignored.

### 1. Coordinates & Box Model
- **Local Coordinate Convention**: Top-level artboards sit at canvas `(x, y)`. All children of `frame` and `component` use **local coordinates relative to parent top-left `(0, 0)`**. Moving a parent never alters child coordinates. CSS's `left` / `top` are accepted as input aliases of `x` / `y` and folded onto them when the element is loaded — a saved file never carries them. For `position: "absolute"` children, `inset` / `right` / `bottom` are also resolved against the parent box (setting opposite edges stretches `width` / `height`).
- **Free Placement vs Auto-Layout**: Omitting `display` on a frame/component creates a **free-placement canvas** (NOT CSS block flow): every child needs explicit `x`/`y`, or children overlap at `(0, 0)`. To stack children sequentially or wrap them in a flow, declare `display: "flex"` or `"grid"`.
- **Composed overlap**: A free-placement container whose children are meant to sit on top of each other — a wordmark over a display glyph, a caption over a photograph — declares `overlap: "allowed"` on itself. It silences the text-overlap finding for that container and everything it holds; layout and paint never read it. Omit it everywhere else, so an accidental collision still surfaces.
- **In-Flow Children**: Children inside an auto-layout container (`display: "flex"` or `"grid"`) have their positions computed automatically; `x`/`y` are **ignored** unless the child says `position: "absolute"`. Omit them or write `(0, 0)`. Coordinates left on an in-flow child are the one silent mistake this dialect allows — the flow wins, and `fish check` names it: `x/y (16, 14) are ignored by the auto-layout of "capsule" (flex) — the flow places it at (0, 14.5)`.
- **Absolute Positioning**: `position: "absolute"` takes a child out of auto-layout flow. Uses `x`/`y` (or `left`/`top`/`right`/`bottom`/`inset`) and `width`/`height` (or opposite-edge stretching / `aspect-ratio`).
- **Box Sizing**: Always **border-box** (`box-sizing: content-box` is not supported). Enabled `align: "inside"` strokes (including CSS `border` / `border-*` declarations) are deducted from container content boxes alongside `padding` in flex, grid, and `%`/`calc()` child sizing.
- **Transforms**: write them as CSS — `rotate: "45deg"` (clockwise around the element centre), `scale: "-1 1"` to mirror horizontally / `"1 -1"` vertically, `transform: "rotateX(20deg) translate(8px, -4px)"` for 3D tilt / shear / px-rem visual offsets (`offsetX` / `offsetY`), `skewX` / `skewY` (degrees, ±89) to shear the box about its centre. `perspective` (px, default 800) sets the projection depth. These are baked to bitmap on export. A shear is applied inside the rotation, and a pair whose tangents multiply to 1 (`skewX: 45` beside `skewY: 45`) flattens the box to a line — that pair is refused with a repair rather than stored.
- **Constraints**: For absolute or plain-frame children: `constraints: { horizontal: "left" | "right" | "center" | "stretch" | "scale", vertical: "top" | "bottom" | "center" | "stretch" | "scale" }`.
- **Clipping & Scrolling**: one property, CSS's three values. `overflow: "hidden"` cuts children at the box edge; `"auto"` clips and scrolls whichever axis actually overflows — the direction is MEASURED from the children, never written; `"visible"` is CSS's initial value and is normally omitted, so an `overflow` in the file always means someone decided to clip. To lock one axis (a vertical list that must not be dragged sideways), add the longhand: `overflow: "auto"` beside `overflow-x: "hidden"`. Never write `scroll` — it means "always paint a scrollbar" in CSS, and this engine paints none. The scroll POSITION has no CSS property — a browser keeps it as DOM state — so it is `scroll-x` / `scroll-y` in px. Children inside a scrolling frame can pin via `scroll-behavior: "scroll" | "fixed" | "sticky"` (scroll pinning, NOT CSS smooth-scroll behavior).

### 2. Auto-Layout (Flex & Grid)
Keys are stored flat on the container using CSS names: write `display` plus the flat keys. Only these points differ from standard CSS:
- `display: "flex" | "grid"`; omit it for free canvas placement. Do **not** write `"block"` expecting CSS vertical block flow — `"block"` is free placement (children keep their `x`/`y`) and is **reported** (use `display: "flex", "flex-direction": "column"` to stack children). `display: "none"` hides the element (`visible: false`). A gap, padding or direction beside a free-placed frame is dropped and **reported** (`"padding" needs a layout`) — those keys exist only inside a layout pass.
- `gap`, `row-gap`, `column-gap`, `padding`, `margin` take a number, a tuple, or a CSS shorthand string: `padding` (floored at 0) and `margin` (signed) write back CSS shorthands (physical `*-top/right/bottom/left` and logical `*-inline/block` longhands fold in too; `margin: "0 auto"` centers the flex cross axis via `align-self: "center"`), while a two-value `gap` splits into `row-gap` / `column-gap` (written as `px`). `gap` axes are signed: a negative gap overlaps neighbours (CSS forbids it, this engine does not).
- `align-items` on a grid container is cell alignment; `align-content` is the line axis (defaults to `start` on wrapped flex, not CSS's `stretch`).
- `align-self` overrides the parent's `align-items`. A positive `flex-grow` (or `flex: "auto"` / `"1 1 0"`) sets main-axis `sizing` to `"fill"` (only values `!== 1` are written); `flex: "none"` keeps fixed size, and `flex: "0 0 240px"` sets the flex main axis to `240px` `fixed`.
- `align-items: "baseline"` (and `align-self: "baseline"` on one child) lines the items' first baselines up and grows the line to `max-ascent + max-descent`: a text contributes its first line, a box with no text contributes its bottom edge, and a child that asks for baseline is no longer stretched. It is a row-direction value — on `flex-direction: "column"` it reads as `start` and is reported. Baseline alignment never survives as a CSS property in the export: positions are baked, as for every other alignment.
- `grid-column` / `grid-row` write CSS line ranges (`"2 / span 2"`, `"span 2"`, `"3"`); `grid-area` (`{ column, row, columnSpan, rowSpan }` or 4-part CSS shorthand `"2 / 3 / 4 / 5"`) is accepted as an input alias and serialized back as `grid-column` / `grid-row`.
- `grid-template-columns` / `grid-template-rows` accept a track count, an array of px numbers or `{ fr }`, or a CSS track string including `repeat(N, ...)` and `repeat(auto-fit|auto-fill, minmax(Npx, 1fr))`; explicit tracks write back as a CSS track list.
- Grid also supports `grid-auto-flow: "row" | "column"`, `masonry: true` (column masonry ignoring `rows`/explicit tracks), and `columns-mode: "auto"` with `column-width-min`.
- `flex-start` / `flex-end` are accepted aliases of `start` / `end`.

### 3. Sizing Modes
Explicit sizing is declared via `sizing: { width?, height? }` (or `width` / `height` directly); size bounds are CSS properties on the element (`min-width`, `max-width`, `min-height`, `max-height`), also accepted inside `sizing`:
- Modes: `"fixed"` (pixel), `"fit-content"` (hug content), `"max-content"` (hug without wrap), `"fill"` (expand to parent/track).
- **`%`, CSS Math & `"auto"`**: `width`, `height`, `min-width`, `max-width`, `min-height`, `max-height` accept percentages (`"50%"`), mixed-unit `calc()` / `min()` / `max()` / `clamp()` (`"calc(100% - 32px)"`, `"min(90%, 480px)"`, resolved live against the parent's content box on layout and resize), and `"100%"` (which maps to `"fill"` on an in-flow layout axis, or `"100%"` dynamic `widthExpr`/`heightExpr` in a free/`absolute` parent). `width: "auto"` / `height: "auto"` follows CSS sizing: `"fill"` when placed along a parent-stretched layout axis (for non-text elements), and `"fit-content"` otherwise (unlike Figma's fixed pixel box).
- **Container Defaults**: An auto-layout container (`display: "flex" | "grid"`) with an omitted axis defaults to `"fill"` when placed in-flow along a parent-stretched definite axis (column-flex cross axis, definite row-flex cross axis, or grid cell under `stretch`), and `"fit-content"` elsewhere. Writing an explicit pixel size on a stretched axis pins it to `"fixed"` so parent alignment does not stretch past it.
- **Text Defaults**: A text's height is measured. An omitted `height` is `"fit-content"` — inside an auto-layout parent and on a free canvas alike — so the box is the block the content occupies rather than one line; an authored `height` pins that axis to `"fixed"`, and a pinned box shorter than its block is a text-height finding. Inside an auto-layout parent an omitted `width` is also `"fit-content"` (wrapping to the parent); on a free canvas an omitted width falls back to a character estimate, so give a wrapping run a width. Single-line buttons, chips, and nav items without an explicit width should declare `sizing: { width: "max-content", height: "fit-content" }` (or `white-space: "nowrap"`) to prevent unwanted wrapping.
- **Min/Max Bounds**: top-level `min-width`, `max-width`, `min-height`, `max-height` (or `sizing.minWidth` etc.) clamp both layout-derived axes (`fill` / `fit-content`) and `fixed` / free / `position: "absolute"` elements (CSS order: `max` first, then `min`, so `min` wins on conflict).
- **Frames are not text**: a content-driven size is only computed by an Auto-Layout parent's layout pass. On a `frame` / `component` with no `display: "flex" | "grid"`, `sizing: { width: "fit-content" }` does nothing — the element keeps its authored pixel box, and one authored without `width` / `height` stays `0×0` with a `check` warning. Give the frame explicit pixel sizes, or give it Auto-Layout so the hug has something to compute it.

### What CSS has and this dialect does not
- **Positioning / flow**: `margin: auto` on the flex main axis or a single side (paired cross-axis `margin: "0 auto"` folds to `align-self: "center"`), normal flow, `float`, `position: fixed` / `sticky`, `z-index`.
- **Flex / Grid**: `row-reverse` / `column-reverse` / `wrap-reverse`, `flex-basis`, `flex-shrink`, `flex-flow`, `order`, `grid-template-areas`, `grid-template` / `grid` shorthands, `%` / `auto` / `min-content` / `max-content` grid tracks, `justify-items` / `justify-self`. (`place-items`, `place-content` and a row's baseline alignment are supported.)
- **Units**: viewport units (`vw` / `vh`), `em` (except `line-height` and `letter-spacing`, where `em` and `%` convert to multiplier / `em`), and `%` on spacing/coordinates/font-size. Box sizes (`width`, `height`, `min-*`, `max-*`) and `border-radius` support `px`, `rem`, `%`, and `calc()` / `min()` / `max()` / `clamp()`; `rem` also works on `x`/`y`/`gap`/`padding`/`margin`/`font-size`/`line-height`/`box-shadow`.
- **Paint / background**: `background-size`, `background-position`, `background-repeat`, `mask-image`, `clip-path`, `object-position` (use an image fill's `focalPoint` / `crop`). (`background-image` is supported for CSS gradients and registered `url(<assetId>)`.)
- **Box decoration**: `outline` (use a `strokes` layer). `outline` in this dialect is a text glyph's own geometry, so a CSS ring on a shape is reported and dropped rather than silently ignored.
- **Text / CSS features**: `font` shorthand in stored JSON (Flat DSL expands it before normalization), `text-decoration-line`, `text-decoration-color`, `word-spacing`, `text-indent`, `word-break`, `oblique` (folded to `italic` in Flat DSL / HTML import), pseudo-elements, media queries, `scroll-snap` (use `scroll-behavior: "fixed" | "sticky"` on children of an overflowing container instead of CSS `position: fixed / sticky`).

### What this dialect has and CSS does not
`component` / `variant` / `instance` with restricted `overrides`, `cornerSmoothing` (squircle), text on a path, `ellipse` arcs (`sweep` / `startAngle` / `innerRadius` / `gap`), `polygon` / `star` primitives, `masonry` grid, `angular-gradient` / `diamond-gradient`, liquid glass, procedurally generated edge breaks (`tear`: torn, scallop, zigzag), paint-only visual offsets/scales (`offsetX` / `offsetY` / `scaleX` / `scaleY`), slide transitions, multi-page documents, sibling masking, per-element `mix-blend-mode` + per-layer `blendMode` + `opacity`, a scroll position (`scroll-x` / `scroll-y`, which CSS keeps as DOM state rather than as a property).

### Silent traps
A CSS spelling can be accepted, ignored, or stored differently:
- **Text ink is `fills` (or flat `color` for a single solid).** `style.color` is not a stored field; flat `color` folds into `fills[0]` on load, and a plain single solid paint writes back as `color: "#..."`.
- **`opacity` is 0..1.** CSS percentages like `"50%"` are converted to `0.5` on load; unitless numbers `> 1` clamp to `1`.
- **A lone `border-style` or `border-*-width` draws a 1px border**, not CSS's `medium` (3px): the dialect's default for a stroke with no width is `1`, the same value `border: "#FF0000"` already gives. Write `border-width` when the weight matters.
- **A lone `text-overflow` is dropped and reported**: with no `maxLines` there is no line count to clamp, so there is nothing to ellipsize. `line-clamp` / `maxLines` must be written beside it.
- **`text-decoration` carries no colour.** `"underline #f00"` keeps the underline and drops the colour.
- **`background: "url(<assetId>)"` resolves to `{ type: "image", assetId, fit: "cover" }`** (also accepted via `background-image`). External URLs or local file paths (`url(https://...)`, `url(./hero.png)`) are rejected with a repair telling you to register them in `doc.assets[]` first via `fish assets import/search` (inside `insert-html`, `<img data-fish-asset-id="...">` also compiles to an image fill).
- **`fills`, `strokes` and `effects` are bottom-first; CSS strings (`background`, `boxShadow`, `textShadow`) are top-first.** `fills[0]` / `strokes[0]` / `effects[0]` paint underneath and the last entry is front-most, so hand-authored arrays written in CSS order are upside down. CSS strings (`background`, `boxShadow`, `textShadow`) use CSS order (first listed on top) and are reversed on load — which is why writing the arrays by hand is the trap, not the strings.
- **`scale` is a mirror, not a size.** `"-1 1"` / `"1 -1"` flip an axis; any magnitude other than `1` is refused and reported, because a bigger box is `width` / `height`, not a transform.
- **`line-height` numbers are unitless multipliers, not px.** `lineHeight: 1.4` means `1.4 * fontSize`. A bare number `27` on a 23px font resolves to `23 * 27 = 621px` and fails height check; a hug-height text hides that overflow, so `check` reports any bare number above `4` by name. Write `"27px"` for absolute pixels.
- **`path` commands (`d`) are stored as written.** `width` / `height` are its box, not a scale, so a `d` authored for 24×24 inside a 48px box draws in the top-left quarter. Write `viewBox: "0 0 24 24"` and normalize bakes the scale into `d` once — the key itself is not stored, so `d` is still the raw geometry afterwards. Without it, author `d` in the target size (or generate via `./tools/fish assets icon <file.svg> --size N` / `--source lucide --size N`). Scaling a 24×24 outline icon down to `12`–`16px` keeps visual Lucide proportion only when `strokes[].width` scales proportionally (`strokeWidth * (size / 24)`), because `viewBox` baking scales geometry without mutating strokes. Resizing the LAYER — a canvas drag, the Scale tool, or `apply` patching `width`/`height` — bakes the factor into `d` as well, so patch a path's box instead of hand-transforming its commands. A `d` that covers under a third of its box is reported as an `info`, because an outline left behind by a box edit is otherwise invisible.
- **Use `d` for simple paths/icons and `network` for branching graphs or multi-region fills.** A `path` element may supply `network: { vertices, segments, regions? }` instead of `d` (when both are given, `network` wins and `d` is dropped; `viewBox` bakes into `network` just like `d`). `vertices[]` hold local `{ x, y, mirror?: "none"|"angle"|"all", cornerRadius?, strokeCap?: "butt"|"round"|"square"|"arrow-lines"|"arrow-triangle", strokeJoin?: "miter"|"round"|"bevel" }`; `segments[]` hold `{ start, end, tangentStart?, tangentEnd? }` with tangents as relative offsets from the endpoint; `regions[]` (optional; omit for open/stroke-only graphs) hold `{ windingRule?: "nonzero"|"evenodd", loops: number[][], fills? }` where each loop is an ordered closed cycle of `segments` indices:
  ```jsonc
  {
    "type": "path", "width": 100, "height": 100,
    "network": {
      "vertices": [{ "x": 0, "y": 50 }, { "x": 100, "y": 50 }, { "x": 50, "y": 0 }, { "x": 50, "y": 100 }],
      "segments": [{ "start": 0, "end": 1 }, { "start": 2, "end": 3 }, { "start": 0, "end": 2 }, { "start": 2, "end": 1 }, { "start": 1, "end": 3 }, { "start": 3, "end": 0 }],
      "regions": [{ "loops": [[2, 3, 0]], "fills": [{ "type": "solid", "color": "#E8A33D" }] }]
    }
  }
  ```
- **A top-level frame's name is editor chrome, not artwork.** The canvas paints it above the frame while you edit; no export and no `?view=canvas` render carries it. Wrapping a design in an extra artboard frame to hide the name changes nothing — and the name is still editable in the Layers panel.

## Layout Guides

Editor-only rulers drawn over `frame` and `component` nodes (`layoutGuides`; layout ignores them, never exported/shown in `?view=canvas`, snaps drags/draws inside that frame only). `componentSet` and `instance` reject guides (reported, not dropped quietly).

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
| `count` | columns, rows | Number of bands (required). Grid derives count from box. |
| `align` | columns, rows | `start` \| `center` \| `end` \| `stretch` (default `stretch`). |
| `width` / `height` | columns / rows | Band size; required unless `align: "stretch"`. |
| `size` | grid | Cell size (required). |
| `gutter` | columns, rows | Gap between bands (default `0`; ignored by `grid`). |
| `margin` | columns, rows | Axis inset: both ends for `stretch`, starting edge only (`left`/`top`) for `start`/`center`/`end` (default `0`; ignored by `grid`). |
| `color` | all | `#RRGGBB` / `#RRGGBBAA` (default `#FF00001A`). |
| `visible` | all | `false` hides guide (default drawn). |

Saved `layoutGuide` styles (`doc.styles[]`, `guides: LayoutGuide[]`) copy by value when applied.

## Paints, Strokes & Fills

- **Fill Stack**: `fills: [...]`. Stored **BOTTOM-FIRST** (`fills[0]` paints underneath, last paints on top). An explicit `fills: []` means transparent/no fill. On disk, non-text fills stay canonical `fills[]` (`background` is an authoring input shorthand); on `text`, a plain single solid fill (normal blend mode, no `tokenId`, full opacity, `visible !== false`) compacts on disk as `color: "#..."`. Text ink is its `fills` stack (default black if omitted); flat `color` folds into `fills[0]`.
- **Image Fills**: An image is a **fill layer**, not an element type. Register in `doc.assets[]` and apply to any shape:
  ```json
  { "type": "image", "assetId": "asset_1", "fit": "cover", "focalPoint": { "x": 0.5, "y": 0.5 } }
  ```
  `fit` options: `"cover"` (default), `"contain"`, `"fill"`, `"crop"`.
  `crop: { x, y, scale, rotation? }` is authoritative framing for **`fit: "crop"` only** — any other `fit` ignores it without a repair. It is **not** a focal point (that is `focalPoint`, clamped to 0..1):
  - `x` / `y`: where the bitmap's **top-left** lands, in fractions of the box's own width / height. Signed, and normally negative — a centred `cover` framing already has part of the bitmap outside the box.
  - `scale`: a multiple of the scale at which the bitmap just covers the box, so `1` is "exactly covers" and `2` is twice that. It is not an absolute zoom.
  - `rotation`: degrees clockwise about the bitmap's own centre.
  To place it like CSS `object-position: fx fy` at cover scale, solve it rather than guess: with `nat` the asset's `width` / `height` and `base = max(boxW/natW, boxH/natH)`, then `scale: 1`, `x: (boxW − natW·base)·fx / boxW`, `y: (boxH − natH·base)·fy / boxH`. `crop` needs `assets[].width` / `height`: with no natural size nothing can be solved and the paint falls back to `cover`.
  **`focalPoint` is three positions, not a continuum**: each axis resolves to start / middle / end at the 0.34 and 0.66 cutoffs, so `0.5`, `0.4` and `0.34` are all dead centre, and `0.3` is the first value that moves the framing towards the start. Aim coarser than a third of the overflow with it; for anything finer (a face off-centre in an extreme crop) use `fit: "crop"` with the `x` / `y` solved above.
- **Gradients**:
  - `linear-gradient`: `angle` (degrees, 90 = left-to-right), `stops: [{ color, offset: 0..1 }]`, or `{ from, to, fromOffset, toOffset }`.
  - `radial-gradient` / `diamond-gradient`: `center: { x, y }` as fractions of the box, `radius` or `rx`/`ry`, `angle` (clockwise rotation), `stops`. `radius` is **not px**: it is a fraction of the box in object-bounding-box units, so `0.5` reaches the nearer edges and `0.71` the corners (`rx`/`ry` are half-axes as fractions of width / height). CSS strings `radial-gradient(circle closest-side at 50% 50%, …)` and `radial-gradient(circle 120px at 50% 50%, …)` resolve their size against the element's own box, so `circle` stays circular on a wide or tall box. Everything past the radius keeps the last stop's colour, so a falloff that should end invisibly needs its last stop at `offset: 1` with a transparent colour — two stops sharing an offset is a hard band, not a glow.
  - `angular-gradient` (also accepts CSS `conic-gradient()`): `center: { x, y }`, `angle` (sweep start clockwise from top centre), `stops`.
  - A `stops` array is the whole ramp: `from` / `to` / `fromOffset` / `toOffset` are the two-stop shorthand and are not combined with it.
  - **A stop is `{ color, offset }`, and a colour has to parse.** A `[color, offset]` pair is not a second spelling: it is refused with a repair naming the stop, not read as white. The same gate covers `fills[].color` / `strokes[].color`: hex, a colour function, a named colour, `$token` and `var()` pass; anything else (`"#FFF → #000"`) is dropped with the path, because SVG paints an unparseable value **black** and reports nothing.
- **Pattern Fills**: a procedurally drawn tiling. No bitmap, no asset, and every motif has a closed-form CSS expression:
  ```json
  { "type": "pattern", "motif": "dots", "tile": { "width": 16, "height": 16 }, "weight": 6, "foreground": "#0F172A" }
  ```
  - `motif`: `"dots"` | `"grid"` | `"diagonal-stripes"` | `"crosshatch"` | `"checker"`. Anything else falls back to `dots` with a repair.
  - `tile`: one cell in px. `scale` multiplies it; `spacing: { x, y }` adds the gap around it. For the two stripe motifs, `tile.width * scale + spacing.x` is the stripe period measured across the stripes, and `angle` (default 45) turns them.
  - `weight`: the line width for `grid` / stripes / `crosshatch`, the dot diameter for `dots`. Clamped into the cell, so both renderers clip identically.
  - `alignment: "start" | "center" | "end"` places the tile grid on the box.
  - `foreground` is the motif; `background` fills the gaps, and omitting it means transparent.
  - `tileType: "rectangular" | "horizontal-hexagonal" | "vertical-hexagonal"` (default rectangular). The hexagonal pair repeats a doubled tile whose second copy is shifted half a cell — rows stagger for `horizontal-hexagonal`, columns for `vertical-hexagonal`. Only `dots` / `grid` / `checker` stagger; the stripe motifs have no tile to offset.
  - A `stroke` layer's `paint` may be a pattern too (`paint: { "type": "pattern", … }`), so an outline can carry the same tiling as a fill.
- **Shader Fills**: procedural WebGL2 fragment shader paint in `fills[]` (or `strokes[].paint`):
  ```json
  { "type": "shader", "shader": "fish:mesh-gradient", "params": { "colorA": "#0F172A", "colorB": "#6366F1", "warp": 0.45 }, "seed": 7, "time": 0, "speed": 0 }
  ```
  - Built-in shader IDs (`fish:*`, read-only): `fish:mesh-gradient`, `fish:grain`, `fish:warp`, `fish:dither`, `fish:halftone`, `fish:liquid-metal`.
  - Custom shaders live in root `doc.shaders[]` and are authored/updated in `edit_canvas` via `@ops [{ "op": "upsert-shader", "id": "custom-sunlight", "name": "Sunlight", "source": "vec4 shade(vec2 uv) { ... }", "inputs": [...] }];` (custom `id` must not start with `fish:`).
  - `source` is a GLSL ES 3.00 fragment body defining `vec4 shade(vec2 uv)` (≤ 16 KB, y-down UV `0..1`, built-in uniforms `u_resolution`, `u_time`, `u_seed`, helpers `fish_hash`, `fish_hash2`, `fish_noise`, `fish_fbm`, `fish_voronoi`, `fish_oklab_mix`).
  - `inputs[]` entries declare typed parameters (`number`, `color`, `point`, `choice`) mapped to `u_<name>` uniforms (`float`, `vec4`, `vec2`, `int`).
  - `time` (default `0`) sets the static frame; `speed` (`0..10`, default `0`) animates continuously when preview/presentation playback is active (`prefers-reduced-motion` pauses motion automatically). PNG and SVG exports bake the shader at `time`.
- **Strokes**: `strokes: [{ color, width, style: "solid" | "dashed" | "dotted", align: "inside" | "center" | "outside", side: "all" | "top" | "right" | "bottom" | "left" | "custom", dashArray: [dash, gap] }]` — a stack, bottom layer first. Always the plural, so one stroke is a one-entry stack. Per-side CSS declarations (`border-top`, `border-bottom-color`, `border-left-style`, `border-top-width`, etc.) split into multiple `strokes[]` rows whenever active sides differ in color or style (same color+style sides merge into one `sides` / `side: "custom"` row). An element-level `border` / `border-*` is CSS's border (authoring input shorthand; disk writes canonical `strokes[]`) and is drawn **inside** the box (and deducted from auto-layout/child content boxes); a `strokes[]` row that says nothing about `align` keeps `center`, which is Figma's default rather than CSS's. `"dotted"` keeps `style: "dotted"` and renders round SVG dots (`0 2w` with round linecap) unless overridden by an explicit `dashArray`; an explicit `cap: "butt"` cannot paint a zero-length dash at all, so dotted falls back to `w w` square dots under it.
- **Corner Smoothing**: `border-radius` — `12` / `"12px"`, `"50%"` (true pill/ellipse corners relative to box dimensions), elliptical `"rx / ry"` (`"10px / 20px"`, `"50% / 25%"`), or CSS shorthands `"8px 8px 0 0"` (top-left, top-right, bottom-right, bottom-left — CSS's order); written as CSS strings while numbers and 4-tuples read back the same. Note: `50%` on a non-square `rect` produces elliptical radii (`w/2` by `h/2`), NOT a uniform clamped circular `min(w,h)/2` radius (use `9999px` for a stadium pill). The CSS corner longhands (`border-top-left-radius` and the other three, camel or kebab) are read too, and override the one corner of the shorthand they name; a corner nothing names is `0`. `cornerSmoothing: 0..1` is the squircle (iOS preset is `0.6`, disabled on elliptical radii).
- **Arcs**: `ellipse` supports `sweep` (0..360), `startAngle` (0 = top / 12 o'clock, increases clockwise; negatives wrap modulo 360), `innerRadius` (0..0.99 for donuts), `gap` (angular seam).

## Effects, Filters & Blending

- **Effects**: `effects: [{ type: "drop-shadow" | "inner-shadow" | "layer-blur" | "backdrop-blur" | "liquid-glass" | "tear", color, offset: { x, y }, blur, spread?, blendMode?, enabled? }]`. Stored **BOTTOM-FIRST** (`effects[0]` sits underneath and the last entry is front-most; CSS `boxShadow` / `textShadow` declaration strings are top-first and reversed on load, and the Inspector lists rows top-first to match visual order). `background`, `border`, and `box-shadow` are authoring input shorthands; disk writes canonical `fills[]`, `strokes[]`, and `effects[]` (text elements still compact solid fill as `color`).
  - `blur` is a radius in px (double Gaussian sigma). A `drop-shadow` on a `text` element paints through the glyphs (CSS `text-shadow`), so it is the ONLY shadow a text has. CSS `textShadow` declaration strings are accepted as input and folded into `effects[]`. `layer-blur` / `backdrop-blur` take `blur` (never `radius`), and unknown keys in an effect entry are rejected with a repair.
  - **`tear`**: geometric edge/hole silhouette clip (photos, fills, text, or frames; exports as a plain path):
    `{ type: "tear", form?: "edge" | "hole" | "scrap", profile?: "torn" | "scallop" | "zigzag", side?: "top" | "right" | "bottom" | "left", at?: 0..1 | [0..1, 0..1], scale?: 150, roughness?: 0.6, fiber?: 0, seed?: 1, inset?: N | [top, right, bottom, left] }`.
    - `form`: `"edge"` (default, replaces `side`), `"hole"` (closed loop cutout showing layers behind), or `"scrap"` (keeps only inside loop). Only these three spellings are read; an unknown `form` falls back to `"edge"`.
    - `side`: required when `form: "edge"` (unknown `side` drops the effect); ignored but preserved on loops.
    - `at`: break fraction along axis (`1` = named edge, `0` = far edge, pulled inward so clip stays inside box); `[start, end]` tilts linearly along that side.
    - `scale`: coarsest wavelength/pitch in px (`16–900`, default `150`; `0` = straight cut with no noise/plies).
    - `roughness` (`0–1`, default `0.6`) and `fiber` (`0–1`, default `0`): apply to `"torn"` only (stepped paper plies > 0).
    - `seed` (default `1`): deterministic (`torn` only; share seed across split sheets).
    - `inset` (`0..100` percentage, scalar or `[top, right, bottom, left]`): loop margin from each edge on `"hole"`/`"scrap"` (`0` cuts the whole box, `100` leaves no loop); default derives from tear reach so the loop stays inside the box. Multiple edge tears and holes compose cleanly.
  - **`liquid-glass`**: Apple/Figma-style realistic glass material with edge refraction and rim lighting:
    `{ type: "liquid-glass", frost?: 0, refraction?: 80, depth?: 10, dispersion?: 50, lightAngle?: -45, lightIntensity?: 95, splay?: 20 }`.
    - `frost`: blur radius in px (0–100, default 0).
    - `refraction`: edge distortion percentage (0–100, default 80).
    - `depth`: curved edge inward reach in px (1–100, default 10, capped at 50% short side).
    - `dispersion`: chromatic aberration split (0–100, default 50).
    - `lightAngle`: light incidence angle in degrees (-180–180, default -45°, 0 = top).
    - `lightIntensity`: rim highlight brightness (0–100, default 95).
    - `splay`: spread of rim light across the surface (0–100, default 20).
    All fields are optional and default to Apple iOS material calibration.
- **Color filter**: image fill `fills[].adjust` (`image layer only`) — this is the only surface the inspector offers, so an image's look goes on its fill layer. Element-level `adjust` is import-only (CSS `filter`), renders, and cannot be edited in the app.
  Two families of neutral, and **nothing here is a percentage**. A *multiplier* leaves the pixel alone at `1` and doubles the effect at `2`; an *offset* leaves it alone at `0` and is fully applied at `1`.
  - `exposure`, `temperature`, `tint`, `highlights`, `shadows`, `hueRotate`, `invert`, `grayscale` — offset, `0` is neutral.
  - `brightness`, `contrast`, `saturation` — multiplier, `1` is neutral.

  | axis | neutral | range | what it does |
  |---|---|---|---|
  | `exposure` | 0 | -5..5, clamped | stops: `2^v` multiplies every channel |
  | `brightness` | 1 | 0 and up, slider to 2 | CSS `brightness()`; folds with `exposure` into one gain |
  | `contrast` | 1 | 0 and up, slider to 2 | distance from mid-grey: `2` doubles it, `0` is flat grey |
  | `saturation` | 1 | 0 and up, slider to 2 | distance from the pixel's own luminance; `0` is grey |
  | `temperature` | 0 | -1..1 | cool → warm, ±30% per channel |
  | `tint` | 0 | -1..1 | magenta → green |
  | `highlights` | 0 | -1..1 | bends the top of the tone curve; both ends stay pinned |
  | `shadows` | 0 | -1..1 | bends the bottom of the tone curve |
  | `hueRotate` | 0 | degrees, read mod 360 | clockwise; `360` is `0` |
  | `invert` | 0 | 0..1 | `1` fully inverted |
  | `grayscale` | 0 | 0..1 | `1` fully grey; multiplies into `saturation` |

  Two different things happen to a value that is too big, and both are reported. Past an axis's **own** bound it is clamped, and a repair names it: `temperature: 6` is stored as `1`, because `1` is already as warm as the axis goes. Past the **slider's** track it is kept and renders, and `check` warns that the panel cannot reach it again: at `contrast: 6` everything above 0.58 clips to white and everything below 0.42 to black, which is a two-colour picture rather than a punchier one. For a stronger look, raise `saturation` and `contrast` together inside `0..2`, or spend `exposure`.
- **Masking**: `isMask: true` on an element masks subsequent siblings in the container. `mask-mode: "alpha" | "luminance"`. `mask-invert: true` reads the luminance as its negative, so dark pixels reveal and bright ones hide — `luminance` mode only; it is ignored in `alpha` mode.
- **Lock**: `locked: true` prevents canvas selection; pointer events pass through.
- **Blend mode**: `normal` (default), `darken`, `multiply`, `color-burn`, `lighten`, `screen`, `plus-lighter`, `color-dodge`, `overlay`, `soft-light`, `hard-light`, `difference`, `exclusion`, `hue`, `saturation`, `color`, `luminosity`. Accepted per element (`mix-blend-mode`) or per paint layer.

## Typography, Spans & Text-on-Path

- **Text Style**: write standard CSS text properties at the element level — `font-family`, `font-size`, `font-weight`, `font-style`, `line-height`, `letter-spacing`, `font-variant-numeric`, `text-align`, `vertical-align`, `text-transform`, `text-decoration`, `line-clamp`, `text-overflow`, `text-shadow`. `white-space: "nowrap"` is a width statement: it measures the text as `max-content`, and an authored `width` still wins. A `text-shadow` STRING is an input alias: normalize converts it into `drop-shadow` entries in `effects[]` and drops the string, so the shadow can then be edited like any other.
- **A box taller than its line is TOP-aligned.** `vertical-align` is the only key that moves a line block inside its own box (`top` default, `middle`, `bottom`), and it places the block, not the glyphs: a generous box on a hug-height label costs nothing, while the same slack on a badge, a glyph in a circle or a seal's numeral falls entirely below the text and reads as "sitting high". State the claim — `vertical-align: "middle"` — when the slack was meant to be split; `--audit` grades the result only when the file claimed it. Getting the optical centre exactly right can still want a pixel or two of nudge, because a line box carries descender space the glyphs do not fill: author, render, and move the box rather than the text.
- **Vertical text**: `writing-mode: "vertical-rl" | "vertical-lr"` (or `sideways-rl` / `sideways-lr`) on a text element is folded onto `rotation: 90` with the box's axes swapped about its centre — a `12 × 240` column becomes a `240 × 12` line in the same place, so the HTML importer and a hand-written document produce the same editable element. Upright vertical type (`text-orientation: "upright"`, or CJK under the default `mixed`) is reported, not turned; on a non-text element `writing-mode` is reported and dropped.
- **Fonts travel only if you make them**: the canvas resolves `fontFamily` from the machine it runs on, so store the family you mean — the editor writes the bare name (`"Inter"`) and defaults to `"system-ui"` — and declare fonts with `src` in document-level `fonts[]` for SVG export. A stack carrying its own generic (`"Inter, sans-serif"`) is still honoured, and reads to `fish check` as "the substitution is intentional"; a bare family is a claim the file cannot keep on another machine. See §Fonts.
- **Text colour is `fills` (compacted to flat `color` for a plain single solid); `style.color` is not stored.** A **text style declares type, and only type**: `doc.styles[]` with `styleType: "text"` may carry `fontFamily`, `fontSize`, `fontWeight`, `fontStyle`, `lineHeight`, `letterSpacing`, `textDecoration`, `textTransform` and `tokenBindings` — nothing else. `color` (ink is the layer's fills), `align` / `verticalAlign` (they place the box), `fontVariantNumeric`, `maxLines` / `textOverflow` are the layer's; normalize drops an authored one from a style and reports it. The style editor and the layer inspector read the same list, so a parameter is never editable in two places. See §Silent traps.
- **Spans**: `spans: [{ text: "...", style: { color?: "#RRGGBB", fontFamily?, fontSize?, fontWeight?, fontStyle?, letterSpacing?, textDecoration? } }]`. `style` is an object, not a CSS declaration string; colour belongs inside it (`style.color`), and a run colour is literal — never put `tokenId` on a span. Writing `$token` or `var(--name)` inside `spans[].style` (`color`, `fontSize`, `letterSpacing`) materialises the token's value in the element's active modes at load/op time; for persistent colour token tracking, put `tokenId` on the text element's `fills[]`. **A run outranks the paragraph**, so a text wearing `textStyleId` must not spell its type out again in `spans`: a run that covers the whole content and carries a property the style owns pins that property, and editing the style will not move it. `fish check` warns on exactly that; write the type on the style (or on the element, unbound) and reserve `spans` for a range that genuinely differs.
- **Text on Path**: `onPath: { pathId: "shape_id", startOffset: 0..100, side: "out" | "in" }`.

## Components & Instances

- **When to use**: if the same structure appears more than once (button, card, nav item, list row, badge), make it a master and place instances. Duplicating the frame is a copy, not a system: a later change costs N edits instead of one.
- **Flat DSL**: `@add-page "Components";` creates and scopes the master page; `@component #btn;` promotes a frame to a master; `@instance #btn_save of #btn in #bar { override "label" content: "Save"; }` places an instance with sparse overrides; `@variant` / `@add-variant` build variant sets; `@reset #inst;` and `@detach #inst;` clear overrides or expand an instance.
- **Masters**: Defined as `type: "component"` (or grouped inside `componentSet` with `variantProperties`).
- **Where a master lives**: a master is a canvas element and paints where it sits, so put every master on one dedicated page (`Components`, last) and exclude that page from visual grading with `check --skip-page` (instances resolve across pages; the page a master sits on is a placement choice, not a scope). Create and enter that page in one step with `@add-page "Components";` — following blocks are scoped to it while the active viewport page stays where it was — then define masters there and `@page` back to the screen page for instances.
- **Instances**: `type: "instance"`, referencing master via `componentId`. Overrides apply sparsely to master nodes.
- **Instance Element vs. Overrides**: An instance is a first-class canvas element in its own right. Transforms (`rotate`, `scale`, `transform`), placement (`x`, `y`, `position`), opacity, and instance-level styling (`fills`, `strokes`, `border-radius`, `overflow`, `instanceScale`) belong directly on the instance element itself (e.g. `{ type: "instance", componentId: "icon-arrow", rotate: "90deg" }`). By contrast, `overrides[]` targets specific child layers inside the master component.
- **Instance Box**: An instance carries its own `width` / `height`. An OMITTED axis is copied from the master at load; an explicit `0` stays `0` and paints no background, stroke or padding (only its children show). Use `sizeOverride: true` when the instance must keep a box that differs from the master.
- **Hugging & Stretchable Masters**: If the master's axis is `fit-content` / `max-content`, the instance re-derives that axis from content and IGNORES its stored number. Pin a different instance size with `sizeOverride: true` (or declare that axis's `sizing` on the instance). When an instance must stretch horizontally or vertically inside an Auto-Layout parent (`sizing: { width: "fill" }` or `align-items: "stretch"`) and its children (like a progress bar fill or fluid card header) must stretch with it, give the **master itself** `display: "flex"` with child `sizing: { width: "fill" }`; a free-placed master (no `display`) scales only its outer box while leaving fixed-pixel children behind. This is how one master serves Standard / Tall / Responsive instances without a second master.
- **Overrides are sparse**: override only what differs inside the master (text, image, fill); leave everything else inherited. Child geometry inside the master (coordinates, rotation) is locked to preserve component integrity. A reset (`reset-instance`) is cheaper than maintaining a near-copy.
- **Allowed Overrides**: `overrides[].property` is restricted to: `content`, `style`, `spans`, `fills`, `strokes`, `effects`, `adjust`, `border-radius`, `cornerSmoothing`, `mix-blend-mode`, `interactions`, `visibility`, `opacity`, `fillEnabled`, `assetId`, `locked`, `overflow`, `componentId`, `fillStyleId`, `strokeStyleId`, `textStyleId`, `effectStyleId`, `tokenBindings`, `themeMode`, `numberMode`, `scroll-x`, `scroll-y`, `scroll-behavior` (camelCase aliases accepted on input).
- **Swappable Icon Slots**: `icon` is not an overridable property on a resolved path. To swap icons per instance, make each icon a small master component (e.g. `#ic_sun component ...`), place an `@instance` of it inside the parent master, and override `componentId` on that slot.
- Presence dictates inheritance: an absent property inherits master changes; an explicitly defined property (e.g. `fills: []`) overrides. The box follows the same rule at load — an omitted axis is copied from the master, an explicit `0` is kept.
- **Capability boundaries** — three, and each one answers "no" rather than doing something approximate:
  - **A master must live in the same document.** `componentId` has to name a `type: "component"` node (a `componentSet` member counts). A dangling id, or one pointing at a `frame`, paints a dashed empty box; `fish check` reports it. There is no cross-file reference, because the file has to stand alone.
  - **An instance has no children.** Its subtree exists only as a RESOLUTION of the master, so "add a layer inside the instance" is not a thing you can write — the write belongs on the master, or the instance has to be detached first. What you can write is an override on a master node, and nesting is addressed with a `/` path (`slot/dot` = the `dot` inside the `slot` instance). Resolution is recursive; a chain of distinct masters deeper than 32 crossings stops expanding and paints the instance's own box.
  - **An override names a master NODE, and survives a swap by LAYER NAME.** `overrides[].targetId` is the node id inside the current master. Switching `componentId` re-points the override onto the new master's layer with the same `name` (same occurrence, if two share one), and keeps it only when both masters started from the same value for that property — a change made against a different base is dropped, not applied.

## Fonts, Assets, Links & Slides

- **Fonts**: `fonts: [{ family, src?, weight?, style? }]`. Both the interactive canvas (via `@font-face` injection) and `exportCanvasSvg` load entries carrying a `src`; relative `src` paths resolve relative to the document's directory (though only `data:` URIs travel inside standalone `.fish.html` files, and `fish check` validates that `src` is decodable or exists on disk). `fish check` reports any font family not declared in `fonts[]`; adding `, sans-serif` tells it substitution is intentional. **A system face is declared the same way** — `"PingFang SC, sans-serif"`, `"SF Pro Display, sans-serif"`, `"Microsoft YaHei, sans-serif"`. There is no `local` / `system` flag: naming the generic fallback IS the statement "this family comes from the machine, and this is what to use when it is absent", which is also what silences `--strict-assets`. Embed a `src` only when the exact face must travel.
- **Assets**: `assets: [{ id, name, uri, width?, height?, credit? }]`. Bitmap fills point to asset IDs. Sourcing photos and icons, link-vs-embed, licences and the 4K image ceiling are in `assets.md`. In authoring JSON, an asset may declare `file: "./assets/x.avif"` (`file:` resolves relative to the directory containing the JSON file); `./tools/fish compose` resolves and inlines it into `uri` automatically so re-composing never drops assets. `trim: true` beside it crops the transparent margin by alpha bounding box and rewrites `width` / `height` to the cropped size, so the JSON alone reproduces `fish assets import --trim` — `trim` reaches `assets[]` entries only, not an inline image fill's `src` / `file`. Both `file` and `trim` are authoring input: `compose` consumes them and writes neither to disk. **An `assetId` must name an entry in `assets[]`**: an id nothing declares is a `check` ERROR (not a `--strict-assets` warning) because the layer has no bitmap and paints nothing, while every other reader agrees the document is fine.
- **Interactions**: `interactions: [{ trigger?, action, ... }]` (matching rows scan top-to-bottom per trigger; `navigate`, `url`, `back`, `open-overlay`, `swap-overlay`, and `close-overlay` are terminal actions).
  - **Triggers**: `click` (default), `drag`, `hover` (leaving bounds closes a hover-opened overlay), `press` (release closes a press-opened overlay), `delay` (`delayMs`, default `1000`, `0..60000`), `mouse-enter`, `mouse-leave`, `mouse-down`, `mouse-up`.
  - **Actions**: `navigate` (`{ frame, transition?, durationMs?, easing?, direction? }`), `open-overlay` (`{ frame, overlay?: { position?, x?, y?, width?, height?, backdrop?, closeOn? }, transition?, ... }`, with `position` in `"center"`, `"top-left"`, `"top-center"`, `"top-right"`, `"bottom-left"`, `"bottom-center"`, `"bottom-right"`, `"left"`, `"right"`, or `"custom"` using host-relative `(x, y)` and optional `(width, height)`), `swap-overlay` (replaces active top overlay in place), `close-overlay`, `back`, `scroll-to` (`{ target, offset?: { x?, y? } }`), `change-to` (`{ variant: { Prop: "Val" }, target?, transition?, durationMs?, easing? }`; `hover`/`press` revert automatically), and `url` (`{ url }`; unconditional `click` → `url` also works in `?view=canvas` and exports as SVG `<a>`).
  - **Hover & pressed states**: elements accept sparse visual overrides in `hover` and `pressed` (`fills`, `fillEnabled`, `strokes`, `effects`, `opacity`, `mix-blend-mode`, `border-radius`, `rotate`, transforms including `offsetX`/`offsetY`/`scaleX`/`scaleY`, shape geometry `sweep`/`startAngle`/`innerRadius`/`gap`/`sides`/`points`, `color`, `style`, `textStyleId`), optional `stateTransition: { durationMs?, easing? }` (defaults to `150ms` `ease-out`; `0` for instant), and `followParentState: true` so nested text/icons transition with their parent.
- **Presentations**: Slides are top-level frames, components, component sets, `html` embeds and component instances in reading order; hidden, zero-area, or overlay-only frames (targeted solely by `open-overlay` / `swap-overlay` and not `startFrameId` or `navigate`) are skipped from the linear deck, and each slide paints only its own root. A page's `startFrameId` sets which slide opens first. Any top-level playable frame can also be opened as an overlay via `open-overlay` / `swap-overlay`. A slide's transition describes leaving it into the next slide (Figma Slides parity): `slide: { transition: "none" | "dissolve" | "push" | "slide" | "morph", durationMs: 600, easing: "ease-in-out", direction: "right", skip: false }`. `slide` is read on those five types only; on any other element it is dropped with a repair. `skip: true` keeps the slide out of the linear deck — paging steps over it, while a `navigate` interaction that names the frame still opens it. `morph` matches layers by name between this slide and the next.

## Inspection & Verification APIs

**Headless URL protocol** (used by `chrome --headless --dump-dom "file://...?report=1"`):
- `?view=canvas`: viewport-uncull artboard render (`&page=<id>` targets a page).
- `?report=1&page=<id>&element=<id>&scale=N`: emits `<script id="fish-report">` JSON with `repairs`, `validate`, `layout` (ignored auto-layout coords), and cropped `element` bounds.

**Runtime bridge (`window.__fish`)** when open in a browser:

| Member | Type / Signature | Description |
| :-- | :-- | :-- |
| `id` | `string` | Current document ID. |
| `options` | `object` | Workbench viewer options. |
| `doc` | `DesignDocument` | Live design document state. |
| `normalize(candidate)` | `(doc) => { document, repairs }` | Normalizes candidate JSON and returns repairs. |
| `validate()` | `() => [{ level, message, elementId }]` | Semantic validation diagnostics. |
| `check(options?)` | `(opts) => CheckReport \| Promise<CheckReport>` | Returns `{ ok, counts, lossyRepairs, findings, repairs, failReason, geometry?, ink? }` (`source`: `normalize`/`validate`/`geometry`/`ink`). `{ doc }` checks authored JSON; `{ ink: true }` runs DOM text-ink audit on open page (returns Promise; cannot combine with `{ doc }`). |
| `measure(id)` | `(id) => Box \| null` | Canvas coordinates & bounds of element. |
| `measureAll()` | `() => Box[]` | Bounds for all elements. |
| `layoutDebug()` | `() => [{ id, box, childrenBox, delta, overflow }]` | Computes layout container deltas and overflow. |
| `exportCanvasPng(options?)` | `(opts) => Promise<string>` | Exports artboard/selection to PNG data URL. |
| `exportCanvasSvg(options?)` | `(opts) => Promise<string>` | Exports artboard/selection to SVG markup. |

## HTML Authoring Subset (`insert-html`)

Authors and agents can emit a strict, lossless HTML/CSS subset via the `insert-html` op (`{ op: "insert-html", html, parentId?, index? }`):

- **Containers** (`div`, `section`, `header`, `footer`, `nav`, `main`, `aside`, `article`, `button`, `form`, `ul`, `ol`, `li`, `a`): compile to `frame`. Omitting `display` (when not `position: absolute`) defaults to `display: "flex", "flex-direction": "column"`; explicit `display: flex | grid` or `position: absolute` is honoured as written. `<input>` / `<textarea>` compile to `frame` carrying their `value`/`text`/styled `placeholder` child.
- **Text** (`h1`–`h6`, `p`, `span`, `label`, `strong`, `em`, `b`, `i`, `small`, `code`): compile to `text`, mapping inline `<b>`, `<strong>`, `<i>`, `<em>`, `<u>`, `<s>`, `<del>`, `<br>`, `<span>` to `spans` / newlines and `color` to text ink.
- **Media & Vectors**: `<img>` compiles to an image-filled `rect`; `<hr>` compiles to a 1px `rect`; `<svg viewBox="..."><path d="..." /></svg>` compiles to `path`; `<fish-instance component="...">` compiles to `instance`.
- **Styles & Tokens**: `<style>` supports `:root` custom properties, `.class`, `#id`, tag, and descendant (`A B`) selectors. `var(--name)` resolves against `doc.tokens[]` (emitting `$token` bindings) or `:root` variables.
- **FISH Passthroughs**: `id` is preserved; `data-fish-name` / `aria-label`, `data-fish-corner-smoothing`, `data-fish-sizing`, `data-fish-liquid-glass`, and `data-fish-tear` map to their FISH primitives.
- **Strict Lossy Gate**: Unsupported CSS properties or selectors (`float`, `grid-template-areas`, `::before`, `clip-path`, `backdrop-filter: saturate()`, child/sibling combinators `>` / `+` / `~`, attribute selectors `[]`, `@media`) emit non-`info` repairs with line numbers and are rejected by `insert-html`.
