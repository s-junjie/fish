import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument } from "../src/core/dsl/types";
import type { FishCommentsDocument } from "../src/core/comments/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { buildSceneBrief } from "../src/plugins/_shared/agent-core/brief";
import { applyOps } from "../src/plugins/_shared/agent-core/ops/apply-ops";
import { runAgentTurn } from "../src/plugins/agent/engine/agent-loop";
import { repairIncompleteToolCalls } from "../src/plugins/agent/engine/turn-finalize";
import { sandboxApplyOps } from "../src/plugins/agent/engine/sandbox-commit";
import { AGENT_TOOLS, executeAgentTool } from "../src/plugins/agent/engine/tools";
import { getStrings } from "../src/plugins/agent/i18n";
import { defaultByokConfig } from "../src/plugins/agent/storage";

let realFetch: typeof globalThis.fetch;

beforeEach(() => {
  realFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function makeDoc(): DesignDocument {
  const doc = createEmptyDocument();
  doc.pages[0].children = [
    {
      id: "card_1",
      type: "frame",
      name: "Card",
      x: 40,
      y: 40,
      width: 240,
      height: 160,
      fills: [{ type: "solid", color: "#1E1E20" }],
      children: [
        { id: "title_1", type: "text", name: "Title", x: 16, y: 16, width: 120, height: 24, content: "Hello" },
        { id: "btn_1", type: "rect", name: "Button", x: 16, y: 60, width: 100, height: 36 }
      ]
    } as never,
    {
      id: "bucket_2",
      type: "frame",
      name: "Bucket",
      x: 360,
      y: 40,
      width: 240,
      height: 160,
      children: []
    } as never
  ];
  return doc;
}

function makeComments(): FishCommentsDocument {
  return {
    version: "0.1",
    threads: [
      {
        id: "cmt_1",
        pageId: "page_1",
        target: { elementId: "card_1", canvasPoint: { x: 40, y: 40 } },
        status: "open",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        messages: [
          {
            id: "m1",
            author: { id: "u", name: "User", role: "user" },
            content: "Please tweak card",
            createdAt: "2026-01-01T00:00:00.000Z"
          }
        ]
      }
    ]
  };
}

function makeHost(doc: DesignDocument, commentsRef?: { current: FishCommentsDocument }): PluginHostContext {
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
    commitSnapshot: (next) => {
      docRef.current = next;
    },
    beginTransaction: () => ({
      preview: (next) => {
        docRef.current = next;
      },
      commit: (next) => {
        docRef.current = next;
      },
      cancel: () => {
        docRef.current = doc;
      }
    }),
    select: () => {},
    focusElements: () => {},
    notify: () => {},
    locale: "en",
    dropTopLeft: () => ({ x: 0, y: 0 }),
    ...(commentsRef
      ? {
          comments: {
            getDocument: () => commentsRef.current,
            reply: (threadId, content) => {
              commentsRef.current = {
                ...commentsRef.current,
                threads: commentsRef.current.threads.map((t) =>
                  t.id === threadId
                    ? {
                        ...t,
                        messages: [
                          ...t.messages,
                          {
                            id: "m_ai",
                            author: { id: "ai", name: "AI Agent", role: "ai" },
                            content,
                            createdAt: new Date().toISOString()
                          }
                        ]
                      }
                    : t
                )
              };
            },
            resolve: (threadId, replyContent) => {
              commentsRef.current = {
                ...commentsRef.current,
                threads: commentsRef.current.threads.map((t) =>
                  t.id === threadId
                    ? {
                        ...t,
                        status: "resolved",
                        messages: replyContent
                          ? [
                              ...t.messages,
                              {
                                id: "m_ai",
                                author: { id: "ai", name: "AI Agent", role: "ai" },
                                content: replyContent,
                                createdAt: new Date().toISOString()
                              }
                            ]
                          : t.messages
                      }
                    : t
                )
              };
            },
            replace: (next) => {
              commentsRef.current = next;
            }
          }
        }
      : {})
  };
}

describe("agent loop & ops hardening", () => {
  it("repairs orphan toolCalls in transcript when loop guard or abort stops a multi-tool batch", async () => {
    const repaired = repairIncompleteToolCalls([
      {
        role: "assistant",
        content: "",
        toolCalls: [
          { id: "c1", name: "inspect_node", arguments: { id: "a" } },
          { id: "c2", name: "inspect_node", arguments: { id: "b" } },
          { id: "c3", name: "patch", arguments: { targetId: "a", props: {} } }
        ]
      },
      { role: "tool", toolCallId: "c1", name: "inspect_node", content: '{"ok":false}' },
      { role: "user", content: "next" }
    ]);
    expect(repaired.map((m) => (m.role === "tool" ? m.toolCallId : m.role))).toEqual([
      "assistant",
      "c1",
      "c2",
      "c3",
      "user"
    ]);
    const c2Msg = repaired[2] as { role: string; content: string };
    expect(JSON.parse(c2Msg.content)).toMatchObject({ ok: false, error: "not executed" });

    const doc = makeDoc();
    const host = makeHost(doc);
    let call = 0;
    globalThis.fetch = (async () => {
      call += 1;
      if (call === 1) {
        const tc = [0, 1, 2, 3].map((i) => ({
          index: i,
          id: `call_${i}`,
          function: {
            name: "inspect_node",
            arguments: JSON.stringify({ id: "does_not_exist" })
          }
        }));
        return new Response(`data: {"choices":[{"delta":{"tool_calls":${JSON.stringify(tc)}}}]}\n\ndata: [DONE]\n\n`, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" }
        });
      }
      return new Response('data: {"choices":[{"delta":{"content":"done"}}]}\n\ndata: [DONE]\n\n', {
        status: 200,
        headers: { "Content-Type": "text/event-stream" }
      });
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
      userPrompt: "Inspect missing",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(res.error).toBe(getStrings("en").repeatedErrorStopped);
    const assistantMsg = res.transcript.messages.find((m) => m.role === "assistant" && m.toolCalls?.length);
    const toolMsgs = res.transcript.messages.filter((m) => m.role === "tool");
    expect(assistantMsg?.role === "assistant" ? assistantMsg.toolCalls?.length : 0).toBe(4);
    expect(toolMsgs.map((m) => (m.role === "tool" ? m.toolCallId : ""))).toEqual([
      "call_0",
      "call_1",
      "call_2",
      "call_3"
    ]);
  });

  it("stages comment mutations during a turn and skips commit on abort", async () => {
    const doc = makeDoc();
    const commentsRef = { current: makeComments() };
    const host = makeHost(doc, commentsRef);
    const controller = new AbortController();
    let call = 0;
    globalThis.fetch = (async () => {
      call += 1;
      if (call === 1) {
        return new Response(
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"manage_comments","arguments":"{\\"action\\":\\"resolve\\",\\"threadId\\":\\"cmt_1\\",\\"text\\":\\"Fixed\\"}"}}]}}]}\n\ndata: [DONE]\n\n',
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      controller.abort();
      throw new DOMException("Aborted", "AbortError");
    }) as typeof fetch;

    const abortedRes = await runAgentTurn({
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
      userPrompt: "Resolve comment",
      selectedIds: new Set(),
      signal: controller.signal,
      onUpdate: () => {}
    });

    expect(abortedRes.aborted).toBe(true);
    expect(commentsRef.current.threads[0].status).toBe("open");
    expect(commentsRef.current.threads[0].messages.length).toBe(1);

    let cleanCall = 0;
    globalThis.fetch = (async () => {
      cleanCall += 1;
      if (cleanCall === 1) {
        return new Response(
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"manage_comments","arguments":"{\\"action\\":\\"resolve\\",\\"threadId\\":\\"cmt_1\\",\\"text\\":\\"Fixed\\"}"}}]}}]}\n\ndata: [DONE]\n\n',
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      return new Response('data: {"choices":[{"delta":{"content":"Resolved."}}]}\n\ndata: [DONE]\n\n', {
        status: 200,
        headers: { "Content-Type": "text/event-stream" }
      });
    }) as typeof fetch;

    const cleanRes = await runAgentTurn({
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
      userPrompt: "Resolve comment",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(cleanRes.error).toBeUndefined();
    expect(commentsRef.current.threads[0].status).toBe("resolved");
    expect(cleanRes.beforeComments?.threads[0].status).toBe("open");
    expect(cleanRes.afterComments?.threads[0].status).toBe("resolved");
  });

  it("pinpoints nested child errors and suppresses cascade missing-id noise in sandboxApplyOps", () => {
    const doc = makeDoc();
    const res = sandboxApplyOps(doc, [
      {
        op: "insert",
        parentId: "page_1",
        element: {
          id: "screen_a",
          type: "frame",
          name: "Screen",
          width: 390,
          height: 844,
          children: [
            {
              id: "missing_type_child",
              name: "MissingType",
              width: 100,
              height: 20
            }
          ]
        }
      },
      {
        op: "insert",
        parentId: "missing_type_child",
        element: { id: "ic_1", type: "rect", width: 20, height: 20 }
      }
    ]);

    expect(res.ok).toBe(false);
    expect(res.errors.length).toBe(1);
    expect(res.errors[0].message).toContain("missing_type_child");
  });

  it("supports insert.index, move (reparent/reorder/cycle-guard), and duplicate (deep clone with fresh ids)", () => {
    const doc = makeDoc();
    const inserted = applyOps(doc, [
      {
        op: "insert",
        parentId: "card_1",
        index: 0,
        element: { id: "badge_0", type: "rect", name: "Badge", width: 20, height: 20 }
      }
    ]);
    expect(inserted.outcomes[0].ok).toBe(true);
    const cardKids = (inserted.doc.pages[0].children[0] as { children: Array<{ id: string }> }).children;
    expect(cardKids.map((c) => c.id)).toEqual(["badge_0", "title_1", "btn_1"]);

    const moved = applyOps(inserted.doc, [
      { op: "move", targetId: "btn_1", parentId: "bucket_2", index: 0 }
    ]);
    expect(moved.outcomes[0].ok).toBe(true);
    const cardAfterMove = (moved.doc.pages[0].children[0] as { children: Array<{ id: string }> }).children;
    const bucketAfterMove = (moved.doc.pages[0].children[1] as { children: Array<{ id: string; x: number; y: number }> }).children;
    expect(cardAfterMove.map((c) => c.id)).toEqual(["badge_0", "title_1"]);
    expect(bucketAfterMove.map((c) => c.id)).toEqual(["btn_1"]);
    // card_1 (40,40) + btn_1 (16,60) = world (56,100); bucket_2 (360,40) => local (-304, 60)
    expect(bucketAfterMove[0].x).toBe(-304);
    expect(bucketAfterMove[0].y).toBe(60);

    const nested = applyOps(moved.doc, [
      {
        op: "insert",
        parentId: "bucket_2",
        element: { id: "sub_frame", type: "frame", name: "Sub", width: 80, height: 80 }
      }
    ]);
    const cycle = applyOps(nested.doc, [{ op: "move", targetId: "bucket_2", parentId: "sub_frame" }]);
    expect(cycle.outcomes[0].ok).toBe(false);
    expect(cycle.outcomes[0].detail).toContain("descendant");

    const duped = applyOps(moved.doc, [{ op: "duplicate", targetId: "card_1", count: 2 }]);
    expect(duped.outcomes[0].ok).toBe(true);
    expect(duped.outcomes[0].ids?.length).toBe(2);
    expect(duped.doc.pages[0].children.length).toBe(4);
    const copy1 = duped.doc.pages[0].children[1] as { id: string; children: Array<{ id: string }> };
    expect(copy1.id).not.toBe("card_1");
    expect(copy1.children.map((c) => c.id)).not.toEqual(["badge_0", "title_1"]);
  });

  it("keeps schema_lookup compact, reports brief truncation counts, and aligns manage_comments error text", async () => {
    const doc = makeDoc();
    doc.pages[0].children = Array.from({ length: 35 }, (_, i) => ({
      id: `item_${i}`,
      type: "rect",
      name: `Item ${i}`,
      x: 0,
      y: i * 10,
      width: 50,
      height: 10
    })) as never;
    const brief = buildSceneBrief(doc);
    expect(brief.outline.length).toBe(30);
    expect(brief.outlineTruncated).toBe(5);

    const host = makeHost(doc, { current: makeComments() });
    const exec = {
      host,
      selectedIds: new Set<string>(),
      getDoc: () => doc,
      setDoc: () => {},
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
      markDirty: () => {}
    };
    const lookup = await executeAgentTool("schema_lookup", { query: "padding" }, exec);
    expect(lookup.ok).toBe(true);
    expect(JSON.parse(lookup.output).topics).toBeUndefined();

    const badComment = await executeAgentTool("manage_comments", { action: "nope" }, exec);
    expect(badComment.ok).toBe(false);
    expect(badComment.output).toContain("pending");

    const commentsSchema = AGENT_TOOLS.find((t) => t.name === "manage_comments");
    expect(commentsSchema?.description).toContain("pending");
  });
});
