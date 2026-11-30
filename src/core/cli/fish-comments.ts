

import fs from "node:fs";
import type { DesignDocument, DesignElement } from "../dsl/types";
import { normalizeDesignDocument } from "../dsl/normalize";
import { findPage, getActivePage, withActivePage } from "../dsl/document-ops";
import { layoutOf } from "../dsl/layout-flat";
import { syncDocumentBindings } from "../interactions/style-ops";
import { resolveInstanceSelection } from "../interactions/instance-resolve";
import { laidOutDocument } from "../layout-report";
import { parseCommentsBlock, spliceCommentsBlock } from "../data-bridge";
import type { CommentThread, FishCommentsDocument } from "../comments/types";
import { AI_AUTHOR } from "../comments/types";
import { readDocument } from "./doc-source";

export interface CommentsCommandOptions {
  reply?: string;
  text?: string;
  json?: boolean;
}

const USAGE = `  ./fish comments list <doc.fish.html> [--json]
  ./fish comments pending <doc.fish.html> [--json]
  ./fish comments context <doc.fish.html> <threadId>
  ./fish comments reply <doc.fish.html> <threadId> --text <text>
  ./fish comments resolve <doc.fish.html> <threadId> [--reply <text>]`;

function fail(message: string): number {
  console.error(`Error: ${message}\n\n${USAGE}`);
  return 2;
}

function readFile(path: string): string | undefined {
  try {
    return fs.readFileSync(path, "utf-8");
  } catch {
    console.error(`Error: cannot read ${path}`);
    return undefined;
  }
}

function findElement(elements: DesignElement[] | undefined, id: string): DesignElement | null {
  if (!elements) return null;
  for (const el of elements) {
    if (el.id === id) return el;
    const children = (el as unknown as { children?: DesignElement[] }).children;
    const found = findElement(children, id);
    if (found) return found;
  }
  return null;
}

function findParent(elements: DesignElement[] | undefined, id: string): DesignElement | null {
  if (!elements) return null;
  for (const el of elements) {
    const children = (el as unknown as { children?: DesignElement[] }).children;
    if (!children) continue;
    if (children.some((child) => child.id === id)) return el;
    const found = findParent(children, id);
    if (found) return found;
  }
  return null;
}

function lastUserMessage(thread: CommentThread): string {
  for (let i = thread.messages.length - 1; i >= 0; i -= 1) {
    if (thread.messages[i].author.role === "user") return thread.messages[i].content;
  }
  return "";
}

function summarize(thread: CommentThread) {
  return {
    id: thread.id,
    pageId: thread.pageId,
    status: thread.status,
    targetElementId: thread.target.elementId ?? null,
    targetName: thread.target.elementSnapshot?.name ?? null,
    canvasPoint: thread.target.canvasPoint,
    messages: thread.messages.length,
    instruction: lastUserMessage(thread),
    suggestion: thread.suggestion
      ? { summary: thread.suggestion.summary, opCount: thread.suggestion.ops.length }
      : null,
    updatedAt: thread.updatedAt
  };
}

function printThreads(threads: CommentThread[]): void {
  console.log(JSON.stringify(threads.map(summarize), null, 2));
}


function writeComments(path: string, html: string, comments: FishCommentsDocument): boolean {
  const next = spliceCommentsBlock(html, comments);
  if (next === html) return false;
  fs.writeFileSync(path, next, "utf-8");
  return true;
}

