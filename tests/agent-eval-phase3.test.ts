import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import { validateDocument } from "../src/core/validate";
import { geometryReport } from "../src/core/geometry-report";
import { runCheckWith } from "../src/core/check-report-core";
import { normalizeRuntimeDocument } from "../src/core/dsl/normalize/runtime-document";
import type { DesignDocument } from "../src/core/dsl/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { buildSceneBrief } from "../src/plugins/_shared/agent-core/brief";
import { diffDocuments } from "../src/plugins/_shared/agent-core/diff";
import { runAgentTurn } from "../src/plugins/agent/engine/agent-loop";
import { buildTurnSystemPrompt } from "../src/plugins/agent/engine/prompts";
import { getStrings } from "../src/plugins/agent/i18n";
import { defaultByokConfig, type ByokConfig } from "../src/plugins/agent/storage";
import {
  agentPanelOpen,
  agentPendingHandoff,
  closeAgentPanel,
  closeQuickPrompt,
  openAgentPanel,
  openQuickPrompt,
  quickPromptOpen
} from "../src/ui/plugins/plugin-runtime";
import { QUICK_AGENT_PROMPT } from "../src/ui/hooks/shortcuts/view";

let realFetch: typeof globalThis.fetch;

beforeEach(() => {
  realFetch = globalThis.fetch;
  closeQuickPrompt();
  closeAgentPanel();
});

afterEach(() => {
  globalThis.fetch = realFetch;
  closeQuickPrompt();
  closeAgentPanel();
});

function evalConfig(): ByokConfig {
  return {
    ...defaultByokConfig(),
    apiKey: "sk-or-eval",
    model: "anthropic/claude-sonnet-4",
    modelsCache: [
      { id: "anthropic/claude-sonnet-4", label: "Claude Sonnet 4", vision: true },
      { id: "google/gemini-2.5-flash", label: "Gemini 2.5 Flash", vision: true }
    ]
  };
}

function makeEvalHost(initial: DesignDocument) {
  let doc = initial;
  const committed: DesignDocument[] = [];
  const selectedLog: string[][] = [];
  const docRef = { current: initial };
  const resolvedComments: Array<{ threadId: string; reply?: string; asAi?: boolean }> = [];

  const host: PluginHostContext = {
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
      doc = d;
      docRef.current = d;
      committed.push(d);
    },
    beginTransaction: () => ({
      preview: (d) => {
        docRef.current = d;
      },
      commit: (d) => {
        doc = d;
        docRef.current = d;
        committed.push(d);
      },
      cancel: () => {
        docRef.current = doc;
      }
    }),
    select: (ids) => {
      selectedLog.push([...ids]);
    },
    focusElements: () => {},
    notify: () => {},
    locale: "en",
    dropTopLeft: () => ({ x: 0, y: 0 }),
    checkLive: async (opts) =>
      runCheckWith(docRef.current, { geometry: opts?.geometry ?? true }, normalizeRuntimeDocument).report,
    comments: {
      getDocument: () => ({ version: "0.1", threads: [] }),
      reply: () => {},
      resolve: (threadId, reply, asAi) => {
        resolvedComments.push({ threadId, reply, asAi });
      }
    }
  };

  return { host, committed, selectedLog, resolvedComments, getDoc: () => doc };
}

function sseJson(toolCalls: Array<{ id: string; name: string; args: unknown }>, summary = "Done.") {
  let call = 0;
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("api.iconify.design/lucide.json")) {
      return new Response(
        JSON.stringify({ prefix: "lucide", icons: { check: { body: '<path d="M5 12l5 5L20 7"/>' } } }),
        { status: 200 }
      );
    }
    if (url.includes("api.openverse.org")) {
      return new Response(
        JSON.stringify({ results: [{ id: "1", title: "Minimal Studio", url: "https://example.com/studio.jpg", width: 1200, height: 800 }] }),
        { status: 200 }
      );
    }
    call += 1;
    if (call === 1) {
      const chunks = toolCalls.map(
        (tc, i) =>
          `data: {"choices":[{"delta":{"tool_calls":[{"index":${i},"id":"${tc.id}","function":{"name":"${tc.name}","arguments":${JSON.stringify(JSON.stringify(tc.args))}}}]}}]}\n\n`
      );
      chunks.push("data: [DONE]\n\n");
      return new Response(chunks.join(""), { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }
    return new Response(
      `data: {"choices":[{"delta":{"content":${JSON.stringify(summary)}}}]}\n\ndata: [DONE]\n\n`,
      { status: 200, headers: { "Content-Type": "text/event-stream" } }
    );
  }) as typeof fetch;
}

