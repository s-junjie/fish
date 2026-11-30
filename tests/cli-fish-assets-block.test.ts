import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readDocument } from "../src/core/cli/doc-source";
import { assetsCommand, compactCommand } from "../src/core/cli/fish-assets";
import { apply } from "../src/core/cli/fish-apply";
import { check } from "../src/core/cli/fish-check";
import { readDocumentFromHtml } from "../src/core/persistence/container";
import type { DesignDocument } from "../src/core/dsl/types";

const PNG_1X1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const dirs: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function writeSplitHtml(assetUri = PNG_1X1): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fish-cli-assets-block-"));
  dirs.push(dir);
  const file = path.join(dir, "split.fish.html");
  const docJson = JSON.stringify({
    version: "0.1",
    id: "d1",
    name: "split",
    createdAt: "",
    updatedAt: "",
    canvas: { width: 100, height: 100 },
    pages: [
      {
        id: "page_1",
        name: "Page 1",
        canvas: { width: 100, height: 100 },
        children: [
          {
            id: "hero",
            type: "rect",
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            fills: [{ type: "image", assetId: "ast_1", fit: "cover" }]
          }
        ]
      }
    ],
    activePageId: "page_1",
    assets: [{ id: "ast_1", name: "old", width: 1, height: 1 }]
  });
  const html =
    `<!doctype html><html><head>` +
    `<script id="design-doc" type="application/json">\n${docJson}\n</script>` +
    `<script id="fish-assets" type="application/json">\n${JSON.stringify({ ast_1: assetUri })}\n</script>` +
    `</head><body></body></html>`;
  fs.writeFileSync(file, html);
  return file;
}

describe("CLI reading and writing #fish-assets blocks", () => {
  it("merges #fish-assets URIs in readDocument, check, and assets listing", async () => {
    const file = writeSplitHtml();
    const read = readDocument(file);
    expect("value" in read).toBe(true);
    if ("value" in read) {
      const doc = read.value as DesignDocument;
      expect(doc.assets?.[0]?.uri).toBe(PNG_1X1);
    }

    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line) => {
      logs.push(String(line));
    });
    expect(await assetsCommand([file], { json: true })).toBe(0);
    const listed = JSON.parse(logs[0]);
    expect(listed.assets[0].kind).toBe("embedded-data-uri");
    expect(listed.embeddedBytes).toBeGreaterThan(0);

    logs.length = 0;
    expect(check(file, { json: true, strict: false, geometry: false, strictAssets: true, audit: false })).toBe(0);
    const checked = JSON.parse(logs[0]);
    expect(checked.ok).toBe(true);
    expect(checked.diagnostics).toEqual([]);
  });

  it("removes stale #fish-assets when replacing an asset or applying ops", async () => {
    const file = writeSplitHtml();
    const newSvg = path.join(path.dirname(file), "new.svg");
    fs.writeFileSync(newSvg, '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>');

    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await assetsCommand(["import", newSvg, file], { json: true, to: "hero", replace: true })).toBe(0);

    const htmlAfterImport = fs.readFileSync(file, "utf-8");
    expect(htmlAfterImport).not.toContain('id="fish-assets"');
    const reopened = readDocumentFromHtml(htmlAfterImport)!.document;
    expect(reopened.assets).toHaveLength(1);
    expect(reopened.assets![0].uri).toMatch(/^data:image\/svg\+xml;base64,/);

    const file2 = writeSplitHtml();
    expect(apply(JSON.stringify([{ op: "patch", targetId: "hero", props: { name: "updated-hero" } }]), file2, { json: true })).toBe(0);
    const htmlAfterApply = fs.readFileSync(file2, "utf-8");
    expect(htmlAfterApply).not.toContain('id="fish-assets"');
    expect(readDocumentFromHtml(htmlAfterApply)!.document.assets?.[0]?.uri).toBe(PNG_1X1);

    const outHtml = path.join(path.dirname(file2), "compact.html");
    expect(compactCommand(file2, { out: outHtml })).toBe(0);
    const compactHtml = fs.readFileSync(outHtml, "utf-8");
    expect(compactHtml).not.toContain('id="fish-assets"');
    expect(readDocumentFromHtml(compactHtml)!.document.assets?.[0]?.uri).toBe(PNG_1X1);
  });
});
