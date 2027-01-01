import { describe, it, expect } from "vitest";
import type { DesignDocument } from "../src/core/dsl/types";
import { createEmptyDocument } from "../src/core/data-bridge";
import { normalizeDesignDocument } from "../src/core/dsl/normalize";
import {
  buildCodeSrcdoc,
  CODE_PRESETS,
  compileCodeModule,
  extractBareImports,
  extractDefineProperties,
  extractHtmlProps,
  generateTailwindCss,
  resolveCodeProps,
  resolveDocCodeAssets,
  resolveDocCodeTokens
} from "../src/core/code";
import {
  codeElementSnapshotSig,
  deleteCodeDomSnapshot,
  getCodeDomSnapshot,
  setCodeDomSnapshot
} from "../src/core/code/dom-snapshot-registry";
import {
  activeCodeElementId,
  activeCodeModuleId,
  closeCodeEditor,
  openCodeEditor
} from "../src/ui/workspace-state";
import {
  buildIframeEmbedHtml,
  detachCodeElement,
  insertCodeComponent,
  looksLikeCodeComponentSnippet,
  parseEmbedUrlInput
} from "../src/core/interactions/code-loader";
import { toDocumentTextParts } from "../src/core/document-json";
import { buildClipboardPayload, parseClipboardPayload } from "../src/core/interactions/clipboard-payload";
import { remintFragmentWithMap } from "../src/core/interactions/clipboard-fragment";
import { reuseUnchangedPayloads } from "../src/core/persistence/reuse-heavy-payload";
import { createAssetStore, fromSnapshotAssets, toSnapshotAssets } from "../src/core/persistence/assets";
import type { KVBackend } from "../src/core/persistence/backend";
import { composeRunPreviews } from "../src/ui/plugins/compose-previews";
import {
  applyScopedRedo,
  applyScopedUndo,
  captureScopedReceipt,
  rebaseScopedDoc
} from "../src/plugins/agent/engine/rebase-commit";
import { runCapturePreviewTool } from "../src/plugins/agent/engine/capture-preview-tool";
import { lookupSchema } from "../src/plugins/_shared/agent-core/schema-lookup";
import { runWriteCodeComponentTool } from "../src/plugins/agent/engine/code-component-tool";
import { executeAgentTool } from "../src/plugins/agent/engine/tools";
import { highlightCode } from "../src/ui/code/CodeHighlightEditor";

function makeMemoryBackend(): KVBackend {
  const stores = new Map<string, Map<string, any>>();
  const getStore = (name: string) => {
    let s = stores.get(name);
    if (!s) {
      s = new Map();
      stores.set(name, s);
    }
    return s;
  };
  return {
    async get(store, key) {
      return getStore(store).get(key);
    },
    async getAll(store) {
      return [...getStore(store).values()];
    },
    async put(store, value) {
      const rec = value as { key?: string; id?: string };
      getStore(store).set(rec.key ?? rec.id ?? "", value);
    },
    async delete(store, key) {
      getStore(store).delete(key);
    },
    async clearStore(store) {
      getStore(store).clear();
    }
  };
}

