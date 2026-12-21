import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument } from "../src/core/dsl/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { canonicalizeDocForDiff, sandboxApplyOps, summarizeNewCheckReport } from "../src/plugins/agent/engine/sandbox-commit";
import { unknownElementKey } from "../src/core/dsl/normalize/element";
import { diffDocuments } from "../src/plugins/_shared/agent-core/diff";
import { resolveHighlightTargetIds } from "../src/plugins/agent/ui/DiffBar";
import { renderInlineMarkdown } from "../src/plugins/agent/ui/MarkdownContent";
import { executeAgentTool, parseOpsArray, waitForDomRender } from "../src/plugins/agent/engine/tools";
import { resolveHtmlAssetsInOps } from "../src/plugins/agent/engine/asset-resolver";
import { SectionStreamScanner, previewStreamedSection } from "../src/plugins/agent/engine/stream-sections";
import { OpStreamScanner, previewStreamedOps } from "../src/plugins/agent/engine/stream-ops";
import { runAgentTurn } from "../src/plugins/agent/engine/agent-loop";
import { streamChatCompletion } from "../src/plugins/agent/transport/adapters";
import { streamSse } from "../src/plugins/agent/transport/sse-client";
import { getStrings } from "../src/plugins/agent/i18n";
import {
  defaultByokConfig,
  listProfiles,
  loadByokConfig,
  loadRunLogById,
  loadRunLogs,
  removeProfileFromConfig,
  saveByokConfig,
  saveRunLog,
  selectActiveProfile,
  setProfileEnabled,
  updateActiveProfile,
  upsertProfileInConfig,
  type ByokConfig
} from "../src/plugins/agent/storage";
import { capToolOutput, CAPTURED_PREVIEW_LABEL } from "../src/plugins/agent/engine/context-window";
import {
  offloadOldestPreviewImages,
  resolveCompactionBudget,
  runCompactionIfNeeded
} from "../src/plugins/agent/engine/compaction";
import { resolveEffectiveContextWindow } from "../src/plugins/agent/transport/models";
import { splitTimelineForDisplay } from "../src/plugins/agent/ui/TurnTimeline";
import { formatNetworkError } from "../src/plugins/agent/transport/cors-guard";
import { lookupSchema } from "../src/plugins/_shared/agent-core/schema-lookup";
import { QUICK_AGENT_PROMPT, TOGGLE_AGENT } from "../src/ui/hooks/shortcuts/view";
import { CLIPBOARD } from "../src/ui/hooks/shortcuts/edit";

let realFetch: typeof globalThis.fetch;

