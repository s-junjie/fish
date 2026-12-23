import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const REPO = path.resolve(__dirname, "..");

/**
 * `scripts/sync-to-public.sh` copies `.github/workflows` into the public repo
 * verbatim, so one file runs in two repositories — and both name the same origin,
 * which means a tag pushed in the development repo would publish over the live
 * site. Which repository may act is a repository variable, not code.
 */
describe("one workflow, two repositories, one of which may act", () => {
  const read = (name: string) => fs.readFileSync(path.join(REPO, ".github/workflows", name), "utf-8");

  it("gates every job of the release workflow, existing conditions kept", () => {
    const guards = [...read("release.yml").matchAll(/^  [a-z][\w-]*:\n    if: (.+)$/gm)].map((m) => ` ${m[1]}`);
    expect(guards).toEqual([
      " vars.FISH_ACTIONS != 'off' && (github.event_name == 'push' || inputs.mode == 'release')",
      " vars.FISH_ACTIONS != 'off' && github.event_name == 'workflow_dispatch' && inputs.mode == 'promote'"
    ]);
  });

  it("gates the CI job", () => {
    expect(read("ci.yml")).toContain("  verify:\n    if: vars.FISH_ACTIONS != 'off'");
  });

  it("says where the switch is, in the file that gets synced", () => {
    for (const name of ["ci.yml", "release.yml"]) expect(read(name)).toContain("FISH_ACTIONS=off");
  });
});