describe("code component core pipeline", () => {
  it("compiles and executes all built-in presets cleanly without errors", () => {
    for (const preset of CODE_PRESETS) {
      const result = compileCodeModule({ lang: preset.lang, source: preset.source, name: preset.name });
      expect(result.error, `${preset.id} error`).toBeUndefined();
      if (preset.lang === "tsx") {
        expect(result.js).toContain("__FISH_MOUNT__");
        expect(result.css).toContain("box-sizing:border-box");
        expect(result.props.length).toBeGreaterThan(0);
        let mounted: unknown = null;
        const fakeWindow = {
          __FISH_H__: (t: unknown, p: unknown, ...c: unknown[]) => ({ t, p, c }),
          __FISH_FRAG__: Symbol("frag"),
          __FISH_MODULES__: {
            react: { useState: (v: unknown) => [v, () => {}] },
            "fish:react": { defineProperties: () => {} },
            "figma:react": { defineProperties: () => {} }
          },
          __FISH_MOUNT__: (comp: unknown) => {
            mounted = comp;
          }
        };
        const run = new Function("window", result.js);
        run(fakeWindow);
        expect(typeof mounted, `${preset.id} mounted component`).toBe("function");
        const rendered = (mounted as (props: Record<string, unknown>) => unknown)({});
        expect(rendered, `${preset.id} rendered vnode`).toBeTruthy();
      } else {
        expect(result.props.length).toBeGreaterThan(0);
      }
    }
  });

  it("extracts defineProperties including enum -> choice mapping and figma:react", () => {
    const src = `
      import { defineProperties } from "figma:react";
      export default function Badge({ label = "New", size = "md", count = 3 }) {
        return <div className="p-2 text-xs rounded-full bg-zinc-900 text-white">{label} {count}</div>;
      }
      defineProperties(Badge, {
        label: { type: "string", label: "Label", defaultValue: "New" },
        size: { type: "enum", label: "Size", options: ["sm", "md", "lg"], defaultValue: "md" },
        count: { type: "number", label: "Count", defaultValue: 3, min: 0, max: 10 },
        active: { type: "boolean", defaultValue: true }
      });
    `;
    const props = extractDefineProperties(src);
    expect(props).toEqual([
      { name: "label", label: "Label", kind: "string", default: "New" },
      { name: "size", label: "Size", kind: "choice", options: ["sm", "md", "lg"], default: "md" },
      { name: "count", label: "Count", kind: "number", default: 3, min: 0, max: 10 },
      { name: "active", kind: "boolean", default: true }
    ]);
  });

  it("reports JSX compile errors with line and column", () => {
    const src = `export default function Broken() {\n  return <div><span>hi</div>;\n}`;
    const res = compileCodeModule({ lang: "tsx", source: src });
    expect(res.error).toBeDefined();
    expect(res.error?.message).toMatch(/Mismatched closing tag/);
    expect(res.error?.line).toBe(2);
  });

  it("generates on-demand Tailwind CSS and arbitrary values", () => {
    const css = generateTailwindCss(`<div className="flex items-center p-4 bg-[#18181b] rounded-xl hover:opacity-80 dark:bg-zinc-900" />`);
    expect(css).toContain("display:flex");
    expect(css).toContain("align-items:center");
    expect(css).toContain("padding:1rem");
    expect(css).toContain("background-color:#18181b");
    expect(css).toContain(':hover{opacity:0.8}');
    expect(css).toContain('[data-theme="dark"]');
  });

  it("detects external bare imports while ignoring built-ins", () => {
    const src = `
      import { useState } from "react";
      import { defineProperties } from "figma:react";
      import confetti from "canvas-confetti";
      import { LineChart } from "recharts";
    `;
    expect(extractBareImports(src)).toEqual(["canvas-confetti", "recharts"]);
  });

  it("extracts HTML data-fish-props definitions", () => {
    const html = `<script type="application/json" data-fish-props>[{"name":"title","kind":"string","default":"Hi"}]</script><div>hi</div>`;
    expect(extractHtmlProps(html)).toEqual([{ name: "title", kind: "string", default: "Hi" }]);
  });

  it("builds strict offline CSP by default and importmap when allowNetwork is true", () => {
    const tokens = resolveDocCodeTokens({
      activeTheme: "dark",
      activeNumberMode: "default",
      tokens: [{ id: "tok_1", name: "Surface Color", type: "color", value: "#112233" }]
    });
    expect(tokens.cssVars["--fish-token-surface-color"]).toBe("#112233");

    const props = resolveCodeProps(
      { props: [{ name: "bg", kind: "color", default: "$surface-color" }] },
      { fg: "var(--surface-color)" },
      tokens.tokens
    );
    expect(props).toEqual({ bg: "#112233", fg: "#112233" });

    const offlineHtml = buildCodeSrcdoc({
      elementId: "code_1",
      module: { id: "m1", lang: "tsx", source: "", compiledJs: "console.log(1);", compiledCss: "" },
      initialState: { id: "code_1", props, tokens: tokens.tokens, theme: "dark", numberMode: "default", size: { width: 200, height: 100 } },
      cssVars: tokens.cssVars,
      bareImports: ["recharts"]
    });
    expect(offlineHtml).toContain("script-src 'unsafe-inline' blob:;");
    expect(offlineHtml).not.toContain("importmap");

    const netHtml = buildCodeSrcdoc({
      elementId: "code_1",
      module: { id: "m1", lang: "tsx", source: "", compiledJs: "console.log(1);", compiledCss: "", allowNetwork: true },
      initialState: { id: "code_1", props, tokens: tokens.tokens, theme: "dark", numberMode: "default", size: { width: 200, height: 100 } },
      cssVars: tokens.cssVars,
      bareImports: ["recharts"]
    });
    expect(netHtml).toContain("https://esm.sh/recharts");
    expect(netHtml).toContain('type="module"');
  });

  it("normalizes, serializes, reuses, detaches, snapshots, and copies code modules cleanly", async () => {
    let doc = createEmptyDocument();
    const inserted = insertCodeComponent(doc, { lang: "tsx", x: 100, y: 120, source: CODE_PRESETS[0].source });
    doc = inserted.doc;
    expect(inserted.error).toBeUndefined();
    expect(doc.codeModules?.length).toBe(1);

    const blank = insertCodeComponent(doc, { lang: "tsx", x: 0, y: 0 });
    expect(blank.module.source).toBe("");

    const normalized = normalizeDesignDocument(doc);
    expect(normalized.document.codeModules?.length).toBe(1);
    expect(normalized.repairs.filter((r) => r.kind === "dropped-property")).toEqual([]);

    const parts = toDocumentTextParts(doc, { pretty: true, assets: "inline" });
    const parsed = JSON.parse(parts.jsonParts.join(""));
    expect(parsed.codeModules?.length).toBe(1);

    const reused = reuseUnchangedPayloads(doc, { ...doc });
    expect(reused.codeModules).toBe(doc.codeModules);

    const detached = detachCodeElement(doc, inserted.element.id);
    expect(detached.doc.codeModules?.length).toBe(2);
    expect(detached.codeId).not.toBe(inserted.module.id);

    const clipRaw = buildClipboardPayload(doc, [inserted.element], "clip_1");
    const clipParsed = parseClipboardPayload(clipRaw);
    expect(clipParsed?.codeModules?.length).toBe(1);

    const conflictDoc = {
      ...doc,
      codeModules: doc.codeModules!.map((m) => ({ ...m, source: "// modified" }))
    };
    const { fragment } = remintFragmentWithMap(conflictDoc, clipParsed!);
    expect(fragment.codeModules?.length).toBe(1);
    expect(fragment.codeModules![0].id).not.toBe(inserted.module.id);
    expect((fragment.sources[0] as any).codeId).toBe(fragment.codeModules![0].id);

    const store = createAssetStore(makeMemoryBackend());
    const snap = await toSnapshotAssets(doc, store);
    expect(snap.doc.codeModules?.[0].source.startsWith("fish-code:")).toBe(true);
    const restored = await fromSnapshotAssets(snap.doc, store);
    expect(restored.codeModules?.[0].source).toBe(inserted.module.source);
  });

  it("sniffs TSX and HTML code component snippets", () => {
    expect(looksLikeCodeComponentSnippet(`import { useState } from "react"; export default function X(){ return <div/>; }`)).toBe("tsx");
    expect(looksLikeCodeComponentSnippet(`<script>window.FISH.onUpdate(() => {})</script><div>hi</div>`)).toBe("html");
    expect(looksLikeCodeComponentSnippet(`just plain text`)).toBeNull();
  });

  it("preserves codeModules across live run preview composition and scoped rebase/undo/redo", () => {
    const base = createEmptyDocument();
    const addedByRun = insertCodeComponent(base, {
      name: "Run Card",
      lang: "tsx",
      x: 10,
      y: 20,
      source: CODE_PRESETS[0].source
    });
    const addedByOther = insertCodeComponent(base, {
      name: "Other Card",
      lang: "tsx",
      x: 400,
      y: 20,
      source: CODE_PRESETS[0].source
    });

    const composed = composeRunPreviews(
      addedByOther.doc,
      new Map([["run_1", { baseDoc: base, doc: addedByRun.doc }]])
    );
    expect(composed?.codeModules?.map((m) => m.id).sort()).toEqual(
      [addedByRun.module.id, addedByOther.module.id].sort()
    );

    const receipt = captureScopedReceipt("run_1", base, addedByRun.doc);
    expect(receipt.codeModulesChanged?.after?.map((m) => m.id)).toEqual([addedByRun.module.id]);

    const rebased = rebaseScopedDoc(addedByOther.doc, base, addedByRun.doc);
    expect(rebased.codeModules?.map((m) => m.id).sort()).toEqual(
      [addedByRun.module.id, addedByOther.module.id].sort()
    );

    const undone = applyScopedUndo(rebased, receipt);
    expect(undone.codeModules?.map((m) => m.id)).toEqual([addedByOther.module.id]);

    const redone = applyScopedRedo(undone, receipt);
    expect(redone.codeModules?.map((m) => m.id).sort()).toEqual(
      [addedByRun.module.id, addedByOther.module.id].sort()
    );

    const scopedRebased = rebaseScopedDoc(addedByOther.doc, base, addedByRun.doc, {
      kind: "new_slot",
      pageId: base.activePageId,
      bounds: { x: 0, y: 0, width: 500, height: 500 }
    });
    expect(scopedRebased.codeModules?.map((m) => m.id).sort()).toEqual(
      [addedByRun.module.id, addedByOther.module.id].sort()
    );
  });

  it("passes the live in-turn doc to exportCanvasPng during capture_preview", async () => {
    const base = createEmptyDocument();
    const inserted = insertCodeComponent(base, {
      name: "Live Preview",
      lang: "tsx",
      x: 0,
      y: 0,
      source: CODE_PRESETS[0].source
    });
    let receivedDoc: unknown;
    const res = await runCapturePreviewTool(
      { elementId: inserted.element.id },
      {
        host: {
          docRef: { current: base },
          exportCanvasPng: async (opts?: { doc?: unknown }) => {
            receivedDoc = opts?.doc;
            return "data:image/webp;base64,AAAA";
          }
        } as any,
        selectedIds: new Set(),
        getDoc: () => inserted.doc,
        setDoc: () => {},
        tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
        markDirty: () => {}
      },
      inserted.doc,
      undefined
    );
    expect(res.ok).toBe(true);
    expect((receivedDoc as typeof inserted.doc)?.codeModules?.map((m) => m.id)).toEqual([inserted.module.id]);
  });

  it("strips inline type imports in TSX and resolves only referenced document assets", () => {
    const src = `
      import { useState, type CSSProperties, type ReactNode } from "react";
      import { type JustType } from "react";
      import React, { type FC } from "react";
      export default function AssetDemo({ img = "asset:asset_hero_1" }: { img?: string }) {
        const [n] = useState(0);
        const st: CSSProperties = { backgroundImage: "url(asset:asset_bg_2)" };
        const fallback = window.FISH.getAsset("asset_hero_1");
        return <div style={st}><img src={img} alt={String(n) + fallback} /></div>;
      }
    `;
    const compiled = compileCodeModule({ lang: "tsx", source: src });
    expect(compiled.error).toBeUndefined();
    expect(compiled.js).not.toContain("CSSProperties");
    expect(compiled.js).not.toContain("ReactNode");
    expect(compiled.js).not.toContain("JustType");
    expect(compiled.js).not.toContain("type FC");

    const assets = resolveDocCodeAssets(
      {
        assets: [
          { id: "asset_hero_1", name: "hero.png", uri: "data:image/png;base64,HERO" },
          { id: "asset_bg_2", name: "bg.png", uri: "data:image/png;base64,BG" },
          { id: "asset_unused_3", name: "unused.png", uri: "data:image/png;base64,NO" }
        ]
      },
      { source: src },
      { cover: "fish-asset://asset_prop_4" }
    );
    expect(assets).toEqual({
      asset_hero_1: "data:image/png;base64,HERO",
      asset_bg_2: "data:image/png;base64,BG"
    });

    const html = buildCodeSrcdoc({
      elementId: "code_img",
      module: { id: "m_img", lang: "tsx", source: src, compiledJs: compiled.js, compiledCss: compiled.css },
      initialState: {
        id: "code_img",
        props: { img: "asset:asset_hero_1" },
        tokens: {},
        assets,
        theme: "light",
        numberMode: "default",
        size: { width: 200, height: 120 }
      },
      cssVars: {}
    });
    expect(html).toContain('"asset_hero_1":"data:image/png;base64,HERO"');
    expect(html).not.toContain("asset_unused_3");
    expect(html).toContain("getAsset:");
    expect(html).toContain("img-src data: blob:;");

    const scriptMatches = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
    expect(scriptMatches.length).toBeGreaterThanOrEqual(1);
    for (const m of scriptMatches) {
      expect(() => new Function(m[1])).not.toThrow();
    }
  });

  it("returns the modern code component snippet from schema_lookup without legacy html", () => {
    const res = lookupSchema("defineProperties code component props");
    expect(res.snippets.code).toContain("defineProperties(");
    expect(res.snippets.code).toContain("asset:<assetId>");
    expect(res.snippets.html).toBeUndefined();

    const htmlAlias = lookupSchema("html");
    expect(htmlAlias.snippets.code).toContain("data-fish-props");
    expect(htmlAlias.snippets.html).toBeUndefined();
  });

  it("parses http(s) URLs and iframe snippets into embeddable HTML code components", () => {
    expect(parseEmbedUrlInput("https://example.com/demo")).toEqual({
      src: "https://example.com/demo",
      name: "example.com"
    });
    expect(parseEmbedUrlInput('<iframe width="800" height="500" src="https://codesandbox.io/embed/abc"></iframe>')).toEqual({
      src: "https://codesandbox.io/embed/abc",
      name: "codesandbox.io",
      width: 800,
      height: 500
    });
    expect(parseEmbedUrlInput("javascript:alert(1)")).toBeNull();
    expect(parseEmbedUrlInput("not a url")).toBeNull();

    const embedHtml = buildIframeEmbedHtml("https://example.com/demo", "example.com");
    expect(embedHtml).toContain('<iframe src="https://example.com/demo"');

    const srcdoc = buildCodeSrcdoc({
      elementId: "code_url",
      module: { id: "m_url", lang: "html", source: embedHtml, allowNetwork: true },
      initialState: { id: "code_url", props: {}, tokens: {}, theme: "light", numberMode: "default", size: { width: 400, height: 300 } },
      cssVars: {}
    });
    expect(srcdoc).toContain("frame-src https:;");
  });

  it("strips arrow function TS annotations without corrupting strings, comments, or ternaries", () => {
    const src = `
      type Item = { label: string };
      export default function ArrowSafe({ count = 2 }: { count?: number }) {
        const msg = "foo?: bar as Item";
        const fmt = (n: number, suffix?: string): string => \`\${n}\${suffix ?? ""}\`;
        const pick = ({ label }: Item): string => label;
        const choose = count > 1 ? fmt(count, "x") : ((v: number) => String(v))(0);
        return <div>{msg} | {pick({ label: choose })}</div>;
      }
    `;
    const compiled = compileCodeModule({ lang: "tsx", source: src });
    expect(compiled.error).toBeUndefined();
    expect(compiled.js).toContain('"foo?: bar as Item"');

    let mounted: any = null;
    const fakeWindow = {
      __FISH_H__: (t: unknown, p: unknown, ...c: unknown[]) => ({ t, p, c }),
      __FISH_FRAG__: Symbol("frag"),
      __FISH_MODULES__: {},
      __FISH_MOUNT__: (comp: unknown) => {
        mounted = comp;
      }
    };
    new Function("window", compiled.js)(fakeWindow);
    expect(typeof mounted).toBe("function");
    const vnode = mounted({ count: 3 });
    expect(vnode.c.join("")).toContain("foo?: bar as Item");
    expect(vnode.c.join("")).toContain("3x");
  });

  it("embeds Preact runtime and reports offline bare imports cleanly without syntax errors", () => {
    const offlineHtml = buildCodeSrcdoc({
      elementId: "code_off",
      module: {
        id: "m_off",
        lang: "tsx",
        source: `import confetti from "canvas-confetti"; export default function X(){ return <div/>; }`,
        compiledJs: `import * as __fishExt_0 from "canvas-confetti";`,
        compiledCss: ""
      },
      initialState: { id: "code_off", props: {}, tokens: {}, theme: "dark", numberMode: "default", size: { width: 200, height: 100 } },
      cssVars: {},
      bareImports: ["canvas-confetti"]
    });
    expect(offlineHtml).toContain("preactHooks");
    expect(offlineHtml).toContain("ErrorBoundary");
    expect(offlineHtml).toContain("External import(s) blocked offline: canvas-confetti");
    expect(offlineHtml).not.toContain("import * as __fishExt_0");

    const scriptMatches = [...offlineHtml.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
    expect(scriptMatches.length).toBeGreaterThanOrEqual(2);
    for (const m of scriptMatches) {
      expect(() => new Function(m[1])).not.toThrow();
    }
  });

  it("invalidates DOM snapshot cache when element props, theme, or dimensions change", () => {
    const mod = { id: "m_snap", lang: "tsx" as const, source: "export default () => <div/>", compiledJs: "x", compiledCss: "" };
    const baseEl = { props: { title: "A" }, themeMode: "dark" as const, numberMode: "default", width: 300, height: 200 };
    const sigA = codeElementSnapshotSig(baseEl, mod, "dark", "default");
    setCodeDomSnapshot("el_snap", "<!doctype html><html>A</html>", sigA);
    expect(getCodeDomSnapshot("el_snap", sigA)).toBe("<!doctype html><html>A</html>");

    const sigPropsChanged = codeElementSnapshotSig({ ...baseEl, props: { title: "B" } }, mod, "dark", "default");
    const sigThemeChanged = codeElementSnapshotSig({ ...baseEl, themeMode: "light" }, mod, "dark", "default");
    const sigSizeChanged = codeElementSnapshotSig({ ...baseEl, width: 420 }, mod, "dark", "default");
    expect(getCodeDomSnapshot("el_snap", sigPropsChanged)).toBeUndefined();
    expect(getCodeDomSnapshot("el_snap", sigThemeChanged)).toBeUndefined();
    expect(getCodeDomSnapshot("el_snap", sigSizeChanged)).toBeUndefined();
    deleteCodeDomSnapshot("el_snap");
  });

  it("locks code editor workspace state to a single module and element until explicitly switched or closed", () => {
    closeCodeEditor();
    expect(activeCodeModuleId.value).toBeNull();
    expect(activeCodeElementId.value).toBeNull();

    openCodeEditor("mod_1", "el_1");
    expect(activeCodeModuleId.value).toBe("mod_1");
    expect(activeCodeElementId.value).toBe("el_1");

    openCodeEditor("mod_2", "el_2");
    expect(activeCodeModuleId.value).toBe("mod_2");
    expect(activeCodeElementId.value).toBe("el_2");

    closeCodeEditor();
    expect(activeCodeModuleId.value).toBeNull();
    expect(activeCodeElementId.value).toBeNull();
  });

  it("highlights HTML tags and attributes in one pass without corrupting generated spans", () => {
    const out = highlightCode(`<div class="card" data-x='1'>Hello</div><!-- note -->`, "html");
    expect(out).not.toContain("<span<span");
    expect(out).toContain('<span class="text-brand-strong">&lt;div</span>');
    expect(out).toContain('<span class="text-component">class</span>');
    expect(out).toContain('<span class="text-ink-dim">"card"</span>');
    expect(out).toContain('<span class="text-ink-muted italic">&lt;!-- note --&gt;</span>');

    const tsxOut = highlightCode(`export default function A() { return <div />; }`, "tsx");
    expect(tsxOut).not.toContain("font-medium");
  });

  it("preserves import aliases and strips nested generics and primitive as assertions", () => {
    const src = `
      import * as React from "react";
      import { useState, Button as MyBtn } from "react";
      export default function Demo({ label = "Hi" }: { label?: string }) {
        const [map] = useState<Record<string, Array<number>>>({});
        const n = (1 as unknown) as number;
        const s = label as string;
        return <div>{s}{n}{Object.keys(map).length}</div>;
      }
    `;
    const compiled = compileCodeModule({ lang: "tsx", source: src, name: "Demo" });
    expect(compiled.error).toBeUndefined();
    expect(compiled.js).toContain("const React = window.__FISH_MODULES__");
    expect(compiled.js).not.toContain("import *;");
    expect(compiled.js).toContain("Button: MyBtn");
    expect(compiled.js).not.toContain("<Record<");
    expect(compiled.js).not.toContain("as unknown");
    expect(compiled.js).not.toContain("as number");
    expect(compiled.js).not.toContain("as string");

    let mounted: ((p: Record<string, unknown>) => unknown) | null = null;
    const run = new Function("window", compiled.js);
    run({
      __FISH_H__: (t: unknown, p: unknown, ...c: unknown[]) => ({ t, p, c }),
      __FISH_FRAG__: Symbol("frag"),
      __FISH_MODULES__: {
        react: { useState: (v: unknown) => [v, () => {}], Button: () => null }
      },
      __FISH_MOUNT__: (comp: (p: Record<string, unknown>) => unknown) => {
        mounted = comp;
      }
    });
    expect(typeof mounted).toBe("function");
    expect(mounted!({ label: "OK" })).toBeTruthy();
  });

  it("blocks https ESM imports offline and enables module script without importmap when allowed", () => {
    const src = `import confetti from "https://esm.sh/canvas-confetti@1.9.3";\nexport default function X(){ return <div/>; }`;
    const compiled = compileCodeModule({ lang: "tsx", source: src, name: "X" });
    expect(compiled.bareImports).toContain("https://esm.sh/canvas-confetti@1.9.3");

    const offline = buildCodeSrcdoc({
      elementId: "code_url_off",
      module: { id: "m_url", lang: "tsx", source: src, compiledJs: compiled.js, compiledCss: compiled.css, allowNetwork: false },
      initialState: { id: "code_url_off", props: {}, tokens: {}, theme: "dark", numberMode: "default", size: { width: 200, height: 100 } },
      cssVars: {},
      bareImports: compiled.bareImports
    });
    expect(offline).toContain("External import(s) blocked offline: https://esm.sh/canvas-confetti@1.9.3");

    const online = buildCodeSrcdoc({
      elementId: "code_url_on",
      module: { id: "m_url", lang: "tsx", source: src, compiledJs: compiled.js, compiledCss: compiled.css, allowNetwork: true },
      initialState: { id: "code_url_on", props: {}, tokens: {}, theme: "dark", numberMode: "default", size: { width: 200, height: 100 } },
      cssVars: {},
      bareImports: compiled.bareImports
    });
    expect(online).toContain('<script type="module">');
    expect(online).not.toContain('<script type="importmap">');
  });

  it("extracts conditional Tailwind classes from template literals and fixes border/screen/space utilities", () => {
    const src = [
      'const el = <div className={`p-4 ${compact ? "gap-1 bg-blue-500" : "gap-3 bg-zinc-800"} border-t w-screen h-screen space-y-4 bg-[color:var(--fish-token-bg)]`} />;'
    ].join("\n");
    const css = generateTailwindCss(src);
    expect(css).toContain(".gap-1{gap:0.25rem}");
    expect(css).toContain(".bg-blue-500{background-color:#3b82f6}");
    expect(css).toContain(".gap-3{gap:0.75rem}");
    expect(css).toContain(".bg-zinc-800{background-color:#27272a}");
    expect(css).toContain(".border-t{border-top-width:1px;border-top-style:solid}");
    expect(css).not.toContain("border-top-width:1px;border-style:solid");
    expect(css).toContain(".w-screen{width:100vw}");
    expect(css).toContain(".h-screen{height:100vh}");
    expect(css).toContain(".space-y-4>:not([hidden])~:not([hidden]){margin-top:1rem}");
    expect(css).toContain("background-color:var(--fish-token-bg)");
  });

  it("preserves https URLs inside defineProperties alongside comments and single quotes", () => {
    const props = extractDefineProperties(`
      defineProperties(Card, {
        // avatar url
        avatar: { type: 'string', defaultValue: 'https://example.com/a.png' },
        title: { type: "string", defaultValue: "Hello // World" },
      });
    `);
    expect(props).toEqual([
      { name: "avatar", kind: "string", default: "https://example.com/a.png" },
      { name: "title", kind: "string", default: "Hello // World" }
    ]);
  });

  it("updates targetElementId on a non-active page without duplicating and filters non-primitive props", async () => {
    const base = createEmptyDocument();
    const doc = {
      ...base,
      activePageId: "p1",
      pages: [
        { id: "p1", name: "Page 1", children: [] },
        {
          id: "p2",
          name: "Page 2",
          children: [
            { id: "code_p2", type: "code" as const, name: "Card", codeId: "cm_p2", x: 10, y: 20, width: 300, height: 200 }
          ]
        }
      ],
      codeModules: [
        { id: "cm_p2", name: "Card", lang: "tsx" as const, source: `export default function Card(){ return <div>Old</div>; }` }
      ]
    };
    let latest: DesignDocument = doc;
    const res = await runWriteCodeComponentTool(
      {
        targetElementId: "code_p2",
        name: "Card Updated",
        lang: "tsx",
        source: `export default function Card({ title = "New" }){ return <div>{title}</div>; }`,
        props: { title: "Saved", count: 2, active: true, badObj: { x: 1 }, badArr: [1, 2], badNull: null, badNan: Number.NaN }
      },
      {
        host: { docRef: { current: doc }, notify: () => {} } as any,
        selectedIds: new Set(),
        getDoc: () => latest,
        setDoc: (next) => {
          latest = next;
        },
        tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
        markDirty: () => {}
      },
      doc,
      "p2"
    );
    expect(res.ok).toBe(true);
    const p2 = latest.pages.find((p) => p.id === "p2")!;
    expect(p2.children).toHaveLength(1);
    const el = p2.children[0] as any;
    expect(el.id).toBe("code_p2");
    expect(el.name).toBe("Card Updated");
    expect(el.props).toEqual({ title: "Saved", count: 2, active: true });
    expect(latest.pages.find((p) => p.id === "p1")!.children).toHaveLength(0);
  });

  it("supports schema_lookup topic 'code', snippet fallback, and keeps unknown topics failing", async () => {
    const doc = createEmptyDocument();
    const exec = {
      host: { docRef: { current: doc }, notify: () => {} } as any,
      selectedIds: new Set<string>(),
      getDoc: () => doc,
      setDoc: () => {},
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
      markDirty: () => {}
    };
    const codeTopic = await executeAgentTool("schema_lookup", { topic: "code" }, exec);
    expect(codeTopic.ok).toBe(true);
    expect(codeTopic.output).toContain("Code Components");
    expect(codeTopic.output).toContain("defineProperties");

    const shaderFallback = await executeAgentTool("schema_lookup", { topic: "shader" }, exec);
    expect(shaderFallback.ok).toBe(true);
    expect(shaderFallback.output).toContain("custom-sun");

    const missing = await executeAgentTool("schema_lookup", { topic: "does-not-exist" }, exec);
    expect(missing.ok).toBe(false);
  });

  it("strips TS type declarations after comments and semicolon-less statements, preflights JS syntax, and decodes JSX entities", () => {
    const src = `
      const A = 1
      /* block header */
      type Props = { title?: string }
      // line comment
      function KeyBtn({ label, onClick }: { label: string; onClick: () => void }) {
        return <button onClick={onClick}>{label}</button>
      }
      export default function Calc({ title = "Hi" }: Props) {
        type KeyDef = { label: string; act: () => void }
        const unary = (fn: (x: number) => number) => fn(1)
        const keys: KeyDef[] = [{ label: String(unary((n) => n)), act: () => {} }]
        return <div>H:78&deg;&nbsp;&middot;&nbsp;L:61&#176;&#x2192;{title}<KeyBtn label={keys[0].label} onClick={keys[0].act} /></div>
      }
    `;
    const compiled = compileCodeModule({ lang: "tsx", source: src, name: "Calc" });
    expect(compiled.error).toBeUndefined();
    expect(compiled.js).not.toContain("type Props");
    expect(compiled.js).not.toContain("type KeyDef");
    expect(compiled.js).toContain("\u00A0");
    expect(compiled.js).toContain("\u00B7");
    expect(compiled.js).toContain("\u2192");
    expect(compiled.js).not.toContain("&nbsp;");
    expect(() => new Function("window", compiled.js)).not.toThrow();

    const broken = compileCodeModule({
      lang: "tsx",
      source: `export default function Bad(){ const x = = 1; return <div/>; }`,
      name: "Bad"
    });
    expect(broken.error).toBeDefined();
    expect(broken.error!.message).toContain("Compiled JS syntax error");
  });

  it("supports elementId alias, sole-instance in-place update, and incremental edits in write_code_component", async () => {
    const base = createEmptyDocument();
    const doc: DesignDocument = {
      ...base,
      activePageId: "p1",
      pages: [
        {
          id: "p1",
          name: "Page 1",
          children: [
            { id: "code_1", type: "code", name: "Widget", codeId: "cm_1", x: 0, y: 0, width: 300, height: 200 }
          ]
        }
      ],
      codeModules: [
        { id: "cm_1", name: "Widget", lang: "tsx", source: `export default function Widget(){ return <div>Alpha Beta</div>; }` }
      ]
    };
    let latest: DesignDocument = doc;
    const makeExec = () => ({
      host: { docRef: { current: latest }, notify: () => {} } as any,
      selectedIds: new Set<string>(),
      getDoc: () => latest,
      setDoc: (next: DesignDocument) => {
        latest = next;
      },
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
      markDirty: () => {}
    });

    const aliasRes = await runWriteCodeComponentTool(
      { elementId: "code_1", codeId: "cm_1", edits: [{ oldText: "Alpha", newText: "Gamma" }] },
      makeExec(),
      latest,
      "p1"
    );
    expect(aliasRes.ok).toBe(true);
    expect(latest.pages[0].children).toHaveLength(1);
    expect(latest.codeModules![0].source).toContain("Gamma Beta");

    const soleRes = await runWriteCodeComponentTool(
      { codeId: "cm_1", edits: [{ oldText: "Beta", newText: "Delta" }] },
      makeExec(),
      latest,
      "p1"
    );
    expect(soleRes.ok).toBe(true);
    expect(latest.pages[0].children).toHaveLength(1);
    expect(latest.codeModules![0].source).toContain("Gamma Delta");

    const missingEdit = await runWriteCodeComponentTool(
      { codeId: "cm_1", edits: [{ oldText: "DoesNotExist", newText: "X" }] },
      makeExec(),
      latest,
      "p1"
    );
    expect(missingEdit.ok).toBe(false);
    expect(missingEdit.output).toContain("not found");

    const dupDoc = {
      ...latest,
      codeModules: [{ id: "cm_dup", name: "Dup", lang: "tsx" as const, source: "x x" }]
    };
    const ambigEdit = await runWriteCodeComponentTool(
      { codeId: "cm_dup", edits: [{ oldText: "x", newText: "y" }] },
      { ...makeExec(), getDoc: () => dupDoc },
      dupDoc,
      "p1"
    );
    expect(ambigEdit.ok).toBe(false);
    expect(ambigEdit.output).toContain("multiple locations");
  });

  it("extracts object-literal defineProperties, strips object/arrow var types, and warns on unparsed defineProperties", async () => {
    const exportedProps = extractDefineProperties(`
      export const defineProperties = {
        accent: { type: 'string', label: 'Accent color', default: '#FF8A3D' },
        showTape: { type: 'boolean', label: 'Show expression', default: true },
      };
    `);
    expect(exportedProps).toEqual([
      { name: "accent", label: "Accent color", kind: "string", default: "#FF8A3D" },
      { name: "showTape", label: "Show expression", kind: "boolean", default: true }
    ]);

    const attachedProps = extractDefineProperties(`
      Card.defineProperties = {
        count: { kind: "number", defaultValue: 3, min: 0, max: 10 },
      };
    `);
    expect(attachedProps).toEqual([
      { name: "count", kind: "number", default: 3, min: 0, max: 10 }
    ]);

    const compiled = compileCodeModule({
      lang: "tsx",
      name: "Keys",
      source: `
        type Kind = "num" | "op";
        export default function Keys() {
          const keys: { id: string; kind: Kind; onPress: () => void }[] = [
            { id: "1", kind: "num", onPress: () => {} }
          ];
          const fn: (x: number) => number = (x) => x + 1;
          return <div>{keys[0].id}:{fn(1)}</div>;
        }
      `
    });
    expect(compiled.error).toBeUndefined();
    expect(compiled.js).not.toContain("onPress: () => void");
    expect(compiled.js).not.toContain("(x: number) => number");

    const base = createEmptyDocument();
    let latest: DesignDocument = base;
    const warnRes = await runWriteCodeComponentTool(
      {
        name: "BadDefine",
        lang: "tsx",
        source: `
          export default function BadDefine() { return <div>ok</div>; }
          defineProperties(BadDefine, notAnObjectLiteral);
        `
      },
      {
        host: { docRef: { current: latest }, notify: () => {} } as any,
        selectedIds: new Set<string>(),
        getDoc: () => latest,
        setDoc: (next: DesignDocument) => {
          latest = next;
        },
        tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
        markDirty: () => {}
      },
      latest,
      undefined
    );
    expect(warnRes.ok).toBe(true);
    expect(warnRes.output).toContain("parsed 0 props");
  });
});
