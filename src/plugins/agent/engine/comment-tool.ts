import type { CommentAuthor, FishCommentsDocument } from "../../../core/comments/types";
import type { DesignDocument } from "../../../core/dsl/types";
import type { PluginCommentsBridge } from "../../../core/plugins/plugin-contract";
import { findElementById, findPage, getActivePage, withActivePage } from "../../_host";
import { printElementsToFlatDsl } from "../../_shared/agent-core/flat-dsl";
import { inspectElement } from "../../_shared/agent-core/inspect";

const AI_AUTHOR: CommentAuthor = { id: "ai", name: "AI Agent", role: "ai" };

type StagedCommentAction =
  | { action: "reply"; threadId: string; content: string; asAi: boolean }
  | { action: "resolve"; threadId: string; content?: string; asAi: boolean };

function cloneCommentsDoc(doc: FishCommentsDocument): FishCommentsDocument {
  return {
    version: doc.version,
    threads: (doc.threads ?? []).map((t) => ({
      ...t,
      target: { ...t.target },
      messages: t.messages.map((m) => ({ ...m, author: { ...m.author } }))
    }))
  };
}

export function createTurnCommentsBridge(hostComments: PluginCommentsBridge | undefined): {
  bridge: PluginCommentsBridge | undefined;
  commit: () => { before: FishCommentsDocument; after: FishCommentsDocument } | null;
} {
  if (!hostComments) return { bridge: undefined, commit: () => null };
  const before = cloneCommentsDoc(hostComments.getDocument());
  let working = cloneCommentsDoc(before);
  const staged: StagedCommentAction[] = [];

  const appendStagedMsg = (content: string, asAi: boolean) => ({
    id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    author: asAi ? AI_AUTHOR : { id: "user", name: "User", role: "user" as const },
    content,
    createdAt: new Date().toISOString()
  });

  const bridge: PluginCommentsBridge = {
    getDocument: () => working,
    reply: (threadId, content, asAi = true) => {
      const now = new Date().toISOString();
      staged.push({ action: "reply", threadId, content, asAi });
      working = {
        ...working,
        threads: working.threads.map((t) =>
          t.id === threadId ? { ...t, updatedAt: now, messages: [...t.messages, appendStagedMsg(content, asAi)] } : t
        )
      };
    },
    resolve: (threadId, replyContent, asAi = true) => {
      const now = new Date().toISOString();
      staged.push({ action: "resolve", threadId, content: replyContent, asAi });
      working = {
        ...working,
        threads: working.threads.map((t) =>
          t.id === threadId
            ? {
                ...t,
                status: "resolved",
                updatedAt: now,
                messages: replyContent ? [...t.messages, appendStagedMsg(replyContent, asAi)] : t.messages
              }
            : t
        )
      };
    }
  };

  const commit = () => {
    if (staged.length === 0) return null;
    const liveBefore = cloneCommentsDoc(hostComments.getDocument());
    for (const item of staged) {
      if (item.action === "reply") hostComments.reply(item.threadId, item.content, item.asAi);
      else hostComments.resolve(item.threadId, item.content, item.asAi);
    }
    return { before: liveBefore, after: cloneCommentsDoc(hostComments.getDocument()) };
  };

  return { bridge, commit };
}

