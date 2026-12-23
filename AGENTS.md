# AGENTS.md

Guidelines and operational constraints for AI agents developing FISH.

---

## 0. Project Documentation Index

All core architectural and product specifications live under `docs/`, with one exception: the agent-facing kit is its own tree.

- [**`docs/ARCHITECTURE.md`**](docs/ARCHITECTURE.md) — Single-file self-executing container architecture, data bridge, DSL-to-SVG rendering pipeline, and design tokens.
- [**`docs/AGENT_CONTEXT_CACHE.md`**](docs/AGENT_CONTEXT_CACHE.md) — In-app AI agent (BYOK) context and prompt-cache architecture: append-only transcript, runtime snapshots, compaction/pruning, token accounting, provider wire/capability rules, reasoning replay, and verification gates.

- [**`src/plugins/_shared/agent-core/dsl.md`**](src/plugins/_shared/agent-core/dsl.md) — Single Flat DSL specification inlined into the `fish.agent` plugin bundle and served live via `schema_lookup` and MCP `instructions`. A dialect change must also edit this file — `tests/version-consistency.test.ts` grades it.
- [**`packages/fish-mcp-bridge/SKILL.md`**](packages/fish-mcp-bridge/SKILL.md) — Single-file entry guide for external agents (MCP Server), published to `/skill.md` and shipped in the `fish-mcp-bridge` npm package.

---

## 1. Git Operation Policy
- **Strictly prohibit autonomous Git commits (`git commit` / `git push`)**.
- Git commits must only be performed when the user explicitly requests a commit in the active conversation (e.g. "please commit these changes").

---

## 2. Minimalist Code Comments (Code is Agent-to-Agent)

- Code is the source of truth; avoid comments unless genuinely required, and delete old comments in code you edit.
- After every code change run `npm run lint:comments` (enforced by `tests/comment-lint.test.ts` on source files outside `tests/`).

---

## 3. UI Design — `DESIGN.md` Is the Only Standard

**Read `DESIGN.md` before you write or change any UI.** It is the authority for colour, type, radii, depth, motion, the label tiers, the menu, and the sans stack.

1. **New UI conforms, no exceptions.** Every token comes from `tailwind.config.js`, every size/weight from the theme's scale, every user-facing string through `t("scope.key")` (§4). Never an ad-hoc hex utility (`bg-[#181818]`), a stock palette step (`text-gray-400`), a stock Tailwind size (`text-xs`), a stock shadow (`shadow-lg`), a bare `rounded`, or an arbitrary radius. `tests/ui-conventions.test.ts` enforces all of these — if it is red, the UI is wrong, not the test.
2. **Do not invent a value that already has a name.** If the value exists as a token or a shared class (`SUB_LABEL_CLASS`, `MENU_ITEM_CLASS`, `PAINT_ROW_CLASS`, `ACTION_BUTTON_CLASS`, `DARK_RING_CLASS`), use it. A one-off spelling of the same object is the exact defect those modules exist to prevent.
3. **Surface violations you find; never quietly follow one.** Existing UI that breaks `DESIGN.md` is a bug to report — name the file, the line, the rule, and the measured consequence (contrast ratio, px mismatch, two accents where there should be one). Reporting it is required even when it is outside the change you were asked to make; fixing it is the user's call.
4. **Avoid unnecessary secondary labels and descriptions — let the layout do the explaining.**

---

## 4. Internationalization (i18n)
- Both the host app and plugins currently ship in **English only**; keep user-facing strings decoupled for future localization.
- **Never hardcode user-facing strings directly in components.**
- Host labels, tooltips, and toasts go through `t("scope.key")` in `src/i18n/`. Plugins keep their own self-contained dictionary (e.g. `src/plugins/<name>/i18n.ts`) and must not add entries to `src/i18n/en.ts` (see `docs/PLUGINS.md` §3.2).

---

## 5. Privacy & Path Hygiene
- **Never include personal directory paths, usernames, or private environment information** in any documentation, commit messages, or source code.
- Always use repo-relative paths (e.g. `src/main.tsx`, `dist/index.html`, `docs/ARCHITECTURE.md`).

---

## 6. Keyboard & IME Handling
- All text inputs (renaming, search, prompts, content fields) and global key listeners must guard against IME composition:
  ```ts
  if (e.isComposing || (e as any).keyCode === 229) return;
  ```
- Global shortcuts must ignore events originating from editable inputs (`input`, `textarea`, `isContentEditable`).

