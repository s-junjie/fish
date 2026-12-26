# FISH (Figma In a Single HTML) — Technical Architecture

## 1. Single-File Self-Executing Container Architecture

FISH packages the entire application runtime, stylesheets, icons, and document data into a single, standalone HTML file.

```
+--------------------------------------------------------------+
| *.fish.html Container                                        |
|                                                              |
|  1. HTML Head & Metas                                        |
|     <meta name="fish:fileId"> identifies the *file*          |
|  2. Embedded DSL Data Block:                                 |
|     <script id="design-doc" type="application/json">         |
|       { "docId": "...", "version": "0.1", "pages": [...] }   |
|     </script>                                                |
|  3. Bitmap Assets Block (omitted when empty):                |
|     <script id="fish-assets" type="application/json">        |
|       { "<assetId>": "data:image/..." }                      |
|     </script>                                                |
|  4. Payload Blocks (Zstandard + base122, see §7):             |
|     <script id="fish-rt-css" type="fish/zstd-b122">          |
|     <script id="fish-rt"     type="fish/zstd-b122">          |
|  5. Loader (inline, synchronous, last element in <body>)       |
+--------------------------------------------------------------+
```

### 1.1 In-Place Data Bridge Lifecycle
1. **Boot**: `capturePristine()` captures initial DOM structure before runtime components mutate the page.
2. **Mount**: `loadInitialDocument()` parses `#design-doc`, resolves `#fish-assets`, and passes data through `normalizeDesignDocument`.
3. **Identity**: `getFileId()` reads `<meta name="fish:fileId">` from the DOM to key recovery snapshots and version history independently of `docId`.
4. **Save**: `serializeSelf(doc)` normalizes the document, extracts bitmap assets to `#fish-assets`, and updates container blocks. `writeFileSafely()` handles atomic disk writes with backup, falling back to a blob download when File System Access API is unavailable.

### 1.2 Format Versioning & Compatibility
- **Dialect Version**: `DesignDocument.version` represents the document dialect, single-sourced from `src/core/dsl/versions.json`.
- **Published, Single Dialect**: FISH is publicly released; `0.1` files sit on users' disks and a self-updating file pours its document into a newer shell. There is one dialect and no version-migration scaffold. `normalize` is what reads a released file: every value such a file can carry is folded into the canonical form the engine uses. The contract covers only what a released build could have written — pre-rename spellings that never shipped were removed, not carried.
- **Changes Need Human Sign-off**: `0.1` files outlive the build that wrote them, so editing the published contract — what a stored value means, a spelling a released file may carry, or the shape of a stored field — changes documents the user already has. An agent stops and reports the need instead of deciding; a human confirms the edit, and with it any version bump, second dialect and migration steps. No migration scaffold exists until that happens, and every reader, writer and the schema switch in the same change. Unrecognized dialect versions preserve their raw label while reading through the latest schema.
- **When a Dialect Bump Is Needed**: Because `.fish.html` is self-contained, documents normally upgrade forward (old doc → new shell); the installed `tools/fish` CLI is the one consumer that can lag behind a newer document.
  - **Usually no bump** (absorb via defaults + `normalize`): additive optional fields whose omitted value preserves old behavior; additive enum values, element types, or effect types; Flat DSL sugar or runtime/UI changes that do not alter `#design-doc` JSON; or unambiguous one-way renames folded by `normalize`.
  - **Recommend a bump**: the same key/value changes meaning or its omitted default changes (so `normalize` cannot tell old from new without `version`); a breaking structural rework requiring a one-shot migration step; a change that would cause an older `tools/fish` to misgrade (`check`) or corrupt (`apply`) a newer document; or an explicit cutoff dropping legacy compatibility.