export function executeCommentsTool(
  doc: DesignDocument,
  comments: PluginCommentsBridge | undefined,
  args: Record<string, unknown>
): { ok: boolean; output: string } {
  if (!comments) {
    return {
      ok: false,
      output: JSON.stringify({
        ok: false,
        error: "Comments bridge is unavailable in this host",
        hint: "Skip manage_comments and finish with canvas tools."
      })
    };
  }
  const action = typeof args.action === "string" ? args.action.trim().toLowerCase() : "list";
  const allThreads = comments.getDocument().threads ?? [];

  if (action === "list" || action === "pending") {
    const includeResolved = action === "list" && Boolean(args.includeResolved);
    const threads = (includeResolved ? allThreads : allThreads.filter((t) => t.status === "open")).map((t) => ({
      id: t.id,
      pageId: t.pageId,
      status: t.status,
      targetElementId: t.target.elementId ?? null,
      messages: t.messages.length,
      lastMessage: t.messages[t.messages.length - 1]?.content ?? ""
    }));
    return { ok: true, output: JSON.stringify({ ok: true, count: threads.length, threads }) };
  }

  if (action !== "context" && action !== "reply" && action !== "resolve") {
    return {
      ok: false,
      output: JSON.stringify({
        ok: false,
        error: `Unknown manage_comments action "${action}". Use list, pending, context, reply, or resolve.`,
        hint: "Use one of: list, pending, context, reply, or resolve."
      })
    };
  }

  const threadId = typeof args.threadId === "string" ? args.threadId.trim() : "";
  if (!threadId) {
    return {
      ok: false,
      output: JSON.stringify({
        ok: false,
        error: `manage_comments "${action}" requires \`threadId\``,
        hint: 'Call manage_comments with { "action": "list" } first and pass one returned thread id.'
      })
    };
  }
  const thread = allThreads.find((t) => t.id === threadId);
  if (!thread) {
    return {
      ok: false,
      output: JSON.stringify({
        ok: false,
        error: `No comment thread with id "${threadId}"`,
        hint: 'Call manage_comments with { "action": "list" } to read valid thread ids.'
      })
    };
  }

  if (action === "context") {
    const page = findPage(doc, thread.pageId);
    const scopedDoc = page ? withActivePage(doc, page.id) : doc;
    const inspected = thread.target.elementId ? inspectElement(scopedDoc, thread.target.elementId) : null;
    let target: Record<string, unknown> | null = null;
    if (inspected) {
      const activeChildren = getActivePage(scopedDoc).children ?? [];
      let el = findElementById(activeChildren, inspected.id);
      if (!el) {
        for (const p of doc.pages ?? []) {
          el = findElementById(p.children ?? [], inspected.id);
          if (el) break;
        }
      }
      const dsl = el ? printElementsToFlatDsl([el], doc, { maxDepth: 2 }) : "";
      target = {
        id: inspected.id,
        name: inspected.name,
        type: inspected.type,
        page: inspected.page,
        box: inspected.box,
        ...(inspected.flow ? { flow: inspected.flow } : {}),
        dsl,
        ...(inspected.instance ? { instance: inspected.instance } : {})
      };
    }
    return {
      ok: true,
      output: JSON.stringify({
        ok: true,
        threadId: thread.id,
        pageId: thread.pageId,
        status: thread.status,
        targetElementId: thread.target.elementId ?? null,
        conversation: thread.messages.map((m) => ({
          role: m.author.role,
          name: m.author.name,
          content: m.content
        })),
        ...(target ? { target } : {})
      })
    };
  }

  if (action === "reply") {
    const text = typeof args.text === "string" ? args.text.trim() : "";
    if (!text) {
      return {
        ok: false,
        output: JSON.stringify({
          ok: false,
          error: 'manage_comments "reply" requires `text`',
          hint: "Pass the reply text in `text`."
        })
      };
    }
    comments.reply(threadId, text, true);
    return { ok: true, output: JSON.stringify({ ok: true, action: "reply", threadId }) };
  }

  if (action === "resolve") {
    const text = typeof args.text === "string" && args.text.trim() ? args.text.trim() : undefined;
    comments.resolve(threadId, text, true);
    return { ok: true, output: JSON.stringify({ ok: true, action: "resolve", threadId }) };
  }

  return {
    ok: false,
    output: JSON.stringify({
      ok: false,
      error: `Unknown manage_comments action "${action}". Use list, pending, context, reply, or resolve.`,
      hint: "Use one of: list, pending, context, reply, resolve."
    })
  };
}