---

## 7. Modularization & File Size Discipline
- Proactively modularize and componentize: extract cohesive units (components, hooks, utilities, types) instead of growing a single file.
- At **500 lines**, stop and evaluate whether the file is worth splitting — split when a coherent seam exists, even if the code is not yet broken.
- **Hard ceiling: 1000 lines.** A source file exceeding it must be split as part of the current change, not deferred.
- Exempt from this rule: test scripts/fixtures, temporary files, i18n resource files, generated code, pure data/asset tables, and **type-declaration modules** — a vocabulary that lives in one place (`src/core/dsl/types.ts`) is worth more than a line count, and splitting it makes every element interface import the union it belongs to from somewhere else. A declaration module carrying runtime code still has to give that code up.
- **Keep the shipped file small.** The product is one HTML file a designer opens locally and carries inside every saved design, so every kilobyte is parsed before anything appears on screen: prefer the leaner construction, and add a dependency only when it earns its bytes.

---

## 8. Version Numbers Are Manual
- **An agent never changes a version number.** Both axes are human-controlled:
  - the **app version** — `package.json` `version`, stamped into the shell and recovery snapshots as `appVersion`. It moves by hand when a release is cut.
  - the **document dialect** — `src/core/dsl/versions.json`, read as `LATEST_DOCUMENT_VERSION`. FISH is published and `0.1` files live on users' disks, so a dialect edit changes what those files mean. See `docs/ARCHITECTURE.md` §1.2.
- **When a task needs a dialect edit, stop.** A stored value meaning something else, a spelling a released file carries, or any change to the published contract: report what would change and wait for human confirmation. Use `docs/ARCHITECTURE.md` §1.2 to state whether it can be absorbed compatibly (no bump) or carries semantic ambiguity / risks breaking an older `tools/fish` (bump recommended). Bumping the version, adding a second dialect and migration steps are part of that decision, never an agent's workaround.
- The dialect has exactly one source; everything else derives from it or is asserted by `tests/version-consistency.test.ts`. All readers, writers and the schema switch in the same change as any dialect edit, and a new writer (script, template, current-dialect fixture) is added to that test in the same change.
- `src/plugins/_shared/agent-core/dsl.md` is the one hand-written prose copy of the dialect, inlined into `fish.agent` and queried via `schema_lookup`. `tests/version-consistency.test.ts` reads that file (`DSL_DOC`) and fails when it drifts; no second copy to update.
- `packages/fish-mcp-bridge/SKILL.md` is the single-file online skill entry point published at `/skill.md` and packaged with `fish-mcp-bridge`; keep it static without template placeholders.

---

## 9. Canvas SVG DOM Hygiene & Zoom Performance
- **No Role, No `<g>`**: A `<g>` earns its node with a styling, filter, mask, clipping or transform role. A zero-attribute group is not it, a single-child group is not it, and neither is a group that exists only to carry a React `key` — `<Fragment key>` groups children without a node. `transform` belongs on the shape itself (`<rect>`, `<path>`).
- **Hoist a Repeated Zoom Value**: A zoom-derived value every leaf shares (`strokeWidth={1 / zoom}`) is written once — on the parent `<g>`, or on `[data-chrome-counter]` for chrome authored in screen pixels rather than world coordinates. Where leaves need different multiples of it, give each multiple one attribute-carrying `<g>`; SVG `stroke-width` does not multiply. What is forbidden is a write per element per zoom tick.
- **Bound Multi-Selection Chrome**: Interactive outline rendering must be bounded (e.g. `MAX_INDIVIDUAL_SELECTION_OUTLINES`) to prevent DOM explosion when hundreds of elements are selected.

---

## 10. Zero `useEffect` & Reactive State
- **`useEffect`, `useSignalEffect` and `effect()` are forbidden in `src/`** (enforced by `tests/no-use-effect.test.ts`, which also caps `useLayoutEffect` via `ALLOW_LAYOUT_EFFECT`).
- **State**: use `signal()`, `computed()`, and `batch()`. Subscribe with `useSignalValue(sig)` (bare `.value` is untracked; see `docs/lessons/ui-interaction.md` §42); read `.peek()` inside handlers.
- **Side effects & DOM lifecycle**: run effects in the triggering action/setter; bind mount-time listeners, observers, and focus with `useRefEffect` / `refEffect` / `focusOnMount` (`src/ui/hooks/lifecycle.ts`), and read latest callbacks via `useLiveRef` or signals.