- **The kit does not read forward** (`src/core/cli/doc-source.ts`): the app may open a document it does not know, because the person in front of it can see that it painted differently. `tools/fish` has no such observer — `check` would grade it against a schema it does not speak and `apply` would write it back — so a dialect mismatch is refused, in both directions, before the document is parsed. Nothing is a warning here: the version label is the only signal, and this dialect has no migration step, so there is no reading of it that is merely approximate.
- **The kit checks that it is one release** (`src/core/cli/kit-identity.ts`): an installed skill is never refreshed by the app it drives — not by an update, not by `reshell` — so `tools/fish` compares `SKILL.md`'s frontmatter with its own build before running, and refuses when two releases share a directory. Both numbers are rendered by `npm run build` from `package.json` and `versions.json`; never type them into prose.
- **The kit asks its origin once a day** (`src/core/cli/kit-update.ts`): the CLI's only network call, cached in the temp directory — a negative answer included, so an offline machine pays one timeout a day rather than one per command — and off entirely for a build with no origin or with `FISH_NO_UPDATE_CHECK`. It reads a version out of `stable/manifest.json` without verifying the signature, which is why the result can only ever be a warning; the bytes that get installed are pinned by the digest on the HTTPS page. `fish --version --check` is the manual form.

---

## 2. Codebase Organization & Modularity

The codebase enforces strict separation between pure logic and UI rendering:

```
fish/
├── src/
│   ├── core/                      # Pure business logic (Zero UI/DOM/React coupling)
│   │   ├── dsl/                   # Schema types, validators, canonicalization
│   │   ├── geometry/              # Matrix2D affine transforms, bounds, hit-testing, paths
│   │   ├── interactions/          # Pure operators: alignment, distribution, z-order, scaling
│   │   ├── compile.ts             # Auto-layout engine, drop-slot geometry, path converters
│   │   ├── data-bridge.ts         # Pristine capture, parsing, serialization, FSA save
│   │   └── id.ts                  # Replica-partitioned ID generator
│   ├── i18n/                      # Key-value localization modules (en.ts, index.ts)
│   ├── ui/                        # Preact shells, canvas, panels, hooks
│   ├── main.tsx                   # Entry: boot side effects, shell dispatch, one render
│   └── style.css                  # Tailwind entry
├── tests/                         # Vitest unit test suite (pure core logic tests only)
│   └── e2e/                       # Playwright browser E2E test suites
├── index.html                     # Vite build entry
├── vite.config.ts                 # Singlefile inliner, esbuild config, terser rules
├── tailwind.tokens.js             # Token values and their --fish-* CSS variables
└── tailwind.config.js             # Utilities mapped onto the token variables
```

---

## 3. Rendering Pipeline: Hybrid Canvas2D Editor & SVG Output

```
[DesignDocument JSON]
        │
        ▼ (src/core/compile.ts: relayoutDocumentTree)
[Laid-out Elements]  <-- Auto-layout resolved, hugs/fills sized, local coordinates assigned
        │
        ├── Editor Canvas (src/core/engine/* + src/ui/canvas/CanvasStage.tsx)
        │     ├── compileRenderScene -> RenderScene + SpatialIndex (Flat R-Tree)
        │     ├── TileCache (512px LOD pyramid; empty tiles zero-allocation) + paintNodeList (group layers, masks, tear)
        │     ├── High-zoom (> lodScale(MAX_LOD)) direct vector-crisp pass + live excluded drag layer
        │     └── SVG Overlays: EmbeddedMediaOverlay (video/html), CanvasChromeAndSpecialOverlay (liquid-glass, 3D tilt, onPath, promoted z-order fronts), InlineTextEditOverlay, CanvasOverlays
        │
        └── Export / Present / Viewer / Thumbnails (src/ui/canvas/DocumentStage.tsx)
              └── Nested SVG <g transform="translate(x, y)"> and derived instances
```

### 3.1 DSL & Scene Graph Model
- **Unified Local Coordinates**: All coordinates are parent-local. Frame children store `(x, y)` relative to parent container origin; `line`/`arrow` store delta endpoints `(dx, dy)`; `path.d` sits in a local `(0, 0, w, h)` box. Transforms compose naturally via SVG `<g transform="translate(el.x, el.y)">`.
- **Paint & Effect Stacks**: `fills[]`, `strokes[]`, and `effects[]` are ordered bottom-up (`index 0` underneath; the Inspector lists them top-first via `stackRows` to match visual order). All fills render prior to strokes. Image fills (`type: "image"`) are paint-layer primitives rendered as `<pattern>` defs, not separate element nodes.
- **Layer Lock**: `locked: true` is materialized down subtrees. Enforced in the DOM via CSS `pointer-events: none` on `[data-locked]` so browser native hit-testing resolves occluded elements underneath.
- **Masking**: Emits `<mask id="mask_layer_<elId>">` sampling the raw fill stack. SVG's luminance mask defaults to alpha-mapping through an `feColorMatrix` filter adapter unless explicit luminance mode is set.
- **Shared Styles**: Elements store style links (`fillStyleId`, `strokeStyleId`, etc.) alongside evaluated local values (`fills`, `strokes`), allowing standalone SVG compilation without style indirection.

