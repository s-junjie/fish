import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { buildChromeExtension } from "../scripts/build-chrome-extension.mjs";

const CONTENT_SCRIPTS = ["shared.js", "styles.js", "authored.js", "svg-defs.js", "serialize.js", "content.js"];

describe("Chrome Extension", () => {
  const extDir = path.resolve(__dirname, "../chrome-extension");
  const distDir = path.resolve(__dirname, "../dist-plugins/chrome-extension");
  const read = (name: string) => fs.readFileSync(path.join(extDir, name), "utf-8");
  const readAll = () => CONTENT_SCRIPTS.map(read).join("\n");

  it("manifest.json defines background service worker, host permissions and ordered content scripts", () => {
    const manifestPath = path.join(extDir, "manifest.json");
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.background?.service_worker).toBe("background.js");
    expect(manifest.host_permissions).toContain("<all_urls>");
    expect(manifest.permissions).toContain("clipboardWrite");
    expect(manifest.content_scripts?.[0]?.js).toEqual(CONTENT_SCRIPTS);
    for (const file of CONTENT_SCRIPTS) {
      expect(fs.existsSync(path.join(extDir, file))).toBe(true);
    }
  });

  it("background.js inlines images and fetches remote stylesheets or SVG sprites", () => {
    const background = read("background.js");
    expect(background).toContain("inline-images");
    expect(background).toContain("fetchImageAsDataUrl");
    expect(background).toContain("bufferToBase64");
    expect(background).toContain("fetch-text");
    expect(background).toContain("fetchAllTexts");
  });

  it("capture pipeline inlines images, absolutizes CSS URLs and handles shadow roots", () => {
    const source = readAll();
    expect(source).toContain("inlineImages");
    expect(source).toContain("absoluteUrl");
    expect(source).toContain("blobToDataUrl");
    expect(source).toContain("backgroundImage");
    expect(source).toContain('removeAttribute("srcset")');
    expect(source).toContain("absolutizeCssUrls");
    expect(source).toContain("adoptedStyleSheets");
    expect(source).toContain("translateShadowCss");
    expect(source).toContain("shadowRoot");
    expect(source).toContain("assignedNodes");
  });

  it("capture pipeline records authored declarations and extra visual properties", () => {
    const source = readAll();
    expect(source).toContain("buildAuthoredIndex");
    expect(source).toContain("attachAuthored");
    expect(source).toContain("data-fish-authored");
    expect(source).toContain('"line-height"');
    expect(source).toContain("mask-image");
    expect(source).toContain("aspect-ratio");
    expect(source).toContain("clip-path");
  });

  it("capture pipeline collects referenced SVG definitions", () => {
    const source = readAll();
    expect(source).toContain("collectSvgDefs");
    expect(source).toContain("fetchRemoteTexts");
    expect(source).toContain("<defs>");
    expect(source).toContain("xlink:href");
  });

  // The capture script runs in an isolated world with `chrome.runtime` in scope,
  // so page-controlled text may never be handed to `innerHTML`, and a canvas swap
  // may not happen before the two trees are paired by index.
  it("content.js keeps page text out of innerHTML and defers the canvas swap", () => {
    const content = readAll();
    expect(content).not.toContain("toast.innerHTML");
    expect(content).toContain("toast.replaceChildren(");
    expect(content).toContain("escapeHtmlText(title)");
    expect(content).toContain("canvasSwaps.push(");
    expect(content).toContain("for (const swap of canvasSwaps)");
  });

  it("popup injects the full capture script list and enforces the import size limit", () => {
    const popup = read("popup.js");
    expect(popup).toContain('"shared.js"');
    expect(popup).toContain('"content.js"');
    expect(popup).toContain("MAX_CLIPBOARD_CHARS");
  });

  it("buildChromeExtension copies capture helpers, manifest and service worker to dist", () => {
    buildChromeExtension();
    for (const file of ["manifest.json", "background.js", "popup.html", "popup.js", ...CONTENT_SCRIPTS]) {
      expect(fs.existsSync(path.join(distDir, file))).toBe(true);
    }

    const manifest = JSON.parse(fs.readFileSync(path.join(distDir, "manifest.json"), "utf-8"));
    expect(manifest.background?.service_worker).toBe("background.js");
  });
});
