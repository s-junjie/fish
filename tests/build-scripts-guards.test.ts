import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

const root = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

describe("build script, packaging, and doc fixes", () => {
  it("does not write dist-plugins when importing build-chrome-extension or build-figma-plugin", async () => {
    const mkdirSpy = vi.spyOn(fs, "mkdirSync");
    const writeSpy = vi.spyOn(fs, "writeFileSync");
    const cpSpy = vi.spyOn(fs, "cpSync");
    const copySpy = vi.spyOn(fs, "copyFileSync");
    try {
      await import("../scripts/build-chrome-extension.mjs");
      await import("../scripts/build-figma-plugin.mjs");
      expect(mkdirSpy).not.toHaveBeenCalled();
      expect(writeSpy).not.toHaveBeenCalled();
      expect(cpSpy).not.toHaveBeenCalled();
      expect(copySpy).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("compresses multi-<style> HTML without emitting undefined in fish-rt-css-1", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fish-compress-multi-"));
    try {
      const htmlPath = path.join(dir, "multi.html");
      fs.writeFileSync(
        htmlPath,
        [
          "<!DOCTYPE html><html><head>",
          '<style rel="stylesheet">body { margin: 0; }</style>',
          '<style rel="stylesheet">.box { color: red; }</style>',
          '</head><body><div id="app"></div><script type="module">console.log("fish");</script></body></html>'
        ].join("\n")
      );
      execFileSync(process.execPath, [path.join(root, "scripts/compress-shell.mjs"), htmlPath], { stdio: "pipe" });
      const out = fs.readFileSync(htmlPath, "utf8");
      expect(out).toContain('id="fish-rt-css"');
      expect(out).toContain('id="fish-rt-css-1"');
      expect(out).not.toContain(">undefined<");
      expect(out).not.toContain('data-chars="undefined"');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps shot.ps1, probe-instance.mjs, package.json, and docs aligned", () => {
    const shot = read("scripts/shot.ps1");
    expect(shot).toContain(".\\shot.ps1 design.fish.html out.png -DebugMode");
    expect(shot).not.toMatch(/-Debug\b(?=\s|$)/);
    expect(shot).toContain("(?<o>\\{)|(?<-o>\\})");

    expect(read("scripts/probe-instance.mjs")).toContain('mkdirSync("figma-imports"');

    const pkg = JSON.parse(read("package.json"));
    expect(pkg.devDependencies.esbuild).toBeTruthy();

    expect(read("docs/PLUGINS.md")).toContain('import { useState } from "../_host";');
    expect(read("docs/PLUGINS.md")).not.toContain('import { useState } from "preact/hooks";');
    expect(read("README.md")).not.toContain("AGENTS.md");
  });
});
