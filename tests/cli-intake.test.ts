import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { projectContext, contextReport } from "../src/core/cli/fish-brief";

function tmpdir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "fish-intake-"));
}

function withDir(files: Record<string, string>, body: (dir: string) => void): void {
  const dir = tmpdir();
  try {
    for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content);
    body(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("the directory a design starts in", () => {
  it("names the intent record and the material already there", () => {
    withDir({ "intent.md": "# Brief\n", "logo.svg": "<svg/>", "notes.txt": "not material" }, (dir) => {
      const ctx = projectContext(dir);
      expect(ctx.intent).toBe(path.join(dir, "intent.md"));
      expect(ctx.material.map((m) => m.name)).toEqual(["logo.svg"]);

      const report = contextReport(ctx, "new");
      expect(report).toContain("intent.md");
      expect(report).toContain("logo.svg");
      expect(report).not.toContain("notes.txt");
    });
  });

  it("asks for the intent record when the directory holds nothing", () => {
    withDir({}, (dir) => {
      const report = contextReport(projectContext(dir), "new");
      expect(report).toContain("no document yet");
      expect(report).toContain("write intent.md");
      expect(report).toContain("none here");
    });
  });

  it("reports beside the document in document mode", () => {
    const ctx = { intent: "/p/intent.md", material: [] };
    expect(contextReport(ctx, "doc")).toContain("beside the document");
    expect(contextReport(ctx, "doc")).toContain("/p/intent.md");
  });
});
