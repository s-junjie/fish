import type { DesignDocument, DesignElement } from "../../../core/dsl/types";
import {
  findElementById,
  findPage,
  getActivePage,
  instanceSizeResolver,
  normalizeRuntimeDocument,
  relayoutDocumentTree,
  syncDocumentBindings,
  updateActivePageElements
} from "../../_host";
import { applyOps } from "../../_shared/agent-core/ops/apply-ops";
import { resolvePageScope } from "./page-scope";

const ASYNC_PREVIEW_SKIP = new Set(["insert-html", "insert-icon", "insert-photo", "insert-video"]);

export class OpStreamScanner {
  pageId?: string;
  private emittedCount = 0;
  private lastLength = 0;
  private cursor = 0;
  private opsStart = -1;
  private inString = false;
  private escaped = false;
  private depth = 0;
  private objStart = -1;
  private stopped = false;

  get count(): number {
    return this.emittedCount;
  }

  private reset(): void {
    this.pageId = undefined;
    this.emittedCount = 0;
    this.lastLength = 0;
    this.cursor = 0;
    this.opsStart = -1;
    this.inString = false;
    this.escaped = false;
    this.depth = 0;
    this.objStart = -1;
    this.stopped = false;
  }

  feed(buffer: string): Record<string, unknown>[] {
    if (buffer.length < this.lastLength) this.reset();
    if (!this.pageId) {
      const pageMatch = /"pageId"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(buffer);
      if (pageMatch) {
        try {
          this.pageId = JSON.parse(`"${pageMatch[1]}"`) as string;
        } catch {
          this.pageId = pageMatch[1];
        }
      }
    }
    this.lastLength = buffer.length;
    if (this.stopped) return [];
    if (this.opsStart < 0) {
      const opsStart = /"ops"\s*:\s*\[/.exec(buffer);
      if (!opsStart) return [];
      this.opsStart = opsStart.index + opsStart[0].length;
      this.cursor = this.opsStart;
    }

    const fresh: Record<string, unknown>[] = [];
    let i = this.cursor;
    for (; i < buffer.length; i += 1) {
      const ch = buffer[i];
      if (this.inString) {
        if (this.escaped) this.escaped = false;
        else if (ch === "\\") this.escaped = true;
        else if (ch === '"') this.inString = false;
        continue;
      }
      if (ch === '"') {
        this.inString = true;
        continue;
      }
      if (ch === "{") {
        if (this.depth === 0) this.objStart = i;
        this.depth += 1;
      } else if (ch === "}") {
        if (this.depth > 0) this.depth -= 1;
        if (this.depth === 0 && this.objStart >= 0) {
          try {
            const parsed = JSON.parse(buffer.slice(this.objStart, i + 1));
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              fresh.push(parsed as Record<string, unknown>);
              this.emittedCount += 1;
            }
          } catch {
          }
          this.objStart = -1;
        }
      } else if (ch === "]" && this.depth === 0) {
        this.stopped = true;
        this.cursor = i + 1;
        return fresh;
      }
    }
    this.cursor = i;
    return fresh;
  }
}

export function shouldPreviewStreamPage(doc: DesignDocument, pageId?: string): boolean {
  const pages = doc.pages ?? [];
  if (pages.length <= 1) return true;
  if (!pageId) return false;
  const target = findPage(doc, pageId);
  return Boolean(target && target.id === doc.activePageId);
}

export function previewStreamedOps(
  doc: DesignDocument,
  ops: readonly Record<string, unknown>[],
  pageId?: string
): { doc: DesignDocument; applied: number; focusNodes: DesignElement[] } | null {
  const resolvedPageId =
    pageId ?? (ops.find((op) => typeof op.pageId === "string" && op.pageId.trim())?.pageId as string | undefined);
  const scope = resolvePageScope(doc, resolvedPageId);
  if (!scope.ok) return null;
  let nextDoc = scope.scoped;
  let applied = 0;
  const touchedIds: string[] = [];

  for (const op of ops) {
    const kind = typeof op.op === "string" ? op.op : "";
    if (!kind || ASYNC_PREVIEW_SKIP.has(kind)) continue;
    try {
      const res = applyOps(nextDoc, [op]);
      if (res.outcomes[0]?.ok) {
        nextDoc = res.doc;
        applied += 1;
        if (res.outcomes[0].id) touchedIds.push(res.outcomes[0].id);
      }
    } catch {
    }
  }

  if (applied === 0) return null;

  try {
    const normalized = normalizeRuntimeDocument(nextDoc);
    const synced = syncDocumentBindings(normalized.document);
    const page = getActivePage(synced);
    const laid = updateActivePageElements(
      synced,
      relayoutDocumentTree(page.children ?? [], instanceSizeResolver(synced))
    );
    const els = getActivePage(laid).children ?? [];
    const focusNodes = touchedIds
      .map((id) => findElementById(els, id))
      .filter((n): n is DesignElement => Boolean(n));

    return { doc: scope.restore(laid), applied, focusNodes };
  } catch {
    return null;
  }
}
