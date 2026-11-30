export type CommentStatus = "open" | "suggested" | "resolved" | "archived";

export interface CommentTarget {
  elementId?: string;
  relativeOffset?: { u: number; v: number };
  canvasPoint: { x: number; y: number };
  elementSnapshot?: {
    name: string;
    type: string;
  };
}

export interface SuggestedMacroOp {
  op: "patch" | "replace" | "insert" | "remove" | string;
  id?: string;
  value?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface SuggestedPreview {
  summary: string;
  ops: SuggestedMacroOp[];
  createdAt: string;
}

export interface CommentAuthor {
  id: string;
  name: string;
  avatar?: string;
  role: "user" | "ai";
}

export const AI_AUTHOR: CommentAuthor = { id: "ai", name: "AI Agent", role: "ai" };

export interface CommentMessage {
  id: string;
  author: CommentAuthor;
  content: string;
  createdAt: string;
}

export interface CommentThread {
  id: string;
  pageId: string;
  target: CommentTarget;
  status: CommentStatus;
  createdAt: string;
  updatedAt: string;
  messages: CommentMessage[];
  suggestion?: SuggestedPreview;
}

export interface FishCommentsDocument {
  version: "0.1";
  threads: CommentThread[];
}

export function createEmptyCommentsDocument(): FishCommentsDocument {
  return {
    version: "0.1",
    threads: [],
  };
}

export function normalizeCommentsDocument(raw: unknown): FishCommentsDocument | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const candidate = raw as { version?: unknown; threads?: unknown };
  if (!Array.isArray(candidate.threads)) return undefined;
  const threads = candidate.threads.filter(
    (thread): thread is CommentThread =>
      Boolean(thread) &&
      typeof thread === "object" &&
      Array.isArray((thread as CommentThread).messages) &&
      typeof (thread as CommentThread).id === "string" &&
      Boolean((thread as CommentThread).target)
  );
  return {
    version: "0.1",
    threads,
  };
}
