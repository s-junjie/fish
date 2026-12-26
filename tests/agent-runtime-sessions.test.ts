import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument, FrameElement, TextElement } from "../src/core/dsl/types";
import { findElementById } from "../src/core/geometry/tree-ops";
import type { AgentPresenceItem, PluginHostContext } from "../src/core/plugins/plugin-contract";
import { EditorStore } from "../src/core/store/editor-store";
import { sanitizeSessionTitle } from "../src/plugins/agent/engine/session-title";
import { getStrings } from "../src/plugins/agent/i18n";
import { AgentRuntimeManager } from "../src/plugins/agent/runtime/agent-runtime";
import { defaultByokConfig, type ByokConfig } from "../src/plugins/agent/storage";
import { composeRunPreviews } from "../src/ui/plugins/compose-previews";

let realFetch: typeof globalThis.fetch;

beforeEach(() => {
  realFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function makeDoc(): DesignDocument {
  const doc = createEmptyDocument();
  const makeFrame = (id: string, textId: string, name: string, x: number, content: string): FrameElement => ({
    id,
    type: "frame",
    name,
    x,
    y: 0,
    width: 360,
    height: 260,
    children: [
      {
        id: textId,
        type: "text",
        name: `${name} Title`,
        x: 16,
        y: 16,
        width: 200,
        height: 28,
        content,
        style: { fontSize: 16, fontFamily: "Inter, sans-serif", fontWeight: 500, color: "#14171D" }
      } as TextElement
    ]
  });
  doc.pages[0].children = [
    makeFrame("frame_a", "txt_a", "Pricing", 0, "Old A"),
    makeFrame("frame_b", "txt_b", "Onboarding", 420, "Old B")
  ];
  return doc;
}

function makeConfig(): ByokConfig {
  return {
    ...defaultByokConfig(),
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "sk-test",
    model: "gpt-4o",
    modelsCache: [
      { id: "gpt-4o", label: "GPT-4o", vision: true },
      { id: "gpt-4o-mini", label: "GPT-4o mini", vision: true }
    ]
  };
}

function sseResponse(events: unknown[]): Response {
  const body =
    events.map((ev) => `data: ${JSON.stringify(ev)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

describe("AgentRuntimeManager multi-session lifecycle", () => {
  it("opens sidebar on 2nd session, runs two sessions concurrently on disjoint frames, and supports symmetrical undo/redo", async () => {
    const docRef = { current: makeDoc() };
    const presences: Array<readonly AgentPresenceItem[]> = [];
    const widthSignals: boolean[] = [];
    const host: PluginHostContext = {
      ui: {
        Button: (() => null) as unknown as PluginHostContext["ui"]["Button"],
        SegmentedControl: (() => null) as unknown as PluginHostContext["ui"]["SegmentedControl"],
        checkerboardStyle: {},
        injectStyles: () => {}
      },
      docRef,
      primarySelected: null,
      selectedIds: new Set(),
      commitSnapshot: (d) => {
        docRef.current = d;
      },
      setRunPreview: () => {},
      commitScopedOps: (apply) => {
        const next = apply(docRef.current);
        if (next) docRef.current = next;
        return docRef.current;
      },
      reportAgentPresence: (items) => {
        presences.push(items);
      },
      requestWindowWidth: (wide) => {
        widthSignals.push(wide);
      },
      select: () => {},
      focusElements: () => {},
      notify: () => {},
      locale: "en",
      dropTopLeft: () => ({ x: 0, y: 0 })
    };

    const cfg = makeConfig();
    const strings = getStrings("en");
    const rt = new AgentRuntimeManager();
    rt.setHost(host);
    await rt.hydrate(`file_rt_${Date.now()}`, cfg);

    expect(rt.getSnapshot().sidebarOpen).toBe(false);
    const s1 = rt.getSnapshot().activeSession;
    const s2 = rt.createSession(cfg);
    expect(rt.getSnapshot().sessions).toHaveLength(2);
    expect(rt.getSnapshot().sidebarOpen).toBe(true);
    expect(widthSignals[widthSignals.length - 1]).toBe(true);

    rt.setSessionModel(s2.record.sessionId, "gpt-4o-mini");
    expect(rt.resolveSessionConfig(cfg, s2).model).toBe("gpt-4o-mini");

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        messages: Array<{ role: string; content: string }>;
        tools?: unknown[];
      };
      if (!body.tools || body.tools.length === 0) {
        const promptText = body.messages.find((m) => m.role === "user")?.content ?? "";
        const title = promptText.includes("Pricing") ? "Pricing Header Update" : "Onboarding Copy Edit";
        return sseResponse([
          { choices: [{ delta: { content: title }, finish_reason: null }] },
          { choices: [{ delta: {}, finish_reason: "stop" }] }
        ]);
      }
      if (body.messages.some((m) => m.role === "tool")) {
        return sseResponse([
          { choices: [{ delta: { content: "Done." }, finish_reason: null }] },
          { choices: [{ delta: {}, finish_reason: "stop" }] }
        ]);
      }
      const prompt = body.messages.find((m) => m.role === "user")?.content ?? "";
      const isA = prompt.includes("Pricing");
      await new Promise((r) => setTimeout(r, 20));
      return sseResponse([
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: isA ? "tc_a" : "tc_b",
                    type: "function",
                    function: {
                      name: "edit_canvas",
                      arguments: JSON.stringify({
                        dsl: isA ? "#txt_a { content: 'New A'; }" : "#txt_b { content: 'New B'; }"
                      })
                    }
                  }
                ]
              },
              finish_reason: null
            }
          ]
        },
        { choices: [{ delta: {}, finish_reason: "tool_calls" }] }
      ]);
    }) as typeof globalThis.fetch;

    await Promise.all([
      rt.sendTurn({
        host,
        baseConfig: cfg,
        strings,
        sessionId: s1.record.sessionId,
        prompt: "Update Pricing",
        selectedIds: new Set(["frame_a"])
      }),
      rt.sendTurn({
        host,
        baseConfig: cfg,
        strings,
        sessionId: s2.record.sessionId,
        prompt: "Update Onboarding",
        selectedIds: new Set(["frame_b"])
      })
    ]);

    expect((findElementById(docRef.current.pages[0].children, "txt_a") as TextElement).content).toBe("New A");
    expect((findElementById(docRef.current.pages[0].children, "txt_b") as TextElement).content).toBe("New B");
    expect(s1.colorIndex).not.toBe(s2.colorIndex);
    const multiPresence = presences.find((list) => list.length === 2);
    expect(multiPresence).toBeTruthy();
    expect(new Set(multiPresence!.map((p) => p.colorIndex)).size).toBe(2);
    expect(presences[presences.length - 1]).toEqual([]);

    const receiptAId = s1.lastDiff?.scopedReceiptId;
    expect(receiptAId).toBeTruthy();
    expect(rt.undoReceipt(host, receiptAId!)).toBe(true);
    expect((findElementById(docRef.current.pages[0].children, "txt_a") as TextElement).content).toBe("Old A");
    expect((findElementById(docRef.current.pages[0].children, "txt_b") as TextElement).content).toBe("New B");

    expect(rt.redoReceipt(host, receiptAId!)).toBe(true);
    expect((findElementById(docRef.current.pages[0].children, "txt_a") as TextElement).content).toBe("New A");

    await new Promise((r) => setTimeout(r, 20));
    expect(s1.record.title).toBe("Pricing Header Update");
    expect(s2.record.title).toBe("Onboarding Copy Edit");

    rt.deleteSession(s2.record.sessionId, cfg);
    expect(rt.getSnapshot().sessions).toHaveLength(1);
    rt.deleteSession(s1.record.sessionId, cfg);
    expect(rt.getSnapshot().sessions).toHaveLength(1);
    expect(rt.getSnapshot().sidebarOpen).toBe(false);
  });

  it("preserves partial assistant work history when the user stops a running session", async () => {
    const docRef = { current: makeDoc() };
    const host: PluginHostContext = {
      ui: {
        Button: (() => null) as unknown as PluginHostContext["ui"]["Button"],
        SegmentedControl: (() => null) as unknown as PluginHostContext["ui"]["SegmentedControl"],
        checkerboardStyle: {},
        injectStyles: () => {}
      },
      docRef,
      primarySelected: null,
      selectedIds: new Set(),
      commitSnapshot: (d) => {
        docRef.current = d;
      },
      setRunPreview: () => {},
      commitScopedOps: (apply) => {
        const next = apply(docRef.current);
        if (next) docRef.current = next;
        return docRef.current;
      },
      select: () => {},
      focusElements: () => {},
      notify: () => {},
      locale: "en",
      dropTopLeft: () => ({ x: 0, y: 0 })
    };

    const cfg = makeConfig();
    const strings = getStrings("en");
    const rt = new AgentRuntimeManager();
    rt.setHost(host);
    await rt.hydrate(`file_stop_${Date.now()}`, cfg);
    const s1 = rt.getSnapshot().activeSession;

    let round = 0;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        tools?: unknown[];
      };
      if (!body.tools || body.tools.length === 0) {
        return sseResponse([
          { choices: [{ delta: { content: "Pricing Redesign" }, finish_reason: null }] },
          { choices: [{ delta: {}, finish_reason: "stop" }] }
        ]);
      }
      round += 1;
      if (round === 1) {
        return sseResponse([
          {
            choices: [
              {
                delta: {
                  content: "Inspecting pricing card…",
                  tool_calls: [
                    {
                      index: 0,
                      id: "tc_stop_1",
                      type: "function",
                      function: {
                        name: "edit_canvas",
                        arguments: JSON.stringify({ dsl: "#txt_a { content: 'Partial A'; }" })
                      }
                    }
                  ]
                },
                finish_reason: null
              }
            ]
          },
          { choices: [{ delta: {}, finish_reason: "tool_calls" }] }
        ]);
      }
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    }) as typeof globalThis.fetch;

    const turnPromise = rt.sendTurn({
      host,
      baseConfig: cfg,
      strings,
      sessionId: s1.record.sessionId,
      prompt: "Redesign Pricing",
      selectedIds: new Set(["frame_a"])
    });

    await new Promise((r) => setTimeout(r, 80));
    rt.stopSession(s1.record.sessionId);

    expect(s1.busy).toBe(false);
    expect(s1.record.messages).toHaveLength(2);
    expect(s1.record.messages[1].role).toBe("assistant");
    expect(s1.record.messages[1].content).toContain("Inspecting pricing card");
    expect((s1.record.messages[1].traces ?? []).length).toBeGreaterThan(0);

    await turnPromise;
    expect(s1.record.messages).toHaveLength(2);
    expect(s1.record.messages[1].traces?.some((t) => t.tool === "edit_canvas")).toBe(true);
    expect((findElementById(docRef.current.pages[0].children, "txt_a") as TextElement).content).toBe("Partial A");
  });

  it("allows concurrent commits while live preview is active and composes preview delta onto latest doc", () => {
    const base = makeDoc();
    const store = new EditorStore(base);

    const apiPreviewDoc: DesignDocument = {
      ...base,
      pages: [
        {
          ...base.pages[0],
          children: [
            ...base.pages[0].children,
            { id: "api_new", type: "frame", name: "API Preview", x: 900, y: 0, width: 200, height: 200, children: [] }
          ]
        }
      ]
    };

    const previews = new Map([["api_run", { baseDoc: base, doc: apiPreviewDoc }]]);
    store.setLivePreviewDoc(composeRunPreviews(store.getDoc(), previews));
    expect(store.isReadOnly()).toBe(false);

    const mcpCommittedDoc: DesignDocument = {
      ...store.getDoc(),
      pages: [
        {
          ...store.getDoc().pages[0],
          children: [
            ...store.getDoc().pages[0].children,
            { id: "mcp_new", type: "frame", name: "OpenCode Frame", x: 1200, y: 0, width: 200, height: 200, children: [] }
          ]
        }
      ]
    };
    store.commit(mcpCommittedDoc);
    expect(findElementById(store.getDoc().pages[0].children, "mcp_new")).toBeTruthy();

    const recomposed = composeRunPreviews(store.getDoc(), previews)!;
    store.setLivePreviewDoc(recomposed);
    expect(findElementById(store.getViewDoc().pages[0].children, "mcp_new")).toBeTruthy();
    expect(findElementById(store.getViewDoc().pages[0].children, "api_new")).toBeTruthy();
  });

  it("keeps sidebar closed when creating a session with openSidebar: false", async () => {
    const docRef = { current: makeDoc() };
    const widthSignals: boolean[] = [];
    const host: PluginHostContext = {
      ui: {
        Button: (() => null) as unknown as PluginHostContext["ui"]["Button"],
        SegmentedControl: (() => null) as unknown as PluginHostContext["ui"]["SegmentedControl"],
        checkerboardStyle: {},
        injectStyles: () => {}
      },
      docRef,
      primarySelected: null,
      selectedIds: new Set(),
      commitSnapshot: (d) => {
        docRef.current = d;
      },
      requestWindowWidth: (wide) => {
        widthSignals.push(wide);
      },
      select: () => {},
      focusElements: () => {},
      notify: () => {},
      locale: "en",
      dropTopLeft: () => ({ x: 0, y: 0 })
    };

    const cfg = makeConfig();
    const rt = new AgentRuntimeManager();
    rt.setHost(host);
    await rt.hydrate(`file_nosidebar_${Date.now()}`, cfg);
    expect(rt.getSnapshot().sidebarOpen).toBe(false);
    widthSignals.length = 0;

    const s2 = rt.createSession(cfg, { openSidebar: false });
    expect(rt.getSnapshot().sessions).toHaveLength(2);
    expect(rt.getSnapshot().activeSessionId).toBe(s2.record.sessionId);
    expect(rt.getSnapshot().sidebarOpen).toBe(false);
    expect(widthSignals).toEqual([]);
  });

  it("sanitizes AI-generated session titles cleanly", () => {
    expect(sanitizeSessionTitle('Title: "首页三个方案优化。"')).toBe("首页三个方案优化");
    expect(sanitizeSessionTitle("  `Pricing Card Layout!` \nextra line")).toBe("Pricing Card Layout");
  });
});
