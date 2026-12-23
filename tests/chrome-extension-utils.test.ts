import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const source = fs.readFileSync(path.resolve(__dirname, "../chrome-extension/shared.js"), "utf-8");

function loadShared() {
  const context: Record<string, unknown> = { URL, console };
  const sandbox = vm.createContext(context);
  vm.runInContext(source, sandbox);
  return (context as { FishExt: Record<string, any> }).FishExt;
}

describe("chrome extension shared helpers", () => {
  const ext = loadShared();

  it("resolves relative URLs against the page base and leaves inline schemes alone", () => {
    expect(ext.absoluteUrl("/img/a.png", "https://example.com/pages/x")).toBe("https://example.com/img/a.png");
    expect(ext.absoluteUrl("img/a.png", "https://example.com/pages/x")).toBe("https://example.com/pages/img/a.png");
    expect(ext.absoluteUrl("#frag", "https://example.com")).toBe("#frag");
    expect(ext.absoluteUrl("data:image/png;base64,AA", "https://example.com")).toBe("data:image/png;base64,AA");
    expect(ext.absoluteUrl("", "https://example.com")).toBe("");
  });

  it("absolutizes url() and quoted @import rules while preserving scoped URLs", () => {
    const css = `.a { background: url(/bg.png); }
.b { mask: url("#mask"); }
.c { background: url(data:image/png;base64,AA); }
@import "theme.css" screen;`;
    const out = ext.absolutizeCssUrls(css, "https://example.com/styles/main.css");
    expect(out).toContain('url("https://example.com/bg.png")');
    expect(out).toContain('url("#mask")');
    expect(out).toContain('url("data:image/png;base64,AA")');
    expect(out).toContain('@import url("https://example.com/styles/theme.css") screen;');
  });

  it("hoists only leading @import statements out of fetched stylesheet text", () => {
    const css = `@charset "utf-8";\n@import url("https://cdn.test/a.css") screen;\n@import "b.css";\n.rule { color: red; }`;
    const split = ext.extractLeadingImports(css);
    expect(split.imports).toEqual([
      '@import url("https://cdn.test/a.css") screen;',
      '@import "b.css";'
    ]);
    expect(split.rest).toBe(".rule { color: red; }");
  });

  it("splits selector lists without breaking :is()/attribute commas", () => {
    expect(ext.splitSelectors('.a, .b:is(.x, .y), [data-x=","]')).toEqual([".a", ".b:is(.x, .y)", '[data-x=","]']);
  });

  it("ranks specificity by id, class and type like the importer does", () => {
    const id = ext.selectorSpecificity("#card");
    const cls = ext.selectorSpecificity(".card .btn");
    const type = ext.selectorSpecificity("div span");
    expect(id).toBeGreaterThan(cls);
    expect(cls).toBeGreaterThan(type);
  });

  it("keys rules by their rightmost compound selector", () => {
    expect(ext.rightmostCompoundKey(".shell > .card .title:hover")).toContain(".title");
    expect(ext.rightmostCompoundKey("div.card#hero")).toEqual(expect.arrayContaining(["#hero", ".card", "div"]));
    expect(ext.rightmostCompoundKey(":root")).toEqual(["*"]);
  });
});