describe("Phase 3 Cmd+K micro-interactions & Agent Golden Evaluation Suite", () => {
  it("opens QuickPromptBar on Mod+K shortcut when not editing a path and dispatches handoff", () => {
    const ctxBase = {
      presentation: null,
      editingPathId: null,
      onQuickAgentPrompt: openQuickPrompt
    } as never;
    const ev = {
      key: "k",
      code: "KeyK",
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      preventDefault: () => {},
      stopPropagation: () => {}
    } as unknown as KeyboardEvent;

    expect(QUICK_AGENT_PROMPT.when(ev, ctxBase)).toBe(true);
    expect(QUICK_AGENT_PROMPT.run(ev, ctxBase)).toBe(true);
    expect(quickPromptOpen.value).toBe(true);

    openAgentPanel({ id: 101, kind: "prompt", prompt: "Tighten card gap", targetIds: ["card_a"], autoSend: true });
    expect(agentPanelOpen.value).toBe(true);
    expect(agentPendingHandoff.value?.targetIds).toEqual(["card_a"]);
  });

  it("Eval 1 — Quick Edit benchmark passes deterministic check with zero errors and DiffBar single-step revert", async () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      {
        id: "card_a",
        type: "frame",
        name: "Stat Card",
        x: 40,
        y: 40,
        width: 280,
        height: 160,
        display: "flex",
        "flex-direction": "column",
        padding: 16,
        gap: 8,
        fills: [{ type: "solid", color: "#1A1B20" }],
        children: [
          {
            id: "stat_title",
            type: "text",
            name: "Label",
            x: 0,
            y: 0,
            width: 200,
            height: 24,
            content: "Active Users",
            style: { fontFamily: "Inter, sans-serif", fontSize: 16, fontWeight: 600 },
            fills: [{ type: "solid", color: "#F1F5F9" }]
          }
        ]
      }
    ];

    const cfg = evalConfig();
    const sel = new Set(["card_a"]);

    globalThis.fetch = sseJson([
      { id: "q1", name: "apply_ops", args: { ops: [{ op: "patch", targetId: "card_a", props: { padding: 24, gap: 12, "border-radius": 14 } }] } }
    ], "Updated @card_a.");

    const { host, committed } = makeEvalHost(doc);
    const t0 = performance.now();
    const res = await runAgentTurn({
      host,
      config: cfg,
      strings: getStrings("en"),
      history: [],
      userPrompt: "Increase card padding to 24 and gap to 12",
      selectedIds: sel,
      signal: new AbortController().signal,
      onUpdate: () => {}
    });
    const elapsed = performance.now() - t0;

    expect(elapsed).toBeLessThan(1500);
    expect(res.error).toBeUndefined();
    if (!res.mutated) throw new Error("Eval1 traces=" + JSON.stringify(res.traces));
    expect(res.mutated).toBe(true);
    expect(committed.length).toBe(1);
    const report = runCheckWith(res.afterDoc, { geometry: true }, normalizeRuntimeDocument).report;
    expect(report.counts.error).toBe(0);

    const diff = diffDocuments(res.beforeDoc, res.afterDoc);
    expect(diff.elements.modified.some((e) => e.id === "card_a")).toBe(true);
  });

  it("Eval 2 — UI Page Greenfield (Design System First) passes check, components, and token budget", async () => {
    const doc = createEmptyDocument();
    const cfg = evalConfig();

    const sysPrompt = buildTurnSystemPrompt();
    const briefJson = JSON.stringify(buildSceneBrief(doc));
    expect(sysPrompt.length).toBeLessThan(4500);
    expect(briefJson.length).toBeLessThan(4000);

    globalThis.fetch = sseJson([
      {
        id: "ui_1",
        name: "apply_ops",
        args: {
          ops: [
            { op: "create-token", id: "tok_bg", name: "bg", type: "color", value: "#0F1115" },
            { op: "create-token", id: "tok_surface", name: "surface", type: "color", value: "#181B22" },
            { op: "create-token", id: "tok_ink", name: "ink", type: "color", value: "#F1F5F9" },
            { op: "create-token", id: "tok_brand", name: "brand", type: "color", value: "#E8A33D" },
            {
              op: "insert-html",
              html: `<section data-section="pricing" style="width:900px;padding:32px;background:var(--bg);display:flex;flex-direction:row;gap:24px;">
                <div data-fish-component="PlanCard" style="width:260px;padding:20px;background:var(--surface);border-radius:12px;display:flex;flex-direction:column;gap:12px;">
                  <h3 data-slot="plan-name" style="color:var(--ink);font-size:20px;">Starter</h3>
                  <i data-fish-icon="lucide:check" style="width:18px;height:18px;color:var(--brand);"></i>
                </div>
                <div data-fish-instance="PlanCard">
                  <span data-slot="plan-name">Pro</span>
                </div>
              </section>`
            }
          ]
        }
      }
    ], "Built pricing UI @PlanCard.");

    const { host } = makeEvalHost(doc);
    const res = await runAgentTurn({
      host,
      config: cfg,
      strings: getStrings("en"),
      history: [],
      userPrompt: "Build a 1200x720 dark SaaS pricing section with tokens",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(res.error).toBeUndefined();
    if (!res.mutated) throw new Error("Eval2 traces=" + JSON.stringify(res.traces));
    expect(res.mutated).toBe(true);
    expect((res.afterDoc.tokens ?? []).length).toBeGreaterThanOrEqual(4);
    expect(validateDocument(res.afterDoc).filter((d) => d.level === "error")).toEqual([]);
    expect(geometryReport(res.afterDoc).length).toBe(0);
    const check = runCheckWith(res.afterDoc, { geometry: true }, normalizeRuntimeDocument).report;
    expect(check.counts.error).toBe(0);
  });

  it("Eval 3 — Editorial Graphic Poster & Eval 4 — 16:9 Pitch Deck pass zero-error contrast and layout gates", async () => {
    const cfg = evalConfig();

    const posterDoc = createEmptyDocument();

    globalThis.fetch = sseJson([
      {
        id: "p1",
        name: "apply_ops",
        args: {
          ops: [
            {
              op: "insert-html",
              html: `<section data-section="poster" style="width:1080px;height:1350px;padding:64px;background:#121316;display:flex;flex-direction:column;gap:24px;">
                <h1 style="color:#F8FAFC;font-size:64px;line-height:72px;">NOIR ROASTERS</h1>
                <div data-fish-photo="concrete coffee bar" style="width:952px;height:620px;border-radius:16px;"></div>
                <p style="color:#E2E8F0;font-size:20px;">Tokyo · Oct 12–28</p>
              </section>`
            }
          ]
        }
      }
    ], "Created poster.");

    const posterRun = await runAgentTurn({
      host: makeEvalHost(posterDoc).host,
      config: cfg,
      strings: getStrings("en"),
      history: [],
      userPrompt: "Create a 1080x1350 dark coffee exhibition poster",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });
    if (!posterRun.mutated) throw new Error("Eval3 traces=" + JSON.stringify(posterRun.traces));
    expect(posterRun.mutated).toBe(true);
    expect(posterRun.afterDoc.assets?.length).toBe(1);
    expect(runCheckWith(posterRun.afterDoc, { geometry: true }, normalizeRuntimeDocument).report.counts.error).toBe(0);

    const deckDoc = createEmptyDocument();

    globalThis.fetch = sseJson([
      {
        id: "d1",
        name: "apply_ops",
        args: {
          ops: [
            {
              op: "insert-html",
              html: `<section data-section="slide-1" style="width:1440px;height:810px;padding:64px;background:#0F1115;display:flex;flex-direction:column;gap:20px;">
                <h1 style="color:#F8FAFC;font-size:48px;">Q4 Revenue +42% YoY</h1>
                <p style="color:#CBD5E1;font-size:24px;">Enterprise net retention reached 128%</p>
              </section>`
            }
          ]
        }
      }
    ], "Built slide.");

    const deckRun = await runAgentTurn({
      host: makeEvalHost(deckDoc).host,
      config: cfg,
      strings: getStrings("en"),
      history: [],
      userPrompt: "Create a 1440x810 Q4 metrics slide deck",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });
    expect(deckRun.mutated).toBe(true);
    expect(runCheckWith(deckRun.afterDoc, { geometry: true }, normalizeRuntimeDocument).report.counts.error).toBe(0);
  });
});
