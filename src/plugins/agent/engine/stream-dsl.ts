import type { DesignDocument } from "../../../core/dsl/types";
import { findPage } from "../../_host";
import { compileFlatDsl, type DeclaredParentMap } from "../../_shared/agent-core/flat-dsl";
import { buildSeedDeclaredParents } from "./dsl-exec";
import { previewStreamedOps } from "./stream-ops";

export interface StreamedDslBlock {
  page?: string;
  source: string;
}

const FENCE_OPEN_RE = /```fish(?:[ \t]+page=(?:"([^"]+)"|'([^']+)'|([^\s`]+)))?[ \t]*\r?\n/i;

export class FlatDslStreamScanner {
  private buffer = "";
  private inFence = false;
  private fenceInitialPage: string | undefined;
  private fencePage: string | undefined;
  private fenceContent = "";
  private scannedPos = 0;
  private blockStart = 0;
  private braceDepth = 0;
  private quote: string | null = null;
  private escaped = false;
  private inLineComment = false;
  private inBlockComment = false;
  private emittedCount = 0;
  private closedFences: StreamedDslBlock[] = [];

  get count(): number {
    return this.emittedCount;
  }

  activeFence(): StreamedDslBlock | null {
    return this.inFence ? { page: this.fenceInitialPage, source: this.fenceContent } : null;
  }

  takeClosedFences(): StreamedDslBlock[] {
    if (this.closedFences.length === 0) return [];
    const out = this.closedFences;
    this.closedFences = [];
    return out;
  }

  private resetFenceState(): void {
    this.scannedPos = 0;
    this.blockStart = 0;
    this.braceDepth = 0;
    this.quote = null;
    this.escaped = false;
    this.inLineComment = false;
    this.inBlockComment = false;
  }