### 3.2 Containers, Components & Variants
- **Unified Container Model**: No separate `Group` primitive exists; `ContainerElement = FrameElement | ComponentElement | ComponentSetElement`.
- **Instance Resolution**: `InstanceElement` resolves derived IDs (`<instanceId>_<masterNodeId>`) and applies sparse `overrides`. Overrides are the single configuration channel for instances.
- **Component Sets & Variants**: `ComponentSetElement` acts as a bounding container for variants. The set defines `variantGroupProperties` (axes and allowed values), while individual component members carry their own `variantProperties` coordinates.

### 3.3 Layout & Geometry Engine
- **2-Pass Auto-Layout**: Pass 1 computes intrinsic hug dimensions bottom-up; Pass 2 assigns offsets and expands fill children top-down.
- **Structural Identity**: Relayout passes return original element references when dimensions and positions remain unchanged, preserving memoization across the tree.
- **Flow Escapes (`position: "absolute"`)**: Absolute elements and hidden children (`visible: false`) are skipped by auto-layout flow calculation and bound via container constraints instead.
- **Proportional Scaling**: The Scale tool calculates geometry proportionally against initial drag bounds via fractional anchors (`ScaleAnchor`), preserving relative arrangement across multi-selections.

### 3.4 SVG & Effects Rendering
- **SVG Stage**: Viewport pan and zoom are applied directly to the root SVG stage group (`[data-stage-transform]`).
- **Effect Split**:
  - `drop-shadow`, `inner-shadow`, and `layer-blur` compile into SVG filter chains in `CanvasDefs`.
  - `backdrop-blur` and `liquid-glass` compile into HTML elements with CSS `backdrop-filter` inside `<foreignObject>`, clipped to the element path.
- **Export Engine**: `core/export.ts` clones the SVG canvas, strips workbench chrome, resolves backdrop rasters via staged off-screen passes, and serializes to standalone SVG or PNG.

### 3.5 Document Hosts (Three Shells, One Stage)

`DocumentStage` — `<defs>` plus the element tree, and nothing else — is mounted by three shells. Which one a load uses is decided **once**, in `ui/viewer/viewer-mode.ts`:

| Shell | Entered by | What it adds |
|---|---|---|
| `EditorShell` | default | Layer panel, inspector, dock, selection, every editing overlay |
| `ViewerShell` | `pointer: coarse` **and** width ≤ 820, `?view=viewer`, or a shell stamped `fish:policy` | Touch camera (pan / pinch / double-tap), page menu, zoom pill |
| `CanvasOnlyView` | `?view=canvas` | Nothing — the artwork at 1:1, for screenshots and embeds |

- **The mode is read once per load.** Both shells mount different hook trees, so swapping one for the other at runtime would change how many hooks run in one component instance; `?view=editor` is a reload, and it is the only way back from the reader.
- **The reader is read-only by construction.** It never writes the document, and a page switch does not go through `usePageManagement` — that persists a viewport into page metadata and marks the file dirty, which would turn "just looking" into an autosave prompt. A page that was never laid out is reflowed into a memo instead.
- **A policy stamp decides what "open" means, not a build flag.** `<meta name="fish:policy" content="read-only">` boots the reader; `content="presentation"` boots the same reader already playing, and it stays playing — no close button, and Esc only closes an overlay (`canExit` in `usePresentation`). `core/persistence/file-policy.ts` is the one reader; the serializer stamps it only when a copy is written, so an ordinary save clears it.
- **The camera is pure** (`ui/viewer/viewer-camera.ts`): a fit never magnifies past 1:1, a pinch anchors the world point under its midpoint, and a pan cannot carry the board off screen.
- **The backdrop rule still applies.** A page with both a backdrop blur and a blend mode takes the `<g>`-attribute transform (`stage-transform-mode.ts`), exactly as the editor does; only *where* the transform lands differs.

---

## 4. Performance & Frame Budget

