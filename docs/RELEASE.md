# Release Version Audit & Checklist

Read this before cutting any release. Every version number is human-controlled (see `AGENTS.md` §9); an agent reports what needs to change and waits for confirmation instead of bumping versions on its own.

## 1. Where Versions Live

| Axis | Source of truth | Consumers / notes |
|---|---|---|
| App version | `package.json` `version` | Stamped as `__FISH_APP_VERSION__` / `APP_VERSION`; release manifest and `SKILL.md` derive from it; the `v<version>` tag must match it exactly |
| Document dialect | `src/core/dsl/versions.json` `current` (`0.1`) | `LATEST_DOCUMENT_VERSION`, JSON schema, and `tests/version-consistency.test.ts`; changes require human sign-off on the published `.fish.html` contract |
| Host API | `HOST_API_VERSION` in `src/core/plugins/manifest.ts` (`"1"`) | Additive bridge/context members keep it; removing or changing a member bumps it and refuses older plugins until rebuilt |
| Catalog plugins | `src/plugins/<id>/plugin.json` `version`, `hostApi` | Built into `dist-plugins/<id>/<version>/plugin.js` and `dist-plugins/catalog.json` |
| Companion plugins | `chrome-extension/manifest.json` `version` (`FISH Capture`); `figma-plugin/manifest.json` (`FISH Export`, no version field) | Distributed as `fish-chrome-extension.zip` and `fish-figma-plugin.zip` in GitHub Releases |
| MCP npm package | `packages/fish-mcp-bridge/package.json` `version` | Published independently to npm; `/skill.md` is assembled from the repo by the release workflow |

`package-lock.json` top-level `version` should stay aligned with `package.json`.

## 2. Pre-release Audit: Diff Against the Previous Release

Start from the last released tag (e.g. `v0.3.0`) and review every changed path:

```bash
PREV=v0.3.0
git diff --stat "$PREV"..HEAD
git diff --name-only "$PREV"..HEAD -- \
  package.json package-lock.json src/core/dsl/versions.json \
  src/plugins src/core/plugins packages/fish-mcp-bridge \
  chrome-extension figma-plugin scripts
```

Walk the list in order:

1. **App version** — set `package.json` `version` by hand for the new release; align `package-lock.json`; the tag pushed to `fish` must be `v<version>`. Write the GitHub Release body ("What's New") from this same diff, not from raw commit messages.
2. **Document dialect** — check whether any change alters what a stored `0.1` `.fish.html` means. Additive optional fields, new enum values, Flat DSL sugar, and UI/runtime changes are absorbed by `normalize` with no bump; semantic changes, default changes, or structural rework require human sign-off and a dialect bump (see `docs/ARCHITECTURE.md` §1.2).
3. **Catalog plugins** — for each `src/plugins/<id>/`, check whether its code changed since `$PREV`, and also check shared inputs `src/plugins/_shared/` and `src/plugins/_host/index.ts`. **Bump `version` in `plugin.json` whenever the shipped bundle changes.** `src/core/plugins/catalog.ts` installs updates by `isNewerVersion(remote, installed)` against IndexedDB, so an unchanged version means existing users never fetch the new bundle. Keep `hostApi` unchanged for additive bridge members; bump `HOST_API_VERSION` and rebuild all plugins for a breaking host change.
4. **Companion plugins** — unpack the new zip and diff its files against the previous release assets. Identical contents need no version bump; zip metadata differences do not count.
5. **MCP package** — run the section 3 check.
6. **Verification** — `npm run typecheck`, `npm run test:isolated`, and a workflow `dry_run` release before tagging.

## 3. Does `fish-mcp-bridge` Need Re-publishing?

Answer yes if **either** condition holds:

- Any file under `packages/fish-mcp-bridge/` changed since the last npm publish (including `src/defaults.json`, `SKILL.md`, `README.md`, `package.json`).
- The Flat DSL grammar, `src/plugins/_shared/agent-core/dsl.md`, MCP tool schemas, or the host document contract changed in a way that affects external MCP clients, even if `packages/fish-mcp-bridge/` itself was untouched.

When yes:

1. Bump `version` in `packages/fish-mcp-bridge/package.json`.
2. Run `npm run bridge:build` to refresh `packages/fish-mcp-bridge/dist/index.js`.
3. Publish from `packages/fish-mcp-bridge` (`npm publish`) and confirm with `npm view fish-mcp-bridge version`.
4. Confirm the assembled `/skill.md` and `release-site/skill.md` match the current DSL and tool schemas.

README examples use `npx -y fish-mcp-bridge`, so users pick up the new npm version without changing their MCP client config.

Publish the npm package **only after the app release is live and verified**. `packages/fish-mcp-bridge/src/defaults.json` embeds the Flat DSL instructions and tool schemas generated from `src/plugins/_shared/agent-core`, so the package is bound to the shipped shell's contract. If the app release fails or is rolled back after an early npm publish, `npx -y` users would get new DSL guidance against an older shell (and vice versa during the short window before the npm publish). Keep the gap between the two as small as possible.

## 4. Release Sequence

1. Complete the version audit above and confirm all bumps with the human owner.
2. Draft the GitHub Release body ("What's New") from the diff against `$PREV`.
3. Sync `fish-archive/` to `fish/` with `npm run sync:public` (never edit `fish/` directly).
4. Commit and push the `v<version>` tag on `fish`; `.github/workflows/release.yml` builds, signs the manifest, publishes `catalog.json`, deploys the site, and creates the GitHub Release with `--generate-notes`. Do not pre-create the release — the workflow only uploads its assets when it creates the release itself. After it finishes, replace the generated body with the hand-written What's New via `gh release edit "v<version>" --notes-file <path>`.
5. Verify the live origin, GitHub Release assets, and `catalog.json` plugin versions.
6. Publish `fish-mcp-bridge` to npm if section 3 applies, then confirm `npm view fish-mcp-bridge version`.
