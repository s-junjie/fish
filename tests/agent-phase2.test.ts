import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument } from "../src/core/dsl/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { compileHtmlToFish } from "../src/plugins/_shared/agent-core/html-author/compile";
import { resolveHtmlAssetsInOps } from "../src/plugins/agent/engine/asset-resolver";
import { previewStreamedSection, SectionStreamScanner } from "../src/plugins/agent/engine/stream-sections";
import { runAgentTurn } from "../src/plugins/agent/engine/agent-loop";
import { getStrings } from "../src/plugins/agent/i18n";
import { defaultByokConfig, type ByokConfig } from "../src/plugins/agent/storage";

let realFetch: typeof globalThis.fetch;

beforeEach(() => {
  realFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function makeConfig(): ByokConfig {
  return {
    ...defaultByokConfig(),
    apiKey: "sk-or-test",
    model: "anthropic/claude-sonnet-4",
    modelsCache: [
      { id: "anthropic/claude-sonnet-4", label: "Claude Sonnet 4", vision: true },
      { id: "google/gemini-2.5-flash", label: "Gemini 2.5 Flash", vision: true }
    ]
  };
}

function makeDoc(withCard = true): DesignDocument {
  const doc = createEmptyDocument();
  if (withCard) {
    doc.pages[0].children = [
      {
        id: "hero1",
        type: "frame",
        name: "Hero",
        x: 0,
        y: 0,
        width: 800,
        height: 400,
        display: "flex",
        "flex-direction": "column",
        padding: 24,
        gap: 12,
        fills: [{ type: "solid", color: "#121316" }],
        children: []
      }
    ];
  }
  return doc;
}

describe("Phase 2 HTML authoring & parallel asset backfill", () => {
  it("compiles data-fish-component, data-fish-instance overrides, icon, and photo placeholders cleanly", () => {
    const html = `
      <div data-fish-component="MetricCard" style="width:240px;padding:16px;display:flex;flex-direction:column;gap:8px;background:#1C1D22;">
        <h3 data-slot="metric-title" style="color:#ECF3F8;font-size:18px;">MRR</h3>
        <i data-fish-icon="lucide:trending-up" style="width:20px;height:20px;color:#E8A33D;"></i>
        <div data-fish-photo="warm coffee studio" style="width:200px;height:120px;border-radius:8px;"></div>
      </div>
      <div data-fish-instance="MetricCard">
        <span data-slot="metric-title">ARR</span>
      </div>
    `;

    const res = compileHtmlToFish(html, { doc: makeDoc(false), idPrefix: "p2_" });
    const lossy = res.repairs.filter((r) => r.severity !== "info");
    expect(lossy).toEqual([]);
    expect(res.nodes.length).toBe(2);

    const comp = res.nodes[0];
    const inst = res.nodes[1];
    expect(comp.type).toBe("component");
    expect(comp.name).toBe("MetricCard");
    expect(inst.type).toBe("instance");
    if (inst.type === "instance") {
      expect(inst.componentId).toBe(comp.id);
      expect(inst.overrides?.length).toBe(1);
      expect(inst.overrides?.[0].property).toBe("content");
      expect(inst.overrides?.[0].value).toBe("ARR");
    }
    expect(res.pendingIcons?.length).toBe(1);
    expect(res.pendingPhotos?.length).toBe(1);
  });

  it("resolves Iconify SVG icons and Openverse photos into doc.assets and degrades gracefully offline", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("api.iconify.design/collection")) {
        return new Response(JSON.stringify({ prefix: "lucide", uncategorized: ["sparkles"] }), { status: 200 });
      }
      if (url.includes("api.iconify.design/lucide.json")) {
        return new Response(
          JSON.stringify({ prefix: "lucide", icons: { sparkles: { body: '<path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/>' } } }),
          { status: 200 }
        );
      }
      if (url.includes("api.iconify.design/collections")) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (url.includes("api.openverse.org")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: "ov_1",
                title: "Concrete Cafe",
                url: "https://images.example.com/cafe.jpg",
                thumbnail: "https://images.example.com/cafe-thumb.jpg",
                width: 1200,
                height: 800,
                license: "cc0",
                creator: "Studio"
              }
            ]
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const doc = makeDoc(false);
    const ops = [
      {
        op: "insert-html",
        html: `<div style="width:400px;padding:16px;background:#181818;display:flex;gap:12px;">
          <i data-fish-icon="lucide:sparkles" style="width:20px;height:20px;color:#E8A33D;"></i>
          <div data-fish-photo="concrete coffee shop" style="width:240px;height:160px;"></div>
        </div>`
      }
    ];

    const resolved = await resolveHtmlAssetsInOps(doc, ops);
    expect(resolved.resolvedIcons).toBe(1);
    expect(resolved.resolvedPhotos).toBe(1);
    expect(resolved.doc.assets?.length).toBe(1);
    expect(resolved.doc.assets?.[0].uri).toBe("https://images.example.com/cafe.jpg");
    const rewrittenHtml = String((resolved.ops[0] as { html: string }).html);
    expect(rewrittenHtml).toContain("<svg");
    expect(rewrittenHtml).toContain("data-fish-asset-id");

    globalThis.fetch = (async () => {
      throw new Error("Offline");
    }) as typeof fetch;

    const offline = await resolveHtmlAssetsInOps(makeDoc(false), [
      { op: "insert-html", html: '<div data-fish-photo="missing cafe" style="width:200px;height:120px;"></div>' }
    ]);
    expect(offline.resolvedPhotos).toBe(0);
    expect(offline.unresolved).toEqual(["photo:missing cafe"]);
    const fallbackCompiled = compileHtmlToFish(String((offline.ops[0] as { html: string }).html), { doc: offline.doc });
    expect(fallbackCompiled.nodes[0].type).toBe("rect");
  });
});

