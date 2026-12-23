import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { assertSkillClean, stampSkillVersion } from "../scripts/lib/skill-render.mjs";

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "packages/fish-mcp-bridge/SKILL.md"), "utf-8");
const origin = "https://dl.fish.themindstudio.cc";
const appVersion = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf-8")).version;

describe("the single-file published SKILL.md", () => {
  it("keeps the frontmatter the skills CLI discovers", () => {
    const frontmatter = /^---\n([\s\S]*?)\n---/.exec(source)?.[1] ?? "";
    expect(frontmatter).toContain("name: fish-design");
    expect(frontmatter).toMatch(/description: \S/);
    expect(frontmatter).toContain(`version: "${appVersion}"`);
  });

  it("carries no unrendered template placeholders", () => {
    expect(() => assertSkillClean(source)).not.toThrow();
    expect(source).not.toMatch(/\{\{[A-Z0-9_]+\}\}/);
  });

  it("stamps frontmatter version automatically for releases", () => {
    const stamped = stampSkillVersion(source, "9.9.9");
    expect(stamped).toContain('version: "9.9.9"');
    expect(stamped).not.toMatch(/\{\{[A-Z0-9_]+\}\}/);
  });

  it("stays focused on the MCP Server for external AI agents", () => {
    expect(source).toContain(`${origin}/skill.md`);
    expect(source).toContain("fish-mcp-bridge");
    expect(source).toContain("list_open_documents");
    expect(source).toContain("schema_lookup");
    expect(source).not.toContain("Choose Your Channel");
    expect(source).not.toContain("Cmd/Ctrl + J");
    expect(source).not.toContain("fish-agent-kit.zip");
    expect(source).not.toContain("tools/fish");
    expect(source).not.toContain("references/dsl.md");
  });

  it("states the hard rule against hand-editing .fish.html internals", () => {
    expect(source).toContain("#design-doc");
    expect(source).toContain("#fish-assets");
    expect(source).toContain("#fish-comments");
  });
});