To maintain a 60fps (16.7ms) interaction budget:
1. **Windowed Layer Tree**: The layer panel computes visible row geometry in a single O(n) pass, rendering only viewport rows (~30 elements) via spacers instead of the full DOM tree.
2. **Selective Memoization**: Component trees and SVG nodes sit behind strict memoization boundaries (`src/ui/memo.ts`). Geometry updates bypass layer panel re-renders.
3. **Subtree Culling**: Off-screen elements and defs are culled using unioned subtree bounding boxes (`subtreeBounds`).
4. **RAF Coalescing**: Pointer gestures coalesce mutations through `createRafCoalescer`, flushing at most one commit per frame.
5. **DOM-Independent Hit-Testing**: Caching parent origins and component indexes prevents repetitive tree walks during drag and snap operations.

### 4.1 Canvas Engine Memory Budget & Tiered Bitmap Caching

`EngineMemoryBudget` (`src/core/engine/memory-budget.ts`) governs the decoded RGBA pixel cache pool shared across `TileCache`, `BitmapCache`, and auxiliary off-screen surfaces (`LargeBlurCache`, `DragSnapshotCache`, and idle group/effect scratch surfaces). Because FISH is a single-HTML document that carries embedded assets and full document state in the same browser tab, the pixel cache cap is reverse-calculated from the cross-browser per-tab stability ceiling rather than Chrome's ~2 GB hard OOM limit:

- **Tab Stability Ceiling**: Desktop tabs stay responsive without Safari memory warnings or 8–16 GB laptop swap pressure below **~1.0–1.2 GB** total tab memory (iOS Safari terminates tabs around **500 MB–1 GB** total / **256–384 MiB** canvas backing stores).
- **Non-Cache Overhead (100 × 2K-image document)**:
  - Browser/compositor baseline + Retina main canvas backing stores + WebGL contexts: **~200–250 MB**
  - Embedded compressed images (`#fish-assets` Base64 + parsed `doc.assets`, ~0.5–1 MB × 100): **~100–220 MB**
  - Document JSON + `RenderScene` + `SpatialIndex` + Undo history + Preact UI: **~100–200 MB**
  - Subtotal before pixel caches: **~400–670 MB**, leaving **~350–500 MB** total headroom for all active renderers.

| Budget Constant | Value | Rationale |
| :--- | :---: | :--- |
| `DESKTOP_MEMORY_BUDGET_BYTES` | **288 MiB** | Primary editor renderer on desktop (`deviceMemory > 4` / fine pointer). Leaves comfortable headroom under the ~1.1 GB tab ceiling even when a Present renderer is mounted concurrently. |
| `LOW_MEMORY_BUDGET_BYTES` | **128 MiB** | Low-memory desktop (`navigator.deviceMemory <= 4`) or mobile/tablet (`pointer: coarse` and `innerWidth <= 1024`), staying safely under Safari/iOS canvas pixel limits. |
| `DIRECT_MODE_MEMORY_BUDGET_BYTES` | **96 MiB** | Present / `directMode` renderer. Because `TileCache` is cleared (`0 MiB`), the full remaining budget serves `BitmapCache` + `LargeBlurCache` (and `directMode` sets `disableLowLodDegrade: true` so low-zoom slides retain shadows and glass). Combined with the editor renderer (`288 + 96 = 384 MiB`), total tab usage stays around **~0.95–1.05 GB**. |
| `MIN_TILE_BUDGET_BYTES` / `MIN_BITMAP_BUDGET_BYTES` | **48 MiB / 64 MiB** | Floors for `TileCache` and `BitmapCache` when `totalBytes - auxBytes >= 112 MiB`. When available memory is smaller (e.g. `directMode` 96 MiB or `lowMemory` 128 MiB under aux load), floors scale proportionally (and `tileFloor = 0` when `tileBytes === 0`) so `tile + bitmap + aux <= totalBytes` holds strictly. |
| `MAX_AUX_BUDGET_BYTES` | **40 MiB** | Cap for `auxBytes` (`blurBytes + snapshotBytes + sharedScratchShare`, also capped at 25% of `totalBytes`). `LargeBlurCache` trims first against `min(avail - scratchBytes, 75% * avail)` (reserving 25% headroom so blur never starves `layerPool` to zero), shared transient scratch (`layerPool` + effect scratch) is divided across attached renderers without double-counting, and long-lived `tiltSurfaceCache` is independently LRU-capped at **24 MiB** (`MAX_TILT_CACHE_BYTES`) so transient pressure never thrashes cached 3D tilt surfaces. |
| `MAX_CACHED_ROOTS` / `MAX_CACHED_NODES` | **256 / 60,000** | Hard bounds on `rootSubtreeCache` (`src/core/engine/scene-cache.ts`): single roots exceeding 60,000 nodes are not cached, and shared global caches only clear when the last attached `CanvasRenderer` detaches. |