describe("Phase 2 section streaming and model-driven preview inspection", () => {
  it("extracts completed <section data-section> blocks incrementally from streamed tool JSON", () => {
    const scanner = new SectionStreamScanner();
    const doc = makeDoc(false);

    const part1 = '{"ops":[{"op":"insert-html","html":"<section data-section=\\"nav\\" style=\\"width:800px;height:60px;background:#111;\\"><span style=\\"color:#fff;\\">Logo</span>';
    expect(scanner.feed(part1, true)).toEqual([]);

    const part2 = part1 + '</section><section data-section=\\"hero\\" style=\\"width:800px;height:300px;\\">';
    const s1 = scanner.feed(part2, true);
    expect(s1.length).toBe(1);
    const prev = previewStreamedSection(doc, s1[0]);
    expect(prev).not.toBeNull();
    expect(prev?.insertedNodes.length).toBe(1);

    const part3 = part2 + '<p style=\\"color:#fff;\\">Welcome</p></section>"}]}';
    const s2 = scanner.feed(part3, true);
    expect(s2.length).toBe(1);
    expect(s2[0]).toContain("hero");
  });

  it("delivers captured canvas PNG back to the model when the model calls capture_preview", async () => {
    const doc = makeDoc(true);
    let call = 0;
    let exportCalls = 0;

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { messages: Array<{ content: unknown }> };
      call += 1;
      if (call === 1) {
        return new Response(
          [
            'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"apply_ops","arguments":"{\\"ops\\":[{\\"op\\":\\"insert-html\\",\\"parentId\\":\\"hero1\\",\\"html\\":\\"<p style=\\\\\\"color:#ECF3F8;font-size:18px;\\\\\\">New Heading</p>\\"}]}"}}]}}]}\n\n',
            "data: [DONE]\n\n"
          ].join(""),
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      if (call === 2) {
        return new Response(
          [
            'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c2","function":{"name":"capture_preview","arguments":"{}"}}]}}]}\n\n',
            "data: [DONE]\n\n"
          ].join(""),
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      const lastContent = JSON.stringify(payload.messages[payload.messages.length - 1]?.content ?? "");
      expect(lastContent).toContain("data:image/png;base64");
      return new Response(
        'data: {"choices":[{"delta":{"content":"Verified @hero1 visually."}}]}\n\ndata: [DONE]\n\n',
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    }) as typeof fetch;

    const host: PluginHostContext = {
      ui: {
        Button: (() => null) as never,
        SegmentedControl: (() => null) as never,
        checkerboardStyle: {},
        injectStyles: () => {}
      },
      docRef: { current: doc },
      primarySelected: null,
      selectedIds: new Set(),
      commitSnapshot: () => {},
      select: () => {},
      focusElements: () => {},
      notify: () => {},
      locale: "en",
      dropTopLeft: () => ({ x: 0, y: 0 }),
      checkLive: async () => ({
        ok: true,
        counts: { error: 0, warning: 0, info: 0 },
        repairs: [],
        lossyRepairs: 0,
        findings: [],
        failReason: ""
      }),
      exportCanvasPng: async () => {
        exportCalls += 1;
        return "data:image/png;base64,iVBORw0KGgo=";
      }
    };

    const res = await runAgentTurn({
      host,
      config: makeConfig(),
      strings: getStrings("en"),
      history: [],
      userPrompt: "Add a heading inside Hero",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(exportCalls).toBe(1);
    expect(res.mutated).toBe(true);
    expect(res.traces.some((t) => t.tool === "capture_preview" && t.status === "done")).toBe(true);
  });
});