beforeEach(() => {
  realFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function baseDoc(): DesignDocument {
  const doc = createEmptyDocument();
  doc.pages[0].children = [
    {
      id: "good_card",
      type: "frame",
      name: "Good Card",
      x: 0,
      y: 0,
      width: 300,
      height: 200,
      display: "flex",
      "flex-direction": "column",
      padding: 16,
      gap: 8,
      fills: [{ type: "solid", color: "#181818" }],
      children: []
    }
  ];
  return doc;
}

function makeTestHost(doc: DesignDocument): PluginHostContext {
  const docRef = { current: doc };
  return {
    ui: {
      Button: (() => null) as never,
      SegmentedControl: (() => null) as never,
      checkerboardStyle: {},
      injectStyles: () => {}
    },
    docRef,
    primarySelected: null,
    selectedIds: new Set(),
    commitSnapshot: (d) => {
      docRef.current = d;
    },
    beginTransaction: () => ({
      preview: (d) => {
        docRef.current = d;
      },
      commit: (d) => {
        docRef.current = d;
      },
      cancel: () => {}
    }),
    select: () => {},
    focusElements: () => {},
    notify: () => {},
    locale: "en",
    dropTopLeft: () => ({ x: 0, y: 0 })
  };
}

describe("Agent audit fixes regression suite (P0/P1/P2)", () => {
  it("P0 #2: ignores unrelated pre-existing document errors while blocking newly introduced errors", () => {
    const doc = baseDoc();
    doc.pages[0].children.push({
      id: "broken_inst",
      type: "instance",
      name: "Broken Instance",
      x: 400,
      y: 0,
      width: 100,
      height: 100,
      componentId: "missing_master_comp"
    });

    const okEdit = sandboxApplyOps(doc, [{ op: "patch", targetId: "good_card", props: { padding: 24 } }]);
    expect(okEdit.ok).toBe(true);
    expect(okEdit.errors).toEqual([]);

    const badEdit = sandboxApplyOps(doc, [
      {
        op: "insert",
        node: {
          id: "bad_new",
          type: "instance",
          x: 0,
          y: 0,
          width: 80,
          height: 80,
          componentId: "another_missing_comp"
        }
      }
    ]);
    expect(badEdit.ok).toBe(false);
    expect(badEdit.errors.length + badEdit.lossyRepairs.length).toBeGreaterThan(0);
    expect(JSON.stringify(badEdit)).toMatch(/bad_new|another_missing_comp|component/i);
  });

  it("P0 #4 & #5: Gemini merges parallel functionResponses into one user turn and Anthropic sets max_tokens to 256000", async () => {
    let seenGeminiBody: { contents?: Array<{ role: string; parts: Array<Record<string, unknown>> }> } = {};
    let seenAnthropicBody: { max_tokens?: number } = {};

    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      if (target.includes("generativelanguage")) {
        seenGeminiBody = JSON.parse(String(init?.body ?? "{}"));
        return new Response('data: {"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}\n\n', { status: 200 });
      }
      seenAnthropicBody = JSON.parse(String(init?.body ?? "{}"));
      return new Response('event: message_stop\ndata: {"type":"message_stop"}\n\n', { status: 200 });
    }) as typeof fetch;

    await streamChatCompletion(
      {
        provider: "gemini",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        apiKey: "AIza-test",
        model: "gemini-2.5-flash",
        systemPrompt: "sys",
        tools: [],
        messages: [
          { role: "user", content: "hi" },
          {
            role: "assistant",
            content: "",
            toolCalls: [
              { id: "c1", name: "query_nodes", arguments: {} },
              { id: "c2", name: "inspect_node", arguments: { id: "good_card" } }
            ]
          },
          { role: "tool", toolCallId: "c1", name: "query_nodes", content: "{}" },
          { role: "tool", toolCallId: "c2", name: "inspect_node", content: "{}" }
        ]
      },
      () => {}
    );

    expect(seenGeminiBody.contents?.length).toBe(3);
    expect(seenGeminiBody.contents?.[2].role).toBe("user");
    expect(seenGeminiBody.contents?.[2].parts.length).toBe(2);

    await streamChatCompletion(
      {
        provider: "anthropic",
        baseUrl: "https://api.anthropic.com/v1",
        apiKey: "sk-ant-test",
        model: "claude-sonnet-4",
        systemPrompt: "sys",
        tools: [],
        messages: [{ role: "user", content: "build page" }]
      },
      () => {}
    );
    expect(seenAnthropicBody.max_tokens).toBe(256_000);
  });

  it("P0 #5: rejects truncated _raw JSON, empty ops arrays, and single-object ops instead of silent success", async () => {
    let doc = baseDoc();
    let dirty = false;
    const execCtx = {
      host: makeTestHost(doc),
      selectedIds: new Set<string>(),
      getDoc: () => doc,
      setDoc: (next: DesignDocument) => {
        doc = next;
      },
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
      markDirty: () => {
        dirty = true;
      }
    };

    const truncated = await executeAgentTool("apply_ops", { _raw: '{"ops":[{"op":"insert-html"', _parseError: "EOF" }, execCtx);
    expect(truncated.ok).toBe(false);
    expect(truncated.output).toContain("truncatedOrMalformedJson");
    expect(dirty).toBe(false);

    const empty = await executeAgentTool("apply_ops", { ops: [] }, execCtx);
    expect(empty.ok).toBe(false);
    expect(dirty).toBe(false);

    const singleObj = await executeAgentTool("apply_ops", { op: "patch", targetId: "good_card", props: { padding: 20 } }, execCtx);
    expect(singleObj.ok).toBe(false);
    expect(dirty).toBe(false);
  });

  it("P0 #3 & P1 #4: Vision Polish passes initial PNG without redundant recapture and separates multi-round assistant copy", async () => {
    const doc = baseDoc();
    let call = 0;
    let exportCount = 0;
    let sawImageInFirstCall = false;

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { messages: Array<{ content: unknown }> };
      call += 1;
      if (call === 1) {
        sawImageInFirstCall = JSON.stringify(body.messages).includes("data:image/png;base64,POLISH");
        return new Response(
          [
            'data: {"choices":[{"delta":{"content":"Inspecting layout."}}]}\n\n',
            'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"p1","function":{"name":"apply_ops","arguments":"{\\"ops\\":[{\\"op\\":\\"patch\\",\\"targetId\\":\\"good_card\\",\\"props\\":{\\"padding\\":28}}]}"}}]}}]}\n\n',
            "data: [DONE]\n\n"
          ].join(""),
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      return new Response(
        'data: {"choices":[{"delta":{"content":"Tightened @good_card padding."}}]}\n\ndata: [DONE]\n\n',
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    }) as typeof fetch;

    const host = makeTestHost(doc);
    host.exportCanvasPng = async () => {
      exportCount += 1;
      return "data:image/png;base64,EXTRA";
    };

    const cfg: ByokConfig = {
      ...defaultByokConfig(),
      apiKey: "sk-or-test",
      model: "anthropic/claude-sonnet-4",
      modelsCache: [{ id: "anthropic/claude-sonnet-4", label: "Sonnet", vision: true }]
    };

    const res = await runAgentTurn({
      host,
      config: cfg,
      strings: getStrings("en"),
      history: [],
      userPrompt: "Visual polish",
      images: ["data:image/png;base64,POLISH"],
      selectedIds: new Set(["good_card"]),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(sawImageInFirstCall).toBe(true);
    expect(exportCount).toBe(0);
    expect(res.mutated).toBe(true);
    expect(res.assistantText).toBe("Inspecting layout.\n\nTightened @good_card padding.");
  });

  it("P1 #2 & #4: cleans self-closing icon tags, full photo container tags, composite icon shapes, and parentId streaming", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes("lucide.json")) {
        return new Response(
          JSON.stringify({
            prefix: "lucide",
            icons: { calendar: { body: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/>' } }
          }),
          { status: 200 }
        );
      }
      if (u.includes("openverse.org")) {
        return new Response(
          JSON.stringify({ results: [{ id: "9", title: "Studio", url: "https://example.com/a.jpg", width: 800, height: 600 }] }),
          { status: 200 }
        );
      }
      return new Response("nf", { status: 404 });
    }) as typeof fetch;

    const resolved = await resolveHtmlAssetsInOps(baseDoc(), [
      {
        op: "insert-html",
        html: '<span data-fish-icon="lucide:calendar" style="width:20px;color:#E8A33D;" /><div data-fish-photo="warm studio" style="width:300px;height:180px;">Placeholder copy</div>'
      }
    ]);
    const html = String((resolved.ops[0] as { html: string }).html);
    expect(html).not.toContain("/ >");
    expect(html).not.toContain("/>Placeholder");
    expect(html).not.toContain("Placeholder copy");
    expect(html).not.toContain("</div>");
    expect(html).toContain("<svg viewBox=\"0 0 24 24\"");
    expect(html).toContain("<path d=");
    expect(html).toContain("<img data-fish-asset-id=");

    const scanner = new SectionStreamScanner();
    const secs = scanner.feed(
      '{"ops":[{"op":"insert-html","parentId":"good_card","html":"<section data-section=\\"s1\\" style=\\"width:200px;\\"><p style=\\"color:#fff;\\">Inside</p></section>"}]}',
      true
    );
    expect(secs.length).toBe(1);
    expect(scanner.lastParentId).toBe("good_card");
    const prev = previewStreamedSection(baseDoc(), secs[0], scanner.lastParentId);
    expect(prev).not.toBeNull();
    const parentAfter = prev?.doc.pages[0].children.find((e) => e.id === "good_card");
    expect(parentAfter && "children" in parentAfter ? parentAfter.children.length : 0).toBe(1);
  });

  it("P1 #6: ignores Cmd+J and Cmd+K global shortcuts when focus is inside an editable input or textarea", () => {
    const prevDoc = (globalThis as { document?: unknown }).document;
    const fakeInput = { tagName: "TEXTAREA", isContentEditable: false } as unknown as EventTarget;
    (globalThis as { document?: unknown }).document = { activeElement: fakeInput };
    try {
      const ctx = { presentation: null, editingPathId: null, onToggleAgent: () => {}, onQuickAgentPrompt: () => {} } as never;
      const evJ = { target: fakeInput, key: "j", code: "KeyJ", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false } as unknown as KeyboardEvent;
      const evK = { target: fakeInput, key: "k", code: "KeyK", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false } as unknown as KeyboardEvent;
      expect(TOGGLE_AGENT.when(evJ, ctx)).toBe(false);
      expect(QUICK_AGENT_PROMPT.when(evK, ctx)).toBe(false);
    } finally {
      (globalThis as { document?: unknown }).document = prevDoc;
    }
  });

  it("retries transient HTTP 429 in streamSse and succeeds cleanly on subsequent attempt", async () => {
    let attempts = 0;
    globalThis.fetch = (async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response(JSON.stringify({ error: { message: "Too many requests." } }), {
          status: 429,
          headers: { "Retry-After": "0.01" }
        });
      }
      return new Response('data: {"ok":true}\n\ndata: [DONE]\n\n', { status: 200 });
    }) as typeof fetch;

    const events: string[] = [];
    await streamSse("https://api.example.com/v1/chat/completions", { method: "POST" }, (ev) => events.push(ev.data));
    expect(attempts).toBe(2);
    expect(events).toEqual(['{"ok":true}']);
  });

  it("compiles realistic mobile weather-app HTML without false CSS/SVG/pill rejections", () => {
    const doc = createEmptyDocument();
    const res = sandboxApplyOps(doc, [
      { op: "create-token", name: "bg", value: "#0F172A" },
      { op: "create-token", name: "ink", value: "#F8FAFC" },
      {
        op: "insert-html",
        html: `
          <style>
            * { box-sizing: border-box; }
          </style>
          <section data-section="weather" style="width: 402px; height: 874px; padding: 24px; gap: 20px; background: var(--bg);">
            <div style="display: flex; align-items: center; justify-content: space-between;">
              <h1 style="color: var(--ink); font-size: 28px;">Shanghai</h1>
              <span style="padding: 4px 10px; background: rgba(255,255,255,0.16); color: var(--ink); border-radius: 999px; flex-shrink: 0;">AQI 28</span>
            </div>
            <div style="display: flex; align-items: center; gap: 16px; padding: 16px; border-radius: 20px; -webkit-backdrop-filter: blur(16px); background: rgba(255,255,255,0.1); cursor: pointer;">
              <svg viewBox="0 0 24 24" style="display: block; width: 32px; height: 32px; flex-shrink: 0;">
                <circle cx="12" cy="12" r="5" fill="#FBBF24" />
                <line x1="12" y1="2" x2="12" y2="5" stroke="#FBBF24" stroke-width="2" />
              </svg>
              <br />
              <p style="color: var(--ink); font-size: 48px; margin: 0;">24°</p>
            </div>
            <button style="padding: 12px 16px; background: #38BDF8; color: #0F172A; border-radius: 12px; outline: none; transition: opacity 0.2s;">Forecast</button>
          </section>
        `
      }
    ]);
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.lossyRepairs).toEqual([]);
    expect(res.doc.pages[0].children.length).toBe(1);
  });

  it("surfaces all insert-html rejection reasons at once in fallback compiler and exact trace detail", async () => {
    const empty = createEmptyDocument();
    const multiErr = sandboxApplyOps(empty, [
      {
        op: "insert-html",
        html: '<div style="float:left;clip-path:inset(0);width:100px;height:40px;">Hi</div>'
      }
    ]);
    expect(multiErr.ok).toBe(false);
    const errText = JSON.stringify(multiErr);
    expect(errText).toMatch(/float/i);
    expect(errText).toMatch(/clip-path/i);

    let call = 0;
    globalThis.fetch = (async () => {
      call += 1;
      const body =
        call === 1
          ? [
              'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"tc_1","function":{"name":"apply_ops","arguments":"{\\"ops\\":[{\\"op\\":\\"insert-html\\",\\"html\\":\\"<div style=\\\\\\"float:left;width:100px;height:40px;\\\\\\">Hi</div>\\"}]}"}}]}}]}\n\n',
              'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
              "data: [DONE]\n\n"
            ].join("")
          : 'data: {"choices":[{"delta":{"content":"Fixed"}}]}\n\ndata: [DONE]\n\n';
      return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }) as typeof fetch;

    const res = await runAgentTurn({
      host: makeTestHost(empty),
      config: {
        ...defaultByokConfig(),
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-test",
        model: "gpt-4o",
        modelsCache: [{ id: "gpt-4o", label: "gpt-4o", vision: true }]
      },
      strings: getStrings("en"),
      userPrompt: "设计一个天气app",
      selectedIds: new Set(),
      history: [],
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(res.traces[0]?.tool).toBe("apply_ops");
    expect(res.traces[0]?.status).toBe("error");
    expect(res.traces[0]?.detail).toMatch(/float/i);
    expect(res.traces[0]?.detail).not.toBe("sandbox rejected");
  });

  it("treats root/canvas/activePage parentId aliases as top-level insertion and tracks AI calls + tokens", async () => {
    const empty = createEmptyDocument();
    const resRoot = sandboxApplyOps(empty, [
      { op: "insert-html", parentId: "root", html: '<section style="width:390px;height:844px;background:#0F172A;"><p style="color:#fff;">Hi</p></section>' },
      { op: "insert", parentId: empty.pages[0].id, element: { type: "rect", x: 0, y: 0, width: 40, height: 40, fills: ["#fff"] } }
    ]);
    expect(resRoot.ok).toBe(true);
    expect(resRoot.doc.pages[0].children.length).toBe(2);

    let call = 0;
    globalThis.fetch = (async () => {
      call += 1;
      const body =
        call === 1
          ? [
              'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"get_brief","arguments":"{}"}}]}}]}\n\n',
              'data: {"choices":[],"usage":{"prompt_tokens":120,"completion_tokens":30,"total_tokens":150}}\n\n',
              "data: [DONE]\n\n"
            ].join("")
          : [
              'data: {"choices":[{"delta":{"content":"Ready."}}]}\n\n',
              'data: {"choices":[],"usage":{"prompt_tokens":200,"completion_tokens":50,"total_tokens":250}}\n\n',
              "data: [DONE]\n\n"
            ].join("");
      return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }) as typeof fetch;

    const turnRes = await runAgentTurn({
      host: makeTestHost(empty),
      config: {
        ...defaultByokConfig(),
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-test",
        model: "gpt-4o",
        modelsCache: [{ id: "gpt-4o", label: "gpt-4o", vision: true }]
      },
      strings: getStrings("en"),
      userPrompt: "Check brief",
      selectedIds: new Set(),
      history: [],
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(turnRes.usage.calls).toBe(2);
    expect(turnRes.usage.inputTokens).toBe(320);
    expect(turnRes.usage.outputTokens).toBe(80);
    expect(turnRes.usage.totalTokens).toBe(400);
  });

  it("streams native DSL ops incrementally as each op closes, resolves insert-icon/insert-photo, and streams reasoning_content", async () => {
    const scanner = new OpStreamScanner();
    let doc = createEmptyDocument();

    const chunk1 = '{"ops":[{"op":"create-token","name":"bg","value":"#0F172A"},{"op":"insert","element":{"id":"screen_1","type":"frame","name":"Weather / Today","width":390,"height":844,"display":"flex","flex-direction":"column","padding":24,"background":"$bg","children":[]}},{"op":"insert","parentId":"screen_1","element":{"id":"hdr","type":"text","name":"City Title"';
    const ops1 = scanner.feed(chunk1);
    expect(ops1.length).toBe(2);
    const prev1 = previewStreamedOps(doc, ops1);
    expect(prev1).not.toBeNull();
    doc = prev1!.doc;
    expect(doc.pages[0].children[0]?.name).toBe("Weather / Today");

    const chunk2 = chunk1 + ',"content":"Shanghai","font-size":28,"color":"#F8FAFC"}}]}';
    const ops2 = scanner.feed(chunk2);
    expect(ops2.length).toBe(1);
    const prev2 = previewStreamedOps(doc, ops2);
    expect(prev2).not.toBeNull();
    const screen = prev2!.doc.pages[0].children[0];
    expect(screen && "children" in screen ? screen.children[0]?.name : "").toBe("City Title");

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes("lucide.json")) {
        return new Response(
          JSON.stringify({ prefix: "lucide", icons: { sun: { body: '<circle cx="12" cy="12" r="4"/>' } } }),
          { status: 200 }
        );
      }
      if (u.includes("openverse.org")) {
        return new Response(
          JSON.stringify({ results: [{ id: "w1", title: "Sunset", url: "https://example.com/sun.jpg", width: 800, height: 600 }] }),
          { status: 200 }
        );
      }
      return new Response(
        [
          'data: {"choices":[{"delta":{"reasoning_content":"Planning weather screens..."}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"Ready."}}]}\n\n',
          "data: [DONE]\n\n"
        ].join(""),
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    }) as typeof fetch;

    const resolved = await resolveHtmlAssetsInOps(doc, [
      { op: "insert-icon", parentId: "screen_1", id: "ic_sun", name: "Sun Icon", icon: "lucide:sun", size: 32, color: "#FBBF24" },
      { op: "insert-photo", parentId: "screen_1", id: "bg_sky", name: "Sky Photo", query: "sunset sky", width: 342, height: 180, borderRadius: 16 }
    ]);
    expect(resolved.resolvedIcons).toBe(1);
    expect(resolved.resolvedPhotos).toBe(1);
    const applied = sandboxApplyOps(resolved.doc, resolved.ops);
    expect(applied.ok).toBe(true);
    const screenAfter = applied.doc.pages[0].children[0];
    expect(screenAfter && "children" in screenAfter ? screenAfter.children.map((c) => c.name) : []).toEqual(["Sun Icon", "Sky Photo"]);

    let thoughts = "";
    const streamRes = await streamChatCompletion(
      {
        provider: "custom",
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-test",
        model: "deepseek-ai/DeepSeek-V4.1-Flash",
        systemPrompt: "sys",
        messages: [{ role: "user", content: "hi" }],
        tools: []
      },
      () => {},
      undefined,
      (delta) => {
        thoughts += delta;
      }
    );
    expect(thoughts).toBe("Planning weather screens...");
    expect(streamRes.text).toBe("Ready.");
  });

  it("stops on repeated identical error doom loop while committing earlier succeeded ops", async () => {
    const doc = baseDoc();
    let call = 0;
    globalThis.fetch = (async () => {
      call += 1;
      if (call === 1) {
        return new Response(
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"apply_ops","arguments":"{\\"ops\\":[{\\"op\\":\\"patch\\",\\"targetId\\":\\"good_card\\",\\"props\\":{\\"padding\\":28}}]}"}}]}}]}\n\ndata: [DONE]\n\n',
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      return new Response(
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c_bad","function":{"name":"apply_ops","arguments":"{\\"ops\\":[{\\"op\\":\\"patch\\",\\"targetId\\":\\"missing_id\\",\\"props\\":{\\"padding\\":10}}]}"}}]}}]}\n\ndata: [DONE]\n\n',
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    }) as typeof fetch;

    const host = makeTestHost(doc);
    const res = await runAgentTurn({
      host,
      config: {
        ...defaultByokConfig(),
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-test",
        model: "gpt-4o",
        modelsCache: [{ id: "gpt-4o", label: "gpt-4o", vision: true }]
      },
      strings: getStrings("en"),
      userPrompt: "Edit card",
      selectedIds: new Set(),
      history: [],
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(res.mutated).toBe(true);
    expect(res.error).toBe(getStrings("en").repeatedErrorStopped);
    expect(call).toBe(4);
  });

  it("reads dsl.md sections via schema_lookup, converts rgba tokens to 8-digit hex, compacts inspect_node, and keeps preview history append-only for prefix caching", async () => {
    const doc = baseDoc();
    doc.pages[0].children[0] = {
      ...(doc.pages[0].children[0] as Extract<DesignDocument["pages"][0]["children"][0], { type: "frame" }>),
      children: [
        {
          id: "deep_child",
          type: "frame",
          name: "Inner Group",
          x: 0,
          y: 0,
          width: 200,
          height: 80,
          children: [
            {
              id: "huge_path",
              type: "path",
              name: "Complex Vector",
              x: 0,
              y: 0,
              width: 24,
              height: 24,
              d: "M0 0 " + "L10 10 ".repeat(80),
              fills: [{ type: "solid", color: "#ffffff" }]
            }
          ]
        }
      ]
    };

    const execCtx = {
      host: makeTestHost(doc),
      selectedIds: new Set<string>(),
      getDoc: () => doc,
      setDoc: () => {},
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
      markDirty: () => {}
    };

    const guide = await executeAgentTool("schema_lookup", { topic: "paint" }, execCtx);
    expect(guide.ok).toBe(true);
    expect(guide.output).toContain("Paints, Strokes & Fills");

    const batchLookup = await executeAgentTool("schema_lookup", { queries: ["patch", "sizing"] }, execCtx);
    expect(batchLookup.ok).toBe(true);
    expect(batchLookup.output).toContain('"results"');

    const rgbaRes = sandboxApplyOps(doc, [
      { op: "create-token", name: "ink-2", value: "rgba(255,255,255,0.72)" },
      { op: "remove", id: "deep_child" }
    ]);
    expect(rgbaRes.ok).toBe(true);
    const ink2 = rgbaRes.doc.tokens?.find((t) => t.name === "ink-2");
    expect(ink2 && ink2.type === "color" ? ink2.value : "").toBe("#ffffffb8");

    const inspected = await executeAgentTool("inspect_node", { id: "good_card", format: "json" }, execCtx);
    expect(inspected.ok).toBe(true);
    expect(inspected.output).not.toContain("huge_path");
    expect(inspected.output).toContain("deep_child");

    const inspectedPath = await executeAgentTool("inspect_node", { id: "huge_path", format: "json" }, execCtx);
    expect(inspectedPath.ok).toBe(true);
    expect(inspectedPath.output).toContain("chars)");

    let call = 0;
    let thirdCallImageCount = -1;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { messages: Array<{ content: unknown }> };
      call += 1;
      const editedShot = (frameId: string, toolId: string): Response => {
        const content = `\`\`\`fish\n#${frameId} frame "Shot" { width: 20px; height: 20px; background: #FF0000; }\n\`\`\``;
        return new Response(
          [
            `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: toolId, function: { name: "capture_preview", arguments: "{}" } }] } }] })}\n\n`,
            "data: [DONE]\n\n"
          ].join(""),
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      };
      if (call === 1) return editedShot("shot1", "p1");
      if (call === 2) return editedShot("shot2", "p2");
      thirdCallImageCount = (JSON.stringify(payload.messages).match(/data:image\/png;base64/g) ?? []).length;
      return new Response(
        'data: {"choices":[{"delta":{"content":"Done."}}]}\n\ndata: [DONE]\n\n',
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    }) as typeof fetch;

    const host = makeTestHost(doc);
    let shotNum = 0;
    host.exportCanvasPng = async () => `data:image/png;base64,SHOT${++shotNum}`;
    await runAgentTurn({
      host,
      config: {
        ...defaultByokConfig(),
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-test",
        model: "gpt-4o",
        modelsCache: [{ id: "gpt-4o", label: "gpt-4o", vision: true }]
      },
      strings: getStrings("en"),
      userPrompt: "Inspect twice",
      selectedIds: new Set(),
      history: [],
      signal: new AbortController().signal,
      onUpdate: () => {}
    });
    expect(thirdCallImageCount).toBe(2);
  });

  it("preserves full thinking history, records structured work logs, and matches multi-word schema_lookup queries", async () => {
    const multi = lookupSchema("position absolute flow auto-layout");
    expect(multi.properties.length).toBeGreaterThan(0);
    expect(multi.properties.some((p) => p.key === "position")).toBe(true);
    expect(Object.keys(multi.snippets).length).toBeGreaterThan(0);

    const doc = baseDoc();
    let call = 0;
    globalThis.fetch = (async () => {
      call += 1;
      if (call === 1) {
        return new Response(
          [
            'data: {"choices":[{"delta":{"reasoning_content":"First I will inspect the card."}}]}\n\n',
            'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"t1","function":{"name":"inspect_node","arguments":"{\\"id\\":\\"good_card\\"}"}}]}}]}\n\n',
            "data: [DONE]\n\n"
          ].join(""),
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      return new Response(
        [
          'data: {"choices":[{"delta":{"reasoning_content":"Card looks good, replying concisely."}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"Inspected @good_card."}}]}\n\n',
          "data: [DONE]\n\n"
        ].join(""),
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    }) as typeof fetch;

    const res = await runAgentTurn({
      host: makeTestHost(doc),
      config: {
        ...defaultByokConfig(),
        provider: "custom",
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-test",
        model: "deepseek-ai/DeepSeek-V4.1-Flash",
        modelsCache: [{ id: "deepseek-ai/DeepSeek-V4.1-Flash", label: "DeepSeek", vision: true }]
      },
      strings: getStrings("en"),
      fileId: "file_log_test",
      userPrompt: "Inspect the card",
      selectedIds: new Set(["good_card"]),
      history: [],
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(res.thinking).toContain("First I will inspect the card.");
    expect(res.thinking).toContain("Card looks good, replying concisely.");
    expect(res.timeline.map((i) => `${i.kind}:${i.round}`)).toEqual([
      "thinking:1",
      "tool:1",
      "thinking:2",
      "text:2"
    ]);
    expect(res.runLog.rounds.length).toBe(2);
    expect(res.runLog.rounds[0]?.thinking).toBe("First I will inspect the card.");
    expect(res.runLog.rounds[0]?.toolCalls[0]?.tool).toBe("inspect_node");
    expect(res.runLog.rounds[0]?.toolCalls[0]?.ok).toBe(true);

    await saveRunLog(res.runLog);
    const loaded = await loadRunLogById(res.runLog.id);
    expect(loaded?.id).toBe(res.runLog.id);
    const byFile = await loadRunLogs("file_log_test");
    expect(byFile.some((l) => l.id === res.runLog.id)).toBe(true);
  });

  it("relayouts auto-layout fill/fit-content children in sandboxApplyOps, guards partial streamed text, preserves schema_lookup, and avoids false CORS classification", () => {
    const empty = createEmptyDocument();
    const res = sandboxApplyOps(empty, [
      {
        op: "insert",
        element: {
          id: "screen_1",
          type: "frame",
          name: "Weather Today",
          x: 0,
          y: 0,
          width: 390,
          height: 844,
          display: "flex",
          "flex-direction": "column",
          padding: 20,
          gap: 12,
          children: [
            {
              id: "hdr_card",
              type: "frame",
              name: "Header Card",
              display: "flex",
              "flex-direction": "column",
              padding: 16,
              gap: 8,
              sizing: { width: "fill", height: "fit-content" },
              children: [
                {
                  id: "city_txt",
                  type: "text",
                  name: "City",
                  content: "Shanghai",
                  "font-size": 28,
                  color: "#FFFFFF"
                }
              ]
            }
          ]
        }
      }
    ]);
    expect(res.ok).toBe(true);
    const screen = res.doc.pages[0].children[0];
    const hdr = screen && "children" in screen ? screen.children[0] : undefined;
    expect(hdr?.width).toBe(350);
    expect(hdr?.height).toBeGreaterThan(30);

    const streamed = previewStreamedOps(empty, [
      {
        op: "insert",
        element: {
          id: "partial_text",
          type: "text",
          name: "Partial",
          content: "24°"
        }
      }
    ]);
    expect(streamed).not.toBeNull();
    expect(streamed?.doc.pages[0].children[0]?.id).toBe("partial_text");

    const jsErr = formatNetworkError(new TypeError("Cannot read properties of undefined (reading 'fontSize')"), getStrings("en"));
    expect(jsErr).toContain("fontSize");
    expect(jsErr).not.toContain("CORS");

    const cfgAuto: ByokConfig = {
      ...defaultByokConfig(),
      provider: "gemini",
      model: "gemini-4-hydrogen",
      modelsCache: [{ id: "gemini-4-hydrogen", label: "Gemini 4", vision: true, contextWindow: 1_000_000 }]
    };
    expect(resolveEffectiveContextWindow(cfgAuto)).toBe(1_000_000);
    expect(resolveEffectiveContextWindow({ ...cfgAuto, contextWindowOverride: 300_000 })).toBe(300_000);
    expect(resolveCompactionBudget(1_000_000).thresholdTokens).toBe(800_000);

    const imgMsgs = Array.from({ length: 7 }, (_, i) => ({
      role: "user" as const,
      content: CAPTURED_PREVIEW_LABEL,
      images: [`data:image/png;base64,IMG${i}`]
    }));
    expect(offloadOldestPreviewImages(imgMsgs, 2)).toBe(true);
    expect(imgMsgs.filter((m) => Boolean(m.images?.length)).length).toBe(5);
  });

  it("stays append-only below 80% context window and replays identical system+tools+prefix for Stage-2 KV-cache compaction", async () => {
    const cfg: ByokConfig = {
      ...defaultByokConfig(),
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-test",
      model: "gpt-4o",
      modelsCache: [{ id: "gpt-4o", label: "gpt-4o", vision: true, contextWindow: 128_000 }]
    };
    const tools = [{ name: "apply_ops", description: "ops", parameters: { type: "object" } }];
    const msgs: Array<
      | { role: "user"; content: string; images?: string[] }
      | { role: "assistant"; content: string; toolCalls?: Array<{ id: string; name: string; arguments: Record<string, unknown> }> }
      | { role: "tool"; toolCallId: string; name: string; content: string }
    > = [
      { role: "user", content: "Build weather app" },
      { role: "assistant", content: "", toolCalls: [{ id: "c0", name: "schema_lookup", arguments: { topic: "paint" } }] },
      { role: "tool", toolCallId: "c0", name: "schema_lookup", content: "Paints, Strokes & Fills guide text" },
      ...Array.from({ length: 8 }, (_, i) => [
        { role: "assistant" as const, content: "", toolCalls: [{ id: `c${i + 1}`, name: "inspect_node", arguments: { id: `n${i}` } }] },
        { role: "tool" as const, toolCallId: `c${i + 1}`, name: "inspect_node", content: `{"ok":true,"id":"n${i}","payload":"${"x".repeat(400)}"}` }
      ]).flat()
    ];

    const noop = await runCompactionIfNeeded({
      messages: msgs,
      config: cfg,
      systemPrompt: "SYS_EXACT",
      tools,
      contextWindow: 128_000,
      anchor: { inputTokens: 20_000, estimatedTokens: 2000 }
    });
    expect(noop.stage).toBe("none");
    expect(msgs[4].content).not.toContain("compacted");

    let seenSummaryPayload: { messages?: Array<{ role: string; content: unknown }>; tools?: unknown[] } | undefined;
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      seenSummaryPayload = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        'data: {"choices":[{"delta":{"content":"Checkpoint: weather app in progress."}}]}\n\ndata: [DONE]\n\n',
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    }) as typeof fetch;

    const summarized = await runCompactionIfNeeded({
      messages: msgs,
      config: cfg,
      systemPrompt: "SYS_EXACT",
      tools,
      contextWindow: 128_000,
      anchor: { inputTokens: 110_000, estimatedTokens: 2000 }
    });
    expect(summarized.stage).toBe("summary");
    expect(seenSummaryPayload?.messages?.[0]).toEqual({ role: "system", content: "SYS_EXACT" });
    expect(seenSummaryPayload?.tools?.length).toBe(1);
    const lastSent = seenSummaryPayload?.messages?.[seenSummaryPayload.messages.length - 1];
    expect(lastSent?.role).toBe("user");
    expect(String(lastSent?.content)).toContain("CONTEXT CHECKPOINT COMPACTION");
    expect(msgs[0].role).toBe("user");
    expect(msgs[0].content).toContain("<context_checkpoint>");
    expect(msgs[0].content).toContain("Checkpoint: weather app in progress.");
    expect(msgs.length).toBeLessThan(19);
  });

  it("requests Gemini includeThoughts, keeps full 19k schema_lookup output, avoids duplicate auto check_design, and keeps final reply outside timeline", async () => {
    const longGuide = "L".repeat(19000);
    expect(capToolOutput(longGuide, "schema_lookup")).toBe(longGuide);
    expect(capToolOutput(longGuide, "inspect_node")).toContain("truncated");

    let seenGeminiGenCfg: Record<string, unknown> | undefined;
    let capturedThought = "";
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as { generationConfig?: Record<string, unknown> };
      seenGeminiGenCfg = parsed.generationConfig;
      return new Response(
        [
          'data: {"candidates":[{"content":{"parts":[{"text":"Planning layout...","thought":true}]}}]}\n\n',
          'data: {"candidates":[{"content":{"parts":[{"text":"Done."}]}}]}\n\n'
        ].join(""),
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    }) as typeof fetch;

    await streamChatCompletion(
      {
        provider: "gemini",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        apiKey: "AIza-test",
        model: "gemini-4-hydrogen",
        systemPrompt: "sys",
        tools: [],
        messages: [{ role: "user", content: "hi" }]
      },
      () => {},
      undefined,
      (d) => {
        capturedThought += d;
      }
    );
    expect(seenGeminiGenCfg?.thinkingConfig).toEqual({ includeThoughts: true });
    expect(capturedThought).toBe("Planning layout...");

    const doc = baseDoc();
    let checkLiveCalls = 0;
    const host = makeTestHost(doc);
    host.checkLive = async () => {
      checkLiveCalls += 1;
      return { ok: true, counts: { error: 0, warning: 0, info: 0 }, findings: [] } as never;
    };

    let turnCall = 0;
    globalThis.fetch = (async () => {
      turnCall += 1;
      if (turnCall === 1) {
        return new Response(
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"apply_ops","arguments":"{\\"ops\\":[{\\"op\\":\\"patch\\",\\"targetId\\":\\"good_card\\",\\"props\\":{\\"padding\\":20}}]}"}}]}}]}\n\ndata: [DONE]\n\n',
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      if (turnCall === 2) {
        return new Response(
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c2","function":{"name":"check_design","arguments":"{\\"geometry\\":true,\\"ink\\":true}"}}]}}]}\n\ndata: [DONE]\n\n',
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      return new Response(
        'data: {"choices":[{"delta":{"content":"### 完成\\n- 已更新 @good_card"}}]}\n\ndata: [DONE]\n\n',
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    }) as typeof fetch;

    const res = await runAgentTurn({
      host,
      config: {
        ...defaultByokConfig(),
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-test",
        model: "gpt-4o",
        modelsCache: [{ id: "gpt-4o", label: "gpt-4o", vision: true }]
      },
      strings: getStrings("en"),
      userPrompt: "Update card",
      selectedIds: new Set(["good_card"]),
      history: [],
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(checkLiveCalls).toBe(1);
    expect(res.timeline[res.timeline.length - 1]?.kind).toBe("text");
    const split = splitTimelineForDisplay(res.timeline, false);
    expect(split.finalText).toContain("### 完成");
    expect(split.activity.every((i) => i.kind !== "text")).toBe(true);

    const legacySplit = splitTimelineForDisplay(
      [
        { id: "t1", kind: "tool", round: 1, step: { id: "s1", tool: "apply_ops", status: "done" } },
        { id: "tx", kind: "text", round: 2, text: "已为你设计完成" },
        { id: "t2", kind: "tool", round: 2, step: { id: "s2", tool: "check_design", status: "done" } }
      ],
      false
    );
    expect(legacySplit.finalText).toBe("已为你设计完成");
    expect(legacySplit.activity.map((i) => i.id)).toEqual(["t1", "t2"]);

    const liveNextRoundSplit = splitTimelineForDisplay(
      [
        { id: "tx2", kind: "text", round: 2, text: "新页面已添加完成" },
        { id: "tc2", kind: "tool", round: 2, step: { id: "s2", tool: "check_design", status: "error" } },
        { id: "th3", kind: "thinking", round: 3, text: "Fixing errors" }
      ],
      true,
      true
    );
    expect(liveNextRoundSplit.finalText).toBe("");
    expect(liveNextRoundSplit.activity.map((i) => i.id)).toEqual(["tx2", "tc2"]);
  });

  it("auto-recovers when Gemini ends with MALFORMED_FUNCTION_CALL (thought-only empty output) and records finishReason", async () => {
    let call = 0;
    globalThis.fetch = (async () => {
      call += 1;
      if (call === 1) {
        return new Response(
          'data: {"candidates":[{"content":{"parts":[{"text":"**Planning**","thought":true}]},"finishReason":"MALFORMED_FUNCTION_CALL"}]}\n\n',
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      return new Response(
        'data: {"candidates":[{"content":{"parts":[{"text":"Recovered cleanly."}]},"finishReason":"STOP"}]}\n\n',
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    }) as typeof fetch;

    const res = await runAgentTurn({
      host: makeTestHost(baseDoc()),
      config: {
        ...defaultByokConfig(),
        provider: "gemini",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        apiKey: "AIza-test",
        model: "gemini-4-hydrogen",
        modelsCache: [{ id: "gemini-4-hydrogen", label: "Gemini 4", vision: true }]
      },
      strings: getStrings("en"),
      userPrompt: "Design weather app",
      selectedIds: new Set(),
      history: [],
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(call).toBe(2);
    expect(res.error).toBeUndefined();
    expect(res.assistantText).toBe("Recovered cleanly.");
    expect(res.runLog.rounds[0]?.finishReason).toBe("MALFORMED_FUNCTION_CALL");

    const clipErr = sandboxApplyOps(baseDoc(), [
      {
        op: "insert",
        element: {
          id: "clip_box",
          type: "frame",
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          clipsContent: true,
          children: []
        }
      }
    ]);
    expect(clipErr.ok).toBe(false);
    expect(clipErr.errors[0]?.message).toContain('overflow: "hidden"');

    const prevWin = (globalThis as { window?: unknown }).window;
    const copyEv = { key: "c", code: "KeyC", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false } as unknown as KeyboardEvent;
    try {
      (globalThis as { window?: unknown }).window = { getSelection: () => ({ isCollapsed: false, toString: () => "copied chat text" }) };
      expect(CLIPBOARD.when(copyEv, {} as never)).toBe(false);
      (globalThis as { window?: unknown }).window = { getSelection: () => ({ isCollapsed: true, toString: () => "" }) };
      expect(CLIPBOARD.when(copyEv, {} as never)).toBe(true);
    } finally {
      (globalThis as { window?: unknown }).window = prevWin;
    }
  });

  it("omits max_tokens on non-Anthropic providers and discards length-truncated tool calls cleanly", async () => {
    const bodies: Record<string, Record<string, unknown>> = {};
    let call = 0;
    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      if (target.includes("openrouter")) {
        call += 1;
        bodies[`openrouter_${call}`] = parsed;
        if (call === 1) {
          return new Response(
            [
              'data: {"choices":[{"delta":{"reasoning":"thinking long...","tool_calls":[{"index":0,"id":"tc_1","function":{"name":"apply_ops","arguments":""}}]}}]}',
              'data: {"choices":[{"delta":{},"finish_reason":"length"}]}',
              "data: [DONE]"
            ].join("\n\n") + "\n\n",
            { status: 200, headers: { "Content-Type": "text/event-stream" } }
          );
        }
        return new Response(
          [
            'data: {"choices":[{"delta":{"content":"Split into smaller batch and done."},"finish_reason":"stop"}]}',
            "data: [DONE]"
          ].join("\n\n") + "\n\n",
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      if (target.includes("openai")) {
        bodies.openai = parsed;
        return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { status: 200 });
      }
      if (target.includes("anthropic")) {
        bodies.anthropic = parsed;
        return new Response(
          [
            'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"tu_1","name":"apply_ops"}}',
            'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"ops\\":["}}',
            'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"max_tokens"}}',
            'event: message_stop\ndata: {"type":"message_stop"}'
          ].join("\n\n") + "\n\n",
          { status: 200 }
        );
      }
      bodies.gemini = parsed;
      return new Response(
        'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"apply_ops","args":{}}}]},"finishReason":"MAX_TOKENS"}]}\n\n',
        { status: 200 }
      );
    }) as typeof fetch;

    const turnRes = await runAgentTurn({
      host: makeTestHost(baseDoc()),
      config: {
        ...defaultByokConfig(),
        provider: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        apiKey: "sk-or-test",
        model: "deepseek/deepseek-flash-latest",
        modelsCache: [{ id: "deepseek/deepseek-flash-latest", label: "DeepSeek", vision: true }]
      },
      strings: getStrings("en"),
      userPrompt: "Design weather app",
      selectedIds: new Set(),
      history: [],
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(call).toBe(2);
    expect(bodies.openrouter_1.max_tokens).toBeUndefined();
    expect(bodies.openrouter_1.max_completion_tokens).toBeUndefined();
    expect(turnRes.traces.length).toBe(0);
    expect(turnRes.runLog.rounds[0]?.finishReason).toBe("length");
    expect(turnRes.runLog.rounds[0]?.toolCalls.length).toBe(0);
    expect(turnRes.assistantText).toContain("Split into smaller batch");
    const retryMsgs = bodies.openrouter_2.messages as Array<{ role: string; content: string }>;
    expect(retryMsgs[retryMsgs.length - 1]?.content).toContain("apply_ops");
    expect(retryMsgs[retryMsgs.length - 1]?.content).toContain("discarded without executing");

    await streamChatCompletion(
      {
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-test",
        model: "gpt-4.1",
        systemPrompt: "sys",
        tools: [],
        messages: [{ role: "user", content: "hi" }]
      },
      () => {}
    );
    expect(bodies.openai.max_tokens).toBeUndefined();
    expect(bodies.openai.max_completion_tokens).toBeUndefined();

    const anthRes = await streamChatCompletion(
      {
        provider: "anthropic",
        baseUrl: "https://api.anthropic.com/v1",
        apiKey: "sk-ant-test",
        model: "claude-sonnet-4",
        systemPrompt: "sys",
        tools: [],
        messages: [{ role: "user", content: "hi" }]
      },
      () => {}
    );
    expect(bodies.anthropic.max_tokens).toBe(256_000);
    expect(anthRes.toolCalls).toEqual([]);
    expect(anthRes.truncatedToolCalls).toEqual(["apply_ops"]);

    const gemRes = await streamChatCompletion(
      {
        provider: "gemini",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        apiKey: "AIza-test",
        model: "gemini-2.5-flash",
        systemPrompt: "sys",
        tools: [],
        messages: [{ role: "user", content: "hi" }]
      },
      () => {}
    );
    expect((bodies.gemini.generationConfig as { maxOutputTokens?: number } | undefined)?.maxOutputTokens).toBeUndefined();
    expect(gemRes.toolCalls).toEqual([]);
    expect(gemRes.truncatedToolCalls).toEqual(["apply_ops"]);
  });

  it("adaptively retries OpenRouter 402 with affordable max_tokens (carrying cap across rounds) and Anthropic 400 with model ceiling", async () => {
    const orMaxTokens: Array<number | undefined> = [];
    let orCalls = 0;
    const anthMaxTokens: Array<number | undefined> = [];
    let anthCalls = 0;

    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      const body = JSON.parse(String(init?.body ?? "{}")) as { max_tokens?: number };
      if (target.includes("openrouter")) {
        orCalls += 1;
        orMaxTokens.push(body.max_tokens);
        if (orCalls === 1) {
          return new Response(
            JSON.stringify({
              error: {
                message:
                  "This request requires more credits, or fewer max_tokens. You requested up to 131072 tokens, but can only afford 22823."
              }
            }),
            { status: 402 }
          );
        }
        if (orCalls === 2) {
          return new Response(
            [
              'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"tc_1","function":{"name":"get_brief","arguments":"{}"}}]}}]}',
              'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}',
              "data: [DONE]"
            ].join("\n\n") + "\n\n",
            { status: 200, headers: { "Content-Type": "text/event-stream" } }
          );
        }
        return new Response(
          'data: {"choices":[{"delta":{"content":"All good on round 2."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      anthCalls += 1;
      anthMaxTokens.push(body.max_tokens);
      if (anthCalls === 1) {
        return new Response(
          JSON.stringify({
            error: {
              message: "max_tokens: 256000 > 64000, which is the maximum allowed number of output tokens for claude-cap-test"
            }
          }),
          { status: 400 }
        );
      }
      return new Response('event: message_stop\ndata: {"type":"message_stop"}\n\n', { status: 200 });
    }) as typeof fetch;

    const turnRes = await runAgentTurn({
      host: makeTestHost(baseDoc()),
      config: {
        ...defaultByokConfig(),
        provider: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        apiKey: "sk-or-test",
        model: "deepseek/deepseek-flash-latest",
        modelsCache: [{ id: "deepseek/deepseek-flash-latest", label: "DeepSeek", vision: true }]
      },
      strings: getStrings("en"),
      userPrompt: "Inspect brief",
      selectedIds: new Set(),
      history: [],
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(turnRes.error).toBeUndefined();
    expect(turnRes.assistantText).toBe("All good on round 2.");
    expect(orMaxTokens).toEqual([undefined, 21681, 21681]);

    await streamChatCompletion(
      {
        provider: "anthropic",
        baseUrl: "https://api.anthropic.com/v1",
        apiKey: "sk-ant-test",
        model: "claude-cap-test",
        systemPrompt: "sys",
        tools: [],
        messages: [{ role: "user", content: "hi" }]
      },
      () => {}
    );
    await streamChatCompletion(
      {
        provider: "anthropic",
        baseUrl: "https://api.anthropic.com/v1",
        apiKey: "sk-ant-test",
        model: "claude-cap-test",
        systemPrompt: "sys",
        tools: [],
        messages: [{ role: "user", content: "hi again" }]
      },
      () => {}
    );
    expect(anthMaxTokens).toEqual([256_000, 64_000, 64_000]);

    let lowCreditCalls = 0;
    globalThis.fetch = (async () => {
      lowCreditCalls += 1;
      return new Response(
        JSON.stringify({
          error: {
            message: "This request requires more credits, or fewer max_tokens. You requested up to 131072 tokens, but can only afford 120."
          }
        }),
        { status: 402 }
      );
    }) as typeof fetch;

    await expect(
      streamChatCompletion(
        {
          provider: "openrouter",
          baseUrl: "https://openrouter.ai/api/v1",
          apiKey: "sk-or-test",
          model: "deepseek/deepseek-flash-latest",
          systemPrompt: "sys",
          tools: [],
          messages: [{ role: "user", content: "hi" }]
        },
        () => {}
      )
    ).rejects.toThrow(/can only afford 120/);
    expect(lowCreditCalls).toBe(1);
  });

  it("parses stringified ops arrays, reports missing element.type on insert, resolves waitForDomRender on suspended rAF, and ignores untouched baseline errors in auto check", async () => {
    const parsedOk = parseOpsArray(JSON.stringify([{ op: "patch", targetId: "good_card", props: { padding: 12 } }]));
    expect(parsedOk.ok).toBe(true);

    const parsedBadStr = parseOpsArray("[{broken");
    expect(parsedBadStr.ok).toBe(false);
    if (!parsedBadStr.ok) {
      expect(parsedBadStr.error).toContain("invalid JSON string");
    }

    const doc = baseDoc();
    let currentDoc = doc;
    const execCtx = {
      host: makeTestHost(doc),
      selectedIds: new Set<string>(),
      getDoc: () => currentDoc,
      setDoc: (next: DesignDocument) => {
        currentDoc = next;
      },
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
      markDirty: () => {}
    };

    const strRes = await executeAgentTool(
      "apply_ops",
      { ops: JSON.stringify([{ op: "patch", targetId: "good_card", props: { padding: 24 } }]) },
      execCtx
    );
    expect(strRes.ok).toBe(true);

    const inferredTypeRes = await executeAgentTool(
      "apply_ops",
      { ops: [{ op: "insert", parentId: "good_card", element: { id: "inferred_text", content: "Hi", fontSize: 16 } }] },
      execCtx
    );
    expect(inferredTypeRes.ok).toBe(true);

    const missingTypeRes = await executeAgentTool(
      "apply_ops",
      { ops: [{ op: "insert", parentId: "good_card", element: { id: "no_type", width: 100, height: 20 } }] },
      execCtx
    );
    expect(missingTypeRes.ok).toBe(false);
    expect(missingTypeRes.output).toContain("element.type");

    const origRaf = (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
    (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = () => 1;
    try {
      const t0 = Date.now();
      await waitForDomRender(20);
      expect(Date.now() - t0).toBeLessThan(200);
    } finally {
      (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = origRaf;
    }

    const baselineDoc = createEmptyDocument();
    baselineDoc.pages[0].children = [
      {
        id: "old_inst",
        type: "instance",
        name: "Old Broken",
        componentId: "missing_comp",
        x: 0,
        y: 0,
        width: 100,
        height: 40
      } as never
    ];
    const autoSummary = summarizeNewCheckReport(
      baselineDoc,
      {
        ok: false,
        counts: { error: 1, warning: 0, info: 0 },
        repairs: [],
        lossyRepairs: 0,
        failReason: "1 error",
        findings: [
          {
            source: "validate",
            level: "error",
            elementId: "old_inst",
            message:
              'Instance "Old Broken" points at component "missing_comp", which is not in this document — it renders as an empty placeholder until it is repointed or deleted'
          }
        ]
      },
      new Set(["new_screen"])
    );
    expect(autoSummary.errorCount).toBe(0);
    expect(autoSummary.ok).toBe(true);

    const touchedSummary = summarizeNewCheckReport(
      baselineDoc,
      {
        ok: false,
        counts: { error: 1, warning: 0, info: 0 },
        repairs: [],
        lossyRepairs: 0,
        failReason: "1 error",
        findings: [
          {
            source: "validate",
            level: "error",
            elementId: "old_inst",
            message:
              'Instance "Old Broken" points at component "missing_comp", which is not in this document — it renders as an empty placeholder until it is repointed or deleted'
          }
        ]
      },
      new Set(["old_inst"])
    );
    expect(touchedSummary.errorCount).toBe(1);
    expect(touchedSummary.ok).toBe(false);
  });

  it("keeps canvas viewport fixed during AI streaming, recovers from tool throws with op localization, supports inspect_node depth, and adapts capture_preview scale", async () => {
    const doc = baseDoc();
    doc.pages[0].children.push({
      id: "tall_screen",
      type: "frame",
      name: "Tall Screen",
      x: 400,
      y: 0,
      width: 390,
      height: 844,
      children: [
        {
          id: "nested_label",
          type: "text",
          name: "Nested Label",
          x: 20,
          y: 20,
          width: 120,
          height: 24,
          content: "Hello",
          style: { fontFamily: "Inter", fontSize: 16 }
        } as never
      ]
    });

    const shallowRes = await executeAgentTool("inspect_node", { id: "tall_screen", format: "json" }, {
      host: makeTestHost(doc),
      selectedIds: new Set(),
      getDoc: () => doc,
      setDoc: () => {},
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
      markDirty: () => {}
    });
    expect(shallowRes.ok).toBe(true);
    const shallowJson = JSON.parse(shallowRes.output) as { css: { children: Array<Record<string, unknown>> } };
    expect(shallowJson.css.children[0].content).toBeUndefined();

    const deepRes = await executeAgentTool("inspect_node", { id: "tall_screen", depth: 2, format: "json" }, {
      host: makeTestHost(doc),
      selectedIds: new Set(),
      getDoc: () => doc,
      setDoc: () => {},
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
      markDirty: () => {}
    });
    expect(deepRes.ok).toBe(true);
    const deepJson = JSON.parse(deepRes.output) as { css: { children: Array<Record<string, unknown>> } };
    expect(deepJson.css.children[0].content).toBe("Hello");

    const seenScales: Array<number | undefined> = [];
    const previewHost = makeTestHost(doc);
    previewHost.exportCanvasPng = async (opts) => {
      seenScales.push(opts?.scale);
      return "data:image/png;base64,OK";
    };
    await executeAgentTool("capture_preview", { elementId: "tall_screen" }, {
      host: previewHost,
      selectedIds: new Set(),
      getDoc: () => doc,
      setDoc: () => {},
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
      markDirty: () => {}
    });
    expect(seenScales[0]).toBe(1);

    doc.pages[0].children.push({
      id: "huge_screen",
      type: "frame",
      name: "Huge Screen",
      x: 500,
      y: 0,
      width: 2000,
      height: 1200,
      children: []
    });
    await executeAgentTool("capture_preview", { elementId: "huge_screen" }, {
      host: previewHost,
      selectedIds: new Set(),
      getDoc: () => doc,
      setDoc: () => {},
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
      markDirty: () => {}
    });
    expect(seenScales[1]).toBeGreaterThanOrEqual(0.5);
    expect(seenScales[1]).toBeLessThan(1);

    let focusCalls = 0;
    let throwFirstTool = true;
    const loopHost = makeTestHost(doc);
    loopHost.focusElements = () => {
      focusCalls += 1;
    };
    loopHost.exportCanvasPng = async () => {
      if (throwFirstTool) {
        throwFirstTool = false;
        throw new RangeError("Maximum call stack size exceeded");
      }
      return "data:image/png;base64,RECOVERED";
    };

    let call = 0;
    globalThis.fetch = (async () => {
      call += 1;
      if (call === 1) {
        return new Response(
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"t1","function":{"name":"apply_ops","arguments":"{\\"ops\\":[{\\"op\\":\\"patch\\",\\"targetId\\":\\"good_card\\",\\"props\\":{\\"padding\\":16}}]}"}}]}}]}\n\ndata: [DONE]\n\n',
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      if (call === 2) {
        return new Response(
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"t2","function":{"name":"capture_preview","arguments":"{}"}}]}}]}\n\ndata: [DONE]\n\n',
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      return new Response(
        'data: {"choices":[{"delta":{"content":"Recovered cleanly."}}]}\n\ndata: [DONE]\n\n',
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    }) as typeof fetch;

    const turnRes = await runAgentTurn({
      host: loopHost,
      config: {
        ...defaultByokConfig(),
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-test",
        model: "gpt-4o",
        modelsCache: [{ id: "gpt-4o", label: "gpt-4o", vision: true }]
      },
      strings: getStrings("en"),
      userPrompt: "Update card",
      selectedIds: new Set(["good_card"]),
      history: [],
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(focusCalls).toBe(0);
    expect(turnRes.error).toBeUndefined();
    expect(turnRes.assistantText).toBe("Recovered cleanly.");
    expect(turnRes.traces.some((t) => t.tool === "capture_preview" && t.status === "error")).toBe(true);
  });

  it("supports insert-photo url, insert-video url/embed, and insert type html/video end-to-end", async () => {
    const doc = baseDoc();
    let currentDoc = doc;
    const execCtx = {
      host: makeTestHost(doc),
      selectedIds: new Set<string>(),
      getDoc: () => currentDoc,
      setDoc: (next: DesignDocument) => {
        currentDoc = next;
      },
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
      markDirty: () => {}
    };

    const res = await executeAgentTool(
      "apply_ops",
      {
        ops: [
          {
            op: "insert-photo",
            id: "url_photo",
            url: "https://example.com/media/sunset-hero.jpg",
            width: 320,
            height: 180
          },
          {
            op: "insert-video",
            id: "yt_vid",
            url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            width: 480,
            height: 270
          },
          {
            op: "insert",
            element: {
              id: "html_widget",
              type: "html",
              name: "Live Chart",
              width: 320,
              height: 200,
              srcdoc: "<div>Hello HTML</div>"
            }
          }
        ]
      },
      execCtx
    );
    expect(res.ok).toBe(true);
    const parsed = JSON.parse(res.output) as { assetsResolved?: { photos?: number; videos?: number } };
    expect(parsed.assetsResolved?.photos).toBe(1);
    expect(parsed.assetsResolved?.videos).toBe(1);

    const els = currentDoc.pages[0].children;
    const photoEl = els.find((e) => e.id === "url_photo");
    const vidEl = els.find((e) => e.id === "yt_vid") as { type?: string; assetId?: string } | undefined;
    const htmlEl = els.find((e) => e.id === "html_widget") as { type?: string; srcdoc?: string } | undefined;
    expect(photoEl?.type).toBe("rect");
    expect(vidEl?.type).toBe("video");
    expect(htmlEl?.type).toBe("html");
    expect(htmlEl?.srcdoc).toContain("Hello HTML");
    expect(currentDoc.assets?.some((a) => a.uri === "https://example.com/media/sunset-hero.jpg")).toBe(true);
    expect(currentDoc.assets?.some((a) => a.id === vidEl?.assetId && a.uri === "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ")).toBe(true);
  });

  it("saves, switches, updates, and deletes multiple AI provider profiles with backward compatibility", async () => {
    const legacy: ByokConfig = {
      ...defaultByokConfig(),
      provider: "openrouter",
      apiKey: "sk-or-1",
      model: "anthropic/claude-sonnet-4",
      modelsCache: [{ id: "anthropic/claude-sonnet-4", label: "Claude Sonnet 4", vision: true }],
      modelsFetchedAt: 100
    };
    expect(listProfiles(legacy)).toHaveLength(1);

    const withCustom = upsertProfileInConfig(legacy, {
      profileId: "p_ms",
      label: "ModelScope",
      provider: "custom",
      baseUrl: "https://api-inference.modelscope.cn/v1",
      apiKey: "ms-key-2",
      model: "Qwen/Qwen3-Coder",
      modelsCache: [
        { id: "Qwen/Qwen3-Coder", label: "Qwen3 Coder", vision: false },
        { id: "Qwen/Qwen3-VL", label: "Qwen3 VL", vision: true }
      ],
      modelsFetchedAt: 200
    });
    expect(listProfiles(withCustom)).toHaveLength(2);
    expect(withCustom.activeProfileId).toBe("p_ms");
    expect(withCustom.provider).toBe("custom");
    expect(withCustom.model).toBe("Qwen/Qwen3-Coder");

    const switchedModel = selectActiveProfile(withCustom, "default", "anthropic/claude-sonnet-4");
    expect(switchedModel.activeProfileId).toBe("default");
    expect(switchedModel.provider).toBe("openrouter");
    expect(switchedModel.apiKey).toBe("sk-or-1");

    const updated = updateActiveProfile(switchedModel, {
      model: "anthropic/claude-opus-4",
      modelsCache: [
        { id: "anthropic/claude-sonnet-4", label: "Claude Sonnet 4", vision: true },
        { id: "anthropic/claude-opus-4", label: "Claude Opus 4", vision: true }
      ]
    });
    expect(listProfiles(updated).find((p) => p.profileId === "default")?.model).toBe("anthropic/claude-opus-4");

    await saveByokConfig(updated);
    const reloaded = await loadByokConfig();
    expect(listProfiles(reloaded)).toHaveLength(2);
    expect(reloaded.activeProfileId).toBe("default");
    expect(reloaded.model).toBe("anthropic/claude-opus-4");

    const afterDisable = setProfileEnabled(reloaded, "default", false);
    expect(afterDisable.activeProfileId).toBe("p_ms");
    expect(afterDisable.provider).toBe("custom");
    expect(listProfiles(afterDisable).find((p) => p.profileId === "default")?.enabled).toBe(false);

    const allDisabled = setProfileEnabled(afterDisable, "p_ms", false);
    expect(allDisabled.activeProfileId).toBeUndefined();
    expect(allDisabled.modelsCache).toEqual([]);

    const reEnabled = setProfileEnabled(allDisabled, "default", true);
    expect(reEnabled.activeProfileId).toBe("default");
    expect(reEnabled.provider).toBe("openrouter");

    const afterDelete = removeProfileFromConfig(reloaded, "default");
    expect(listProfiles(afterDelete)).toHaveLength(1);
    expect(afterDelete.activeProfileId).toBe("p_ms");
    expect(afterDelete.provider).toBe("custom");

    const emptyAfterDelete = removeProfileFromConfig(afterDelete, "p_ms");
    expect(listProfiles(emptyAfterDelete)).toEqual([]);
    expect(emptyAfterDelete.apiKey).toBe("");
    expect(emptyAfterDelete.modelsCache).toEqual([]);
  });

  it("canonicalizes diff baseline against normalization noise and resolves highlight targets on active page", () => {
    const beforeDoc = createEmptyDocument();
    beforeDoc.pages = [
      {
        id: "page_1",
        name: "Page 1",
        canvas: { width: 1200, height: 800, background: { type: "solid", color: "#ffffff" }, unit: "px" },
        children: [
          {
            id: "existing_card",
            type: "frame",
            name: "Existing Card",
            x: 20,
            y: 20,
            width: 240,
            height: 120,
            children: [
              { id: "existing_title", type: "text", name: "Title", x: 10, y: 10, width: 100, height: 24, content: "Hi" }
            ]
          } as never
        ]
      },
      {
        id: "page_2",
        name: "Page 2",
        canvas: { width: 1200, height: 800, background: { type: "solid", color: "#111111" }, unit: "px" },
        children: [
          {
            id: "untouched_p2",
            type: "rect",
            name: "Page 2 Rect",
            x: 10,
            y: 10,
            width: "200px",
            height: "100px",
            "border-radius": 12
          } as never
        ]
      }
    ];
    beforeDoc.activePageId = "page_1";

    const applied = sandboxApplyOps(beforeDoc, [
      {
        op: "insert",
        element: {
          id: "new_board",
          type: "frame",
          name: "New Board",
          x: 320,
          y: 20,
          width: 300,
          height: 200,
          children: [
            { id: "new_inner", type: "rect", name: "Inner", x: 12, y: 12, width: 100, height: 40 }
          ]
        }
      },
      { op: "patch", targetId: "existing_title", props: { content: "Updated" } }
    ]);
    expect(applied.ok).toBe(true);

    const diffFromRaw = diffDocuments(beforeDoc, applied.doc);
    expect(diffFromRaw.elements.modified.some((m) => m.id === "untouched_p2")).toBe(true);

    const cleanDiff = diffDocuments(canonicalizeDocForDiff(beforeDoc), applied.doc);
    expect(cleanDiff.elements.modified.map((m) => m.id)).toEqual(["existing_title"]);
    expect(cleanDiff.elements.added.map((a) => a.id)).toEqual(["new_board", "new_inner"]);

    const targets = resolveHighlightTargetIds(applied.doc, cleanDiff);
    expect(targets).toEqual(["existing_title", "new_board"]);
  });

  it("scopes inline and check_design checks to modified parts and clarifies html vs srcdoc", async () => {
    expect(unknownElementKey("html", "html")).toContain("srcdoc");
    const htmlSchema = lookupSchema("html element");
    expect(htmlSchema.snippets.html).toContain('"type": "html"');
    expect(htmlSchema.snippets.html).toContain("srcdoc");
    const srcdocSchema = lookupSchema("srcdoc");
    expect(srcdocSchema.snippets.html).toContain("alwaysLive");

    const doc = createEmptyDocument();
    doc.pages[0].children = [
      {
        id: "untouched_scroll",
        type: "frame",
        name: "Untouched List",
        x: 20,
        y: 20,
        width: 200,
        height: 100,
        children: [
          { id: "untouched_overflow_child", type: "rect", name: "Overflow Child", x: 0, y: 200, width: 100, height: 80 }
        ]
      } as never
    ];

    let currentDoc = doc;
    const host = makeTestHost(currentDoc);
    const fakeReport = {
      ok: false,
      counts: { error: 1, warning: 2, info: 1 },
      findings: [
        { level: "error" as const, source: "validate" as const, elementId: "untouched_overflow_child", message: "preexisting error" },
        { level: "warning" as const, source: "validate" as const, elementId: "untouched_scroll", message: "preexisting warning" },
        { level: "info" as const, source: "geometry" as const, elementId: "untouched_scroll", message: "preexisting info" },
        { level: "warning" as const, source: "validate" as const, elementId: "new_inner_text", message: "new text clipped" }
      ]
    };
    host.checkLive = async () => fakeReport as never;

    const touched = new Set<string>();
    const exec = {
      host,
      selectedIds: new Set<string>(),
      beforeDoc: doc,
      getTouchedIds: () => touched,
      recordTouchedIds: (ids: Iterable<string>) => {
        for (const id of ids) touched.add(id);
      },
      getDoc: () => currentDoc,
      setDoc: (next: DesignDocument) => {
        currentDoc = next;
      },
      tx: host.beginTransaction!(),
      markDirty: () => {}
    };

    const applyRes = await executeAgentTool(
      "apply_ops",
      {
        ops: [
          {
            op: "insert",
            parentId: "page_1",
            element: {
              id: "new_panel",
              type: "frame",
              name: "New Panel",
              width: 300,
              height: 200,
              children: [{ id: "new_inner_text", type: "text", name: "Label", width: 80, height: 18, content: "Hi" }]
            }
          }
        ]
      },
      exec
    );
    expect(applyRes.ok).toBe(true);
    const applyOut = JSON.parse(applyRes.output);
    expect(applyOut.check).toBeUndefined();

    const checkRes = await executeAgentTool("check_design", {}, exec);
    const checkOut = JSON.parse(checkRes.output);
    expect(checkRes.ok).toBe(true);
    expect(checkOut.errorCount).toBe(0);
    expect(checkOut.warningCount).toBe(1);
    expect(checkOut.findings.map((f: { elementId?: string }) => f.elementId)).toEqual(["new_inner_text"]);

    const fullCheck = await executeAgentTool("check_design", { scope: "all" }, exec);
    const fullOut = JSON.parse(fullCheck.output);
    expect(fullOut.errorCount).toBe(1);
    expect(fullOut.warningCount).toBe(2);
  });

  it("renders bold, italic, code, links, strikethrough, and layer chips properly in inline markdown", () => {
    const parts = renderInlineMarkdown(
      "The remaining findings are all **info-level** and `code_1` with *em*, ***bi***, ~~old~~, [site](https://example.com), @layer_1, and **a *nested* b**.",
      () => {}
    );
    const tags = parts.map((p) => (typeof p === "string" ? p : `${p.type}:${JSON.stringify(p.props?.children)}`));
    expect(tags.some((t) => t.startsWith("strong:") && t.includes("info-level"))).toBe(true);
    expect(tags.some((t) => t === 'code:"code_1"')).toBe(true);
    expect(tags.some((t) => t.startsWith("em:") && t.includes("em"))).toBe(true);
    expect(tags.some((t) => t.startsWith("strong:") && t.includes("bi"))).toBe(true);
    expect(tags.some((t) => t.startsWith("del:") && t.includes("old"))).toBe(true);
    expect(tags.some((t) => t.startsWith("a:") && t.includes("site"))).toBe(true);
    expect(tags.some((t) => t.startsWith("button:") && t.includes("layer_1"))).toBe(true);
    expect(tags.some((t) => t.startsWith("strong:") && t.includes("nested"))).toBe(true);
    expect(tags.some((t) => t.startsWith("code:") && t.includes("*info-level*"))).toBe(false);
  });

  it("tolerates trailing commas, markdown fences, and stray closing braces in ops JSON while rejecting truncated streams with error context", async () => {
    const recoveredOps = parseOpsArray(
      '```json\n[{"op":"insert","parentId":"page_1","element":{"id":"r1","type":"rect","width":100,"height":100,"fills":[{"type":"solid","color":"#FF2800",}],}},}]\n```'
    );
    expect(recoveredOps.ok).toBe(true);
    if (recoveredOps.ok) expect(recoveredOps.ops).toHaveLength(1);

    let doc = baseDoc();
    const execCtx = {
      host: makeTestHost(doc),
      selectedIds: new Set<string>(),
      getDoc: () => doc,
      setDoc: (next: DesignDocument) => {
        doc = next;
      },
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
      markDirty: () => {}
    };

    const rawRecovered = await executeAgentTool(
      "apply_ops",
      {
        _raw: '{"ops":[{"op":"patch","targetId":"good_card","props":{"padding":24}}}]}}',
        _parseError: "Unexpected non-whitespace character after JSON at position 72"
      },
      execCtx
    );
    expect(rawRecovered.ok).toBe(true);

    const extraTrailingClosers = parseOpsArray(
      '[{"op":"insert","parentId":"page_1","element":{"id":"ok_grad","type":"rect","width":100,"height":100,"fills":[{"type":"linear-gradient","angle":180,"stops":[{"offset":0,"color":"#00000000"}]}]}]}]}'
    );
    expect(extraTrailingClosers.ok).toBe(true);

    const malformedWithContext = parseOpsArray(
      '[{"op":"insert","parentId":"page_1","element":{"id":"bad_grad","fills":[{"stops":[{"offset":0,"color":"#00000000"}]}]}},{"op":"patch"}]'.replace(
        '"fills":[{"stops":[{"offset":0,"color":"#00000000"}]}]}',
        '"fills":[{"stops":[{"offset":0,"color":"#00000000"}]}]}]},{"broken"'
      )
    );
    expect(malformedWithContext.ok).toBe(false);
    if (!malformedWithContext.ok) {
      expect(malformedWithContext.error).toContain(">>>");
      expect(malformedWithContext.error).toContain("<<<");
    }
  });
});