**Tiered Anti-Flash Bitmap Eviction (`src/core/engine/bitmap-cache.ts`)**:
To keep **100+ 2K images** free of gray-box flashes within **288 MiB**, `BitmapCache` tracks per-tier LRU timestamps (`lastUsed`), decodes with `MAX_DECODE_JOBS = 4` in LIFO viewport-first order, passes `imageOrientation: "from-image"` to match `image-header.ts` EXIF rotation, guards in-flight jobs with a `generation` counter incremented on `clear()` (preventing post-detach leaks), and evicts in three stages:
1. **Stage 1 (`2048px` / original tiers)**: Evicted first by oldest tier `lastUsed`. If an asset has no smaller tier cached, `BitmapCache` synchronously downscales the bitmap to a `256px` base mip (`BASE_MIP_TIER`) before closing it (~196 KiB per image, ~98% memory reduction, zero blank-box fallback; trades a small synchronous 256px `drawImage` on eviction for immediate visual continuity).
2. **Stage 2 (`512px` tiers)**: Evicted second if still over budget, likewise preserving a `256px` base mip.
3. **Stage 3 (`256px` base mips)**: Evicted only if total bitmap bytes still exceed the hard budget ceiling.

Typical steady-state footprint for 100 × 2K images under 288 MiB: 100 × `256px` base mips (**~20 MiB**) + 35–45 × `512px` active-zone mips (**~35 MiB**) + 6–8 × `2048px` close-up mips (**~100 MiB**) + `TileCache` (**~60 MiB**) + auxiliary surfaces (**≤ 40 MiB**) ≈ **~255 MiB**.

---

## 5. UI Design Tokens & Theme

For the authoritative design system specification, design tokens, color palette, typography, radii, depth, motion, and visual guidelines, see [**`DESIGN.md`**](DESIGN.md).

All components consume tokenized workbench values from `tailwind.config.js`. UI styling strictly avoids ad-hoc hardcoded colors, sizes, or arbitrary styles.

Token values live in `tailwind.tokens.js` and are emitted as `--fish-*` CSS custom properties; `tailwind.config.js` maps utilities onto those variables. Flat colours are channel triplets so Tailwind's opacity modifiers keep working. Plugins can therefore reference the same variables without a rebuild when the theme changes; see `docs/PLUGINS.md` §3.3.

---

## 6. Internationalization (i18n)

All user-facing UI labels are strictly retrieved via `t("scope.key")` through `src/i18n/`.
- `src/i18n/en.ts` is the authored, nested dictionary; `src/i18n/index.ts` is the runtime.
- `scripts/vite-plugin-i18n-index.ts` flattens the dictionary into a value array plus a front-coded map of the keys a call site can only name at runtime, and rewrites `t("scope.key")` — including both branches of `t(cond ? "a" : "b")` — to `t(slot)`. A key reached through a built path (`t(`mask.${m}`)`) or through a table (`t(item.labelKey)`) stays a string and resolves lazily through that map.
- Only those runtime keys are mapped. `scanI18n` reads `src` and keeps a key when a `t()` argument names it, when it survives as a literal anywhere (a table a variable is read out of), or when a template or `"scope."` concatenation head can land on it. `serve` keeps every key, because nothing is rewritten there.
- A key no call site can reach is an entry to delete from `en.ts`, not a slot to ship: `tests/i18n-table.test.ts` fails on one.
- A locale only supplies the keys it translates; an omitted key keeps its English string. An unknown key still returns its path so a missing entry stays visible. The value array is in slot order; the nested-object form of `registerLanguage` can only cover the keys the shipped map kept, so a real translation ships as an array.
- Messages may use a compact ICU subset: `{arg}`, `{arg, plural, …}`, `{arg, select, …}`, `{arg, selectordinal, …}`, nested choices, exact `=N` plural cases and `#` for the count. `src/i18n/format.ts` parses such a message once and caches it; plain `{arg}` messages keep the single-regex path. Plural and ordinal categories come from `Intl.PluralRules` for the active locale, falling back to English.
- Dictionaries are structured key-value modules.
- New languages can be added by declaring a new locale module without altering UI components.

