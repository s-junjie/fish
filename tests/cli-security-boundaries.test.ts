import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LATEST_DOCUMENT_VERSION } from "../src/core/dsl/version";
import { harnessPage as buildHtmlHarness } from "../src/core/cli/html-import";
import { harnessPage as buildImageHarness } from "../src/core/cli/image-embed";
import { apply } from "../src/core/cli/fish-apply";
import { exportDocument } from "../src/core/cli/fish-export";
import * as dataBridge from "../src/core/data-bridge";
import { commentsCommand } from "../src/core/cli/fish-comments";

const tempDirs: string[] = [];

function mkTmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.FISH_BROWSER;
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("CLI script escaping & file URL / path safety", () => {
  it("escapes </script> in html-import and image-embed harness pages", () => {
    const htmlPage = buildHtmlHarness(
      "window.fishImportPage = async () => ({});",
      "<div>hi</div><script>alert(1)</script><p></SCRIPT>",
      800,
      600,
      "Bad</script>Name"
    );
    const scriptMatches = htmlPage.match(/<\/script>/gi) ?? [];
    expect(scriptMatches).toHaveLength(2);
    expect(htmlPage).toContain("\\u003c/script>");

    const imgPage = buildImageHarness(
      "window.fishOptimizeImage = async () => ({});",
      "photo</script><script>.png",
      "image/png",
      "AAAA",
      false
    );
    expect(imgPage.match(/<\/script>/gi) ?? []).toHaveLength(2);
    expect(imgPage).toContain("\\u003c/script>");
  });

  it("writes pure JSON when fish apply targets a .json output from an .html input", () => {
    const dir = mkTmp("fish-apply-out-");
    const doc = {
      version: LATEST_DOCUMENT_VERSION,
      id: "doc_1",
      name: "Doc",
      canvas: { width: 100, height: 100, unit: "px", background: { type: "solid", color: "#ffffff" } },
      pages: [
        {
          id: "p1",
          name: "Page 1",
          canvas: { width: 100, height: 100, unit: "px", background: { type: "solid", color: "#ffffff" } },
          children: [{ id: "r1", type: "rect", x: 0, y: 0, width: 10, height: 10 }]
        }
      ]
    };
    const inHtml = path.join(dir, "in.fish.html");
    const outJson = path.join(dir, "out.json");
    fs.writeFileSync(
      inHtml,
      `<!DOCTYPE html><html><head><script id="design-doc" type="application/json">${JSON.stringify(doc)}</script></head><body></body></html>`
    );

    const code = apply(JSON.stringify([{ op: "patch", targetId: "r1", props: { x: 42 } }]), inHtml, {
      json: true,
      out: outJson
    });
    expect(code).toBe(0);
    const written = fs.readFileSync(outJson, "utf8");
    expect(written.trimStart().startsWith("{")).toBe(true);
    const parsed = JSON.parse(written);
    expect(parsed.pages[0].children[0].x).toBe("42px");
  });

  it("uses pathToFileURL for special characters and sanitizes page.id on batch export", () => {
    const dir = mkTmp("fish-export-safe-");
    const doc = {
      version: LATEST_DOCUMENT_VERSION,
      id: "doc_exp",
      name: "Export Safe",
      canvas: { width: 200, height: 150, unit: "px", background: { type: "solid", color: "#ffffff" } },
      activePageId: "../evil/page",
      pages: [
        {
          id: "../evil/page",
          name: "Evil",
          canvas: { width: 200, height: 150, unit: "px", background: { type: "solid", color: "#ffffff" } },
          children: []
        }
      ]
    };
    const htmlFile = path.join(dir, "a #b?.fish.html");
    fs.writeFileSync(
      htmlFile,
      `<!DOCTYPE html><html><head><script id="design-doc" type="application/json">${JSON.stringify(doc)}</script></head><body></body></html>`
    );
    const argLog = path.join(dir, "argv.log");
    const fakeBrowser = path.join(dir, "browser.sh");
    fs.writeFileSync(
      fakeBrowser,
      [
        "#!/bin/sh",
        `printf "%s\\n" "$*" >> "${argLog}"`,
        'for arg in "$@"; do',
        '  case "$arg" in',
        '    --screenshot=*) printf "PNG" > "${arg#--screenshot=}" ;;',
        "  esac",
        "done",
        'echo \'<html><body><script id="fish-report" type="application/json">{"ok":true,"window":"200x150","expected":"200x150"}</script></body></html>\''
      ].join("\n"),
      { mode: 0o755 }
    );
    const outDir = path.join(dir, "out");
    process.env.FISH_BROWSER = fakeBrowser;
    const code = exportDocument(htmlFile, { outDir, allPages: true });
    expect(code).toBe(0);
    const log = fs.readFileSync(argLog, "utf8");
    expect(log).toContain("%20%23b%3F.fish.html?");
    expect(fs.existsSync(path.join(outDir, "a #b?--evil_page.png"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "a #b?--"))).toBe(false);
  });

  it("returns non-zero when writeComments leaves html unchanged on reply or resolve", () => {
    const dir = mkTmp("fish-comments-noop-");
    const file = path.join(dir, "c.fish.html");
    const comments = {
      version: LATEST_DOCUMENT_VERSION,
      threads: [
        {
          id: "t1",
          pageId: "p1",
          target: { canvasPoint: { x: 0, y: 0 } },
          status: "open",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          messages: [{ id: "m1", author: { id: "u", name: "U", role: "user" }, content: "hi", createdAt: "2026-01-01T00:00:00Z" }]
        }
      ]
    };
    const html = `<!DOCTYPE html><html><head><script id="fish-comments" type="application/json">${JSON.stringify(comments)}</script></head><body></body></html>`;
    fs.writeFileSync(file, html);
    vi.spyOn(dataBridge, "spliceCommentsBlock").mockImplementation((raw) => raw);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(commentsCommand(["reply", file, "t1"], { text: "ok" })).toBe(1);
    expect(commentsCommand(["resolve", file, "t1"])).toBe(1);
    expect(errSpy).toHaveBeenCalled();
  });
});