export function commentsCommand(args: string[], opts: CommentsCommandOptions = {}): number {
  const [action, filePath, threadId] = args;
  if (!action || action === "--help" || action === "-h") {
    console.log(USAGE);
    return 0;
  }
  if (!filePath) return fail(`${action} needs a document (.fish.html)`);

  const html = readFile(filePath);
  if (html === undefined) return 2;

  const comments = parseCommentsBlock(html);

  if (action === "list" || action === "pending") {
    const threads =
      action === "pending"
        ? comments.threads.filter((thread) => thread.status === "open")
        : comments.threads;
    printThreads(threads);
    return 0;
  }

  if (!threadId) return fail(`${action} needs a threadId`);
  const thread = comments.threads.find((item) => item.id === threadId);
  if (!thread) {
    console.error(`Error: thread ${threadId} not found in ${filePath}`);
    return 1;
  }

  if (action === "context") {
    const read = readDocument(filePath);
    if ("error" in read) {
      console.error(read.error);
      return read.code;
    }
    const { document: normalized } = normalizeDesignDocument(read.value);
    const synced = syncDocumentBindings(normalized);
    const matchedPage = findPage(synced, thread.pageId) ?? getActivePage(synced);
    const doc = laidOutDocument(withActivePage(synced, matchedPage.id), read.value).document;
    const page = getActivePage(doc);
    const elements = page.children;
    const targetId = thread.target.elementId;
    const storedTarget = targetId ? findElement(elements, targetId) : null;
    const selection = !storedTarget && targetId ? resolveInstanceSelection(doc, targetId) : null;
    const target = storedTarget ?? selection?.node ?? null;
    const parent = targetId
      ? findParent(elements, targetId) ?? (selection ? selection.instance : null)
      : null;
    const children = (target as unknown as { children?: DesignElement[] })?.children ?? [];
    const siblingsPool = (parent as unknown as { children?: DesignElement[] })?.children ?? elements ?? [];
    const docTokens = doc.tokens ?? [];
    const colors = docTokens.filter((token) => token.type === "color").map((token) => token.name);
    const radii = docTokens
      .filter((token) => token.type === "number" && (token as { category?: string }).category === "radius")
      .map((token) => token.name);
    const numbers = docTokens
      .filter((token) => token.type === "number")
      .map((token) => ({
        name: token.name,
        category: (token as { category?: string }).category ?? null
      }));

    console.log(
      JSON.stringify(
        {
          threadId: thread.id,
          pageId: thread.pageId,
          instruction: lastUserMessage(thread),
          conversation: thread.messages.map((message) => ({
            role: message.author.role,
            name: message.author.name,
            content: message.content
          })),
          target,
          ...(selection
            ? {
              instanceTarget: {
                instanceId: selection.instanceId,
                masterNodeId: selection.masterNodeId,
                overridable: selection.overridable
              }
            }
            : {}),
          parent: parent
            ? {
              id: parent.id,
              type: parent.type,
              name: parent.name,
              layout: layoutOf(parent as unknown as Record<string, unknown>),
              width: parent.width,
              height: parent.height
            }
            : null,
          children,
          siblings: siblingsPool
            .filter((sibling) => sibling.id !== targetId)
            .map((sibling) => ({ id: sibling.id, type: sibling.type, name: sibling.name })),
          tokens: {
            colors,
            radii,
            numbers
          },
          status: thread.status
        },
        null,
        2
      )
    );
    return 0;
  }

  if (action === "reply") {
    if (!opts.text) return fail("reply needs --text");
    thread.messages.push({
      id: `msg_${Date.now()}`,
      author: AI_AUTHOR,
      content: opts.text,
      createdAt: new Date().toISOString()
    });
    thread.updatedAt = new Date().toISOString();
    if (!writeComments(filePath, html, comments)) {
      console.error(`Error: cannot update comments in ${filePath}`);
      return 1;
    }
    console.log(`Replied to ${threadId}.`);
    return 0;
  }

  if (action === "resolve") {
    thread.status = "resolved";
    thread.updatedAt = new Date().toISOString();
    if (opts.reply) {
      thread.messages.push({
        id: `msg_${Date.now()}`,
        author: AI_AUTHOR,
        content: opts.reply,
        createdAt: new Date().toISOString()
      });
    }
    if (!writeComments(filePath, html, comments)) {
      console.error(`Error: cannot update comments in ${filePath}`);
      return 1;
    }
    console.log(`Resolved ${threadId}.`);
    return 0;
  }

  return fail(`unknown comments action "${action}"`);
}