  private handlePageDirective(raw: string): boolean {
    const trimmed = raw.trim().replace(/^(\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)+/, "");
    if (!/^@page\s+/i.test(trimmed)) return false;
    const pm = /^@page\s+(?:"([^"]+)"|'([^']+)'|([^;\s]+))/i.exec(trimmed);
    if (pm) this.fencePage = pm[1] ?? pm[2] ?? pm[3];
    return true;
  }

  private trackAddPageScope(raw: string): void {
    const trimmed = raw.trim().replace(/^(\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)+/, "");
    const m = /^@add-page\s+(?:"([^"]+)"|'([^']+)'|([^;\s]+))/i.exec(trimmed);
    if (m) this.fencePage = m[1] ?? m[2] ?? m[3];
  }

  feed(delta: string): StreamedDslBlock[] {
    if (!delta) return [];
    const fresh: StreamedDslBlock[] = [];
    this.buffer += delta;

    while (true) {
      if (!this.inFence) {
        const match = FENCE_OPEN_RE.exec(this.buffer);
        if (!match) {
          if (this.buffer.length > 160) this.buffer = this.buffer.slice(-160);
          break;
        }
        this.inFence = true;
        this.fenceInitialPage = match[1] ?? match[2] ?? match[3];
        this.fencePage = this.fenceInitialPage;
        this.fenceContent = this.buffer.slice(match.index + match[0].length);
        this.buffer = "";
        this.resetFenceState();
      }

      if (this.inFence) {
        if (this.buffer) {
          this.fenceContent += this.buffer;
          this.buffer = "";
        }
        const closeIdx = this.fenceContent.indexOf("```", this.scannedPos);
        const limit = closeIdx >= 0 ? closeIdx : this.fenceContent.length;

        for (let i = this.scannedPos; i < limit; i += 1) {
          const ch = this.fenceContent[i];
          const next = i + 1 < limit ? this.fenceContent[i + 1] : "";

          if (this.inLineComment) {
            if (ch === "\n") this.inLineComment = false;
            continue;
          }
          if (this.inBlockComment) {
            if (ch === "*" && next === "/") {
              this.inBlockComment = false;
              i += 1;
            }
            continue;
          }
          if (this.quote) {
            if (this.escaped) this.escaped = false;
            else if (ch === "\\") this.escaped = true;
            else if (ch === this.quote) this.quote = null;
            continue;
          }
          if (ch === "/" && next === "/") {
            this.inLineComment = true;
            i += 1;
            continue;
          }
          if (ch === "/" && next === "*") {
            this.inBlockComment = true;
            i += 1;
            continue;
          }
          if (ch === '"' || ch === "'") {
            this.quote = ch;
            continue;
          }
          if (ch === "{") {
            this.braceDepth += 1;
          } else if (ch === "}") {
            if (this.braceDepth > 0) this.braceDepth -= 1;
            if (this.braceDepth === 0) {
              const snippet = this.fenceContent.slice(this.blockStart, i + 1).trim();
              this.blockStart = i + 1;
              if (snippet && !this.handlePageDirective(snippet)) {
                fresh.push({ page: this.fencePage, source: snippet });
                this.emittedCount += 1;
              }
            }
          } else if ((ch === ";" || ch === "\n") && this.braceDepth === 0) {
            const snippet = this.fenceContent.slice(this.blockStart, i + 1).trim();
            if (ch === ";") {
              this.blockStart = i + 1;
              if (this.handlePageDirective(snippet)) continue;
              if (/^@(remove|move|duplicate|component|extract|swap|variant|boolean|add-page)\b/i.test(snippet.replace(/^(\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)+/, ""))) {
                fresh.push({ page: this.fencePage, source: snippet });
                this.emittedCount += 1;
                this.trackAddPageScope(snippet);
              }
            } else if (this.handlePageDirective(snippet)) {
              this.blockStart = i + 1;
            }
          }
        }
        this.scannedPos = limit;

        if (closeIdx >= 0) {
          const rest = this.fenceContent.slice(closeIdx + 3);
          this.closedFences.push({ page: this.fenceInitialPage, source: this.fenceContent.slice(0, closeIdx) });
          this.inFence = false;
          this.fenceInitialPage = undefined;
          this.fencePage = undefined;
          this.fenceContent = "";
          this.resetFenceState();
          this.buffer = rest;
          continue;
        }
        break;
      }
    }

    return fresh;
  }
}

export function previewStreamedDslBlocks(
  doc: DesignDocument,
  blocks: readonly StreamedDslBlock[],
  pendingParents?: DeclaredParentMap
): { doc: DesignDocument; applied: number } | null {
  let nextDoc = doc;
  let totalApplied = 0;

  const applyBatch = (ops: Array<Record<string, unknown>>, page: string | undefined): void => {
    if (ops.length === 0) return;
    if (page && !findPage(nextDoc, page)) return;
    const prev = previewStreamedOps(nextDoc, ops, page);
    if (prev && prev.applied > 0) {
      nextDoc = prev.doc;
      totalApplied += prev.applied;
    }
  };

  for (const blk of blocks) {
    const seedParents = buildSeedDeclaredParents(nextDoc, pendingParents, blk.page);
    const compiled = compileFlatDsl(blk.source, {
      initialPage: blk.page,
      ...(seedParents ? { declaredParents: seedParents } : {})
    });
    let batchPage: string | undefined;
    let batchKey: string | undefined;
    let batchOps: Array<Record<string, unknown>> = [];
    const flush = () => {
      applyBatch(batchOps, batchPage);
      batchOps = [];
    };
    for (const block of compiled.blocks) {
      if (block.kind === "add-page") {
        flush();
        applyBatch(block.ops, undefined);
        batchKey = "";
        batchPage = undefined;
        continue;
      }
      const key = block.page ?? "";
      if (key !== batchKey) {
        flush();
        batchKey = key;
        batchPage = block.page;
      }
      batchOps.push(...block.ops);
    }
    flush();
  }

  return totalApplied > 0 ? { doc: nextDoc, applied: totalApplied } : null;
}
