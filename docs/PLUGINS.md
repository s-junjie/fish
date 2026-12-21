# FISH Plugin Architecture & Reference

External, signed, hot-loaded plugins keep the single-file shell lean. Every plugin is external — there is no built-in registry.

---

## 1. Contract (`plugin.json` + `index.tsx`)

Source of truth: [`src/core/plugins/plugin-contract.ts`](../src/core/plugins/plugin-contract.ts) (`PluginHostContext`, `PluginHandoff`) and [`src/core/plugins/manifest.ts`](../src/core/plugins/manifest.ts) (`PluginManifest`, adding build-computed `sha256` and `bytes`).

```json
// src/plugins/<id>/plugin.json — copied into the signed manifest, never imported
{ "id": "fish.my-plugin", "name": "My Tool", "description": "…", "category": "plugin",
  "icon": "sparkles", "version": "1.0.0", "hostApi": "1",
  "width": 320, "height": 480, "resize": "vertical", "attribution": [] }
```

```tsx
// src/plugins/<id>/index.tsx — the only two exports a bundle may have
import { useState } from "../_host";
import type { PluginHostContext } from "../../core/plugins/plugin-contract";

export const apiVersion = "1";
export function Component({ context }: { context: PluginHostContext }) {
  const [busy, setBusy] = useState(false);
  return <context.ui.Button variant="primary" disabled={busy} onClick={() => setBusy(false)}>Run</context.ui.Button>;
}
```

- Use `context.dropTopLeft({ width, height })` for un-aimed element placement (never hand-picked page coordinates).
- Commit mutations as one undo/redo transaction via `context.commitSnapshot(...)`.

---

## 2. Host Bridge & Isolation

A plugin bundle is one self-contained ESM file executed from a `blob:` URL (no base URL, no module resolution). Everything shared with the shell comes from [`src/plugins/_host/index.ts`](../src/plugins/_host/index.ts) via `globalThis.__FISH_HOST__`:

- **Preact & JSX**: hooks and `preact/jsx-runtime` are aliased to `_host` so there is one Preact instance. Never import `preact`, `react`, or `lucide-react` (`src/plugins/_shared/glyphs.tsx` provides shared icons).
- **DOM lifecycle**: use `useRefEffect` / `focusOnMount` from `src/plugins/_host/ref-effect.ts` (`useEffect` is forbidden across `src/`).
- **Core helpers**: document, tree (`mapElements` for nested selections), layout, style, color, geometry, CSS, and Figma helpers live on `_host` — inspect `src/plugins/_host/index.ts` instead of copying logic.
- **Image sources**: need no host registry entry. Keep search/mapping in `src/plugins/<id>/`, call `insertRemoteImage` from `_host`, and attach `{ insert: "remote-image", result }` via `dragPayload`.
- **Enforcement**: `scripts/build-plugin.mjs` rejects forbidden imports; `tests/plugin-isolation.test.ts` enforces that non-plugin `src/` never imports a plugin with `plugin.json`, and plugin runtime imports outside their directory reach only `../_host` or `../_shared`.

---

## 3. Design System, i18n & CSS Rules

### 3.1 Design System
- Consume `context.ui.Button` / `SegmentedControl` / `ColorField` and `DESIGN.md` tokens (`bg-panel`, `bg-surface`, `text-ink`, `border-rule`, `font-sans`, `text-ui`). Do not bundle custom button CSS or stock Tailwind colours.

### 3.2 i18n Isolation
- **Never add plugin strings to `src/i18n/en.ts`.** The host dictionary belongs strictly to the workbench shell.
- Keep a self-contained dictionary in `src/plugins/<name>/i18n.ts`. Plugins currently ship in **English only**; keep strings decoupled so additional locales can be added later without changing components.

### 3.3 Tokens Are CSS Variables
- Every colour, radius, shadow, and motion token is emitted as `--fish-*` from `tailwind.tokens.js`; `tailwind.config.js` maps utilities onto those variables.
- Flat colours are channel triplets (`--fish-panel: 24 24 24`) so `/NN` opacity modifiers work; translucent tokens (`brand-wash`, `selection*`, `swatch-ring`) are complete colours and do not take opacity modifiers.
- Reference token utilities or `var(--fish-…)` instead of copying hex values so host theme changes reach previously built plugins. SVG canvas palette values (`src/ui/canvas/canvas-colors.ts`) are outside this CSS contract.

### 3.4 CSS Ownership
- A plugin panel root carries `data-fish-plugin="<id>"`; scope custom selectors under it.
- In-repo plugins currently rely on the host Tailwind build scanning `src/plugins` as a dev convenience, not a contract. External plugins must ship their own CSS and inject it once via `context.ui.injectStyles(css)` (or `injectPluginStyles` from `_host`).

---

## 4. Build & Local Dev Catalog

```bash
npm run plugin:build   # writes signed dist-plugins/<id>/<version>/plugin.js
```

- The **Plugins** popover installs either from `catalog.json` or offline via **Load plugin file…**; right-clicking an installed row offers **Remove plugin**.
- **Dev catalog**: `npm run dev` serves `dist-plugins` at `/catalog.json` and `/plugins/<id>/<version>/plugin.js`, signed with `.fish-plugin-key.json` (the key the dev shell trusts). Published bundles are signed with the release key and refused in dev — override with:
  ```bash
  FISH_PLUGIN_PUBLIC_KEY="$(cat release/keys/plugin-public.json)" npm run dev
  ```
- Override the catalog origin without a rebuild via `localStorage.setItem("fish:pluginCatalogUrl", url)`.

---

## 5. Installation, Storage & Verification

- **Separate IndexedDB**: installed bundles live in `fish-plugins` (store `bundles`, keyPath `id`), never `fish-autosave`, to avoid bumping `DB_VERSION` and getting blocked by another open tab.
- **Bytes, not URLs**: `fetch` fills IndexedDB; `openPlugin` re-hashes the stored bytes, verifies the P-256 signature against the shell's single embedded public key, and executes via `URL.createObjectURL`. Online, offline, and local-file installs share one code path.
- **Single file, no bare specifiers**: a `blob:` module has no base URL, so relative chunks or bare imports fail at open time if not caught by build / `tests/plugin-isolation.test.ts`.
- **Crash containment**: `PluginBoundary` prevents a throwing plugin from unmounting the canvas.
- **Additive host surface**: `HOST_API_VERSION` is the major version. Adding a bridge/context member keeps it; removing or changing one bumps it, refusing older plugins until rebuilt.
- **Future sandbox**: only the serializable subset of `PluginHostContext` (`notify`, `locale`, `dropTopLeft`, document get/commit) can cross an `<iframe sandbox="allow-scripts">` `postMessage` boundary (`ui.Button` and `docRef` cannot).