---

## 7. Build & Packaging Architecture

- **Single-File Bundler**: Bundled using `vite` and `vite-plugin-singlefile`.
- **Compression Pipeline**: `scripts/compress-shell.mjs` compresses the runtime JS/CSS blocks with Node native Zstandard (level 19, with frame checksum) encoded in HTML-script-safe Base122 (`fish/zstd-b122`, excluding `\0`, `\n`, `\r`, `-`, and `<`, and avoiding case-folding length expansion). `scripts/reshell.mjs` supports upgrading legacy `fish/deflate-b86` files.
- **Synchronous Loader**: An inlined synchronous Zstandard decompressor (`scripts/lib/zstd-decompress.js`) and Base122 decoder (`scripts/lib/b122.mjs`) reconstitute the runtime before mounting, ensuring zero-dependency, instant startup.
- **Clean Shell Invariant**: Saved documents retain packed runtime blocks without embedding live runtime state or unnecessary template markup.

---

## 8. External Agent & Headless Interfaces

External AI agents interact with FISH either by reading/writing the `#design-doc` JSON block or through the browser inspection bridge:

| Surface | Responsibility |
| :-- | :-- |
| `window.__fish` | Headless browser bridge: `doc`, `normalize(candidate)`, `validate()`, `check(options?)`, `measure(id)`, `measureAll()`, `layoutDebug()`, `exportCanvasPng()`, `exportCanvasSvg()`. |
| `core/measure.ts` | Provides canvas-space bounding boxes for elements and resolved instance subtrees without relying on DOM queries. |
| `core/cli/` | Internal CLI modules kept for unit tests and local debugging scripts (not bundled into `dist/` or published releases). |
| `packages/fish-mcp-bridge/` | Local MCP Server (`fish-mcp-bridge`) connecting external AI agents to an open FISH canvas; also hosts the single-file `SKILL.md`. |
| `src/plugins/_shared/agent-core/dsl.md` | Single Flat DSL specification inlined into the `fish.agent` plugin bundle and served live via `schema_lookup` and MCP `instructions`. |
| `lib/skill-render.mjs` | Validates that the published `SKILL.md` carries no unrendered template placeholders. |

---

## 9. Import Pipelines

The import subsystem (`src/core/import/`) translates external formats into native FISH DSL:

- **HTML Import**: Measures source DOM in an isolated shadow container to capture computed layout boxes and converts CSS flow into absolute DSL structures.
- **Figma Import**: Maps Figma node JSON and asset bundles directly to DSL primitives and auto-layout attributes, verifying bounds against source frames.

---

## 10. Plugin Architecture (Micro-Kernel & Dynamic Bundles)

To protect the shell's strict single-file payload budget, extensible capabilities (e.g. AI background removal, icon search, third-party stock assets) run through a dynamic micro-kernel plugin architecture:

- **Host-Plugin Protocol (`PluginHostContext`)**: The host injects design-system components (`Button`, `SegmentedControl`), document state (`docRef`, `primarySelected`), snapshot commits (`commitSnapshot`), and viewport-aware coordinate placement (`dropTopLeft`) via [`src/core/plugins/plugin-contract.ts`](../src/core/plugins/plugin-contract.ts).
- **Zero-Dependency Single-Bundle Distribution**: Plugins are compiled into self-contained single-file ES modules with signed manifests (`plugin.json`).
- **Cryptographic Gate & Offline Persistence**: Bundles and model weights install from raw bytes verified via SHA-256 signatures, persisting into browser `IndexedDB` for offline-first instant boot.
- **Floating Workbench Sandbox**: Plugins run within a moveable floating frame (`FloatingPluginPanel.tsx`) with lifecycle isolation (`PluginBoundary.tsx`).

For complete development and authoring guidelines, see [`docs/PLUGINS.md`](PLUGINS.md), including §5 for the signing, installation, and verification chain.

