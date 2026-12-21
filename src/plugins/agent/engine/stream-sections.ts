import type { DesignDocument, DesignElement } from "../../../core/dsl/types";
import {
  createId,
  findElementById,
  getActivePage,
  insertElementIntoContainer,
  instanceSizeResolver,
  isContainer,
  layoutOf,
  normalizeRuntimeDocument,
  relayoutDocumentTree,
  syncDocumentBindings,
  updateActivePageElements
} from "../../_host";
import { compileHtmlToFish } from "../../_shared/agent-core/html-author/compile";
import { resolvePageScope } from "./page-scope";

function decodeJsonStringTail(rawTail: string): string {
  let out = "";
  for (let i = 0; i < rawTail.length; i += 1) {
    const ch = rawTail[i];
    if (ch === "\\") {
      const next = rawTail[i + 1];
      if (!next) break;
      if (next === "n") out += "\n";
      else if (next === "t") out += "\t";
      else if (next === "r") out += "\r";
      else out += next;
      i += 1;
    } else if (ch === '"') {
      break;
    } else {
      out += ch;
    }
  }
  return out;
}

export function extractInsertHtmlArgs(buffer: string): { html: string; parentId?: string } {
  const parentMatch = /"parentId"\s*:\s*"([^"\\]+)"/.exec(buffer);
  const keyMatch = /"html"\s*:\s*"/.exec(buffer);
  if (!keyMatch) return { html: "", parentId: parentMatch?.[1] };
  return {
    html: decodeJsonStringTail(buffer.slice(keyMatch.index + keyMatch[0].length)),
    parentId: parentMatch?.[1]
  };
}

export class SectionStreamScanner {
  lastParentId?: string;
  pageId?: string;
  private lastLength = 0;
  private jsonStart = -1;
  private rawCursor = 0;
  private escaped = false;
  private unicodeHex = "";
  private inUnicode = false;
  private quoteClosed = false;
  private html = "";
  private scanPos = 0;
  private sectionDepth = 0;
  private sectionStart = -1;
  private emittedCount = 0;

  private reset(): void {
    this.pageId = undefined;
    this.lastLength = 0;
    this.jsonStart = -1;
    this.rawCursor = 0;
    this.escaped = false;
    this.unicodeHex = "";
    this.inUnicode = false;
    this.quoteClosed = false;
    this.html = "";
    this.scanPos = 0;
    this.sectionDepth = 0;
    this.sectionStart = -1;
    this.emittedCount = 0;
  }

  private appendDecoded(source: string): void {
    while (this.rawCursor < source.length && !this.quoteClosed) {
      const ch = source[this.rawCursor];
      this.rawCursor += 1;
      if (this.inUnicode) {
        this.unicodeHex += ch;
        if (this.unicodeHex.length === 4) {
          const code = parseInt(this.unicodeHex, 16);
          if (Number.isFinite(code)) this.html += String.fromCharCode(code);
          this.unicodeHex = "";
          this.inUnicode = false;
        }
        continue;
      }
      if (this.escaped) {
        this.escaped = false;
        if (ch === "n") this.html += "\n";
        else if (ch === "t") this.html += "\t";
        else if (ch === "r") this.html += "\r";
        else if (ch === "b") this.html += "\b";
        else if (ch === "f") this.html += "\f";
        else if (ch === "u") {
          this.inUnicode = true;
          this.unicodeHex = "";
        } else this.html += ch;
        continue;
      }
      if (ch === "\\") {
        this.escaped = true;
        continue;
      }
      if (ch === '"') {
        this.quoteClosed = true;
        break;
      }
      this.html += ch;
    }
  }

  private scanSections(): string[] {
    const fresh: string[] = [];
    const html = this.html;
    const tagRe = /<(\/)?section\b[^>]*>/gi;
    let pos = this.scanPos;
    while (pos < html.length) {
      tagRe.lastIndex = pos;
      const m = tagRe.exec(html);
      if (!m) break;
      const closing = Boolean(m[1]);
      const tagEnd = m.index + m[0].length;
      if (this.sectionDepth === 0) {
        if (!closing && /\bdata-section\s*=/.test(m[0])) {
          this.sectionStart = m.index;
          this.sectionDepth = 1;
        }
        pos = tagEnd;
        continue;
      }
      if (closing) this.sectionDepth -= 1;
      else this.sectionDepth += 1;
      if (this.sectionDepth === 0 && this.sectionStart >= 0) {
        fresh.push(html.slice(this.sectionStart, tagEnd));
        this.emittedCount += 1;
        this.sectionStart = -1;
      }
      pos = tagEnd;
    }
    const tail = html.slice(pos);
    const lt = tail.lastIndexOf("<");
    const gt = lt >= 0 ? tail.indexOf(">", lt) : -1;
    this.scanPos = lt >= 0 && gt === -1 ? pos + lt : html.length;
    return fresh;
  }

  feed(source: string, isJsonToolArgs = false): string[] {
    if (!isJsonToolArgs) {
      this.reset();
      this.html = source;
      this.lastLength = source.length;
      return this.scanSections();
    }
    if (source.length < this.lastLength) this.reset();
    this.lastLength = source.length;
    if (!this.pageId) {
      const pageMatch = /"pageId"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(source);
      if (pageMatch) {
        try {
          this.pageId = JSON.parse(`"${pageMatch[1]}"`) as string;
        } catch {
          this.pageId = pageMatch[1];
        }
      }
    }
    if (!this.lastParentId) {
      const parentMatch = /"parentId"\s*:\s*"([^"\\]+)"/.exec(source);
      if (parentMatch) this.lastParentId = parentMatch[1];
    }
    if (this.jsonStart < 0) {
      const keyMatch = /"html"\s*:\s*"/.exec(source);
      if (!keyMatch) return [];
      this.jsonStart = keyMatch.index + keyMatch[0].length;
      this.rawCursor = this.jsonStart;
    }
    this.appendDecoded(source);
    if (!this.html) return [];
    return this.scanSections();
  }
}

export function previewStreamedSection(
  doc: DesignDocument,
  sectionHtml: string,
  parentId?: string,
  pageId?: string
): { doc: DesignDocument; insertedNodes: DesignElement[] } | null {
  const scope = resolvePageScope(doc, pageId);
  if (!scope.ok) return null;
  const scopedDoc = scope.scoped;
  const page = getActivePage(scopedDoc);
  let els = page.children ?? [];
  const rawParent = parentId ? findElementById(els, parentId) : null;
  const targetParent = rawParent && isContainer(rawParent) ? rawParent : null;

  const compiled = compileHtmlToFish(sectionHtml, {
    doc: scopedDoc,
    idPrefix: `${createId("stream")}_`,
    ...(targetParent
      ? {
          parentLayout: layoutOf(targetParent) ?? null,
          parentBox: { width: targetParent.width, height: targetParent.height }
        }
      : {})
  });
  if (compiled.nodes.length === 0) return null;

  for (const node of compiled.nodes) {
    els = insertElementIntoContainer(els, node, targetParent?.id);
  }
  try {
    const rawDoc = updateActivePageElements(scopedDoc, els);
    const synced = syncDocumentBindings(normalizeRuntimeDocument(rawDoc).document);
    const active = getActivePage(synced);
    const laid = updateActivePageElements(
      synced,
      relayoutDocumentTree(active.children ?? [], instanceSizeResolver(synced))
    );
    return {
      doc: scope.restore(laid),
      insertedNodes: compiled.nodes
    };
  } catch {
    return null;
  }
}
