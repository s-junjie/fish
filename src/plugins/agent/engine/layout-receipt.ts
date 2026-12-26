import type { DesignDocument, DesignElement } from "../../../core/dsl/types";
import { findElementById, findParentById, flattenElements, geometryReport, getActivePage, layoutOf, withActivePage } from "../../_host";

const HARD_KINDS = new Set(["overflow", "clipped", "zero-size"]);
const MAX_WARNINGS = 6;

function intersectPx(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): { w: number; h: number } {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return { w, h };
}

function collectRelevantIds(doc: DesignDocument, touchedIds: ReadonlySet<string>): Set<string> {
  const relevant = new Set<string>(touchedIds);
  const els = getActivePage(doc).children ?? [];
  for (const id of touchedIds) {
    const parent = findParentById(els, id);
    if (parent) relevant.add(parent.id);
  }
  return relevant;
}

function findSiblingOverlaps(doc: DesignDocument, relevantIds: ReadonlySet<string>): string[] {
  const warnings: string[] = [];
  const walk = (els: readonly DesignElement[], parent?: DesignElement) => {
    if (warnings.length >= 2) return;
    if (parent && relevantIds.has(parent.id)) {
      const pRec = parent as unknown as Record<string, unknown>;
      const isFree = !layoutOf(parent as never) && pRec.overlap !== "allowed";
      if (isFree && els.length >= 2 && els.length <= 40) {
        for (let i = 0; i < els.length && warnings.length < 2; i += 1) {
          const a = els[i];
          if (a.visible === false || !(a.width > 0 && a.height > 0)) continue;
          if ((a as { position?: string }).position === "absolute") continue;
          for (let j = i + 1; j < els.length && warnings.length < 2; j += 1) {
            const b = els[j];
            if (b.visible === false || !(b.width > 0 && b.height > 0)) continue;
            if ((b as { position?: string }).position === "absolute") continue;
            if (!relevantIds.has(a.id) && !relevantIds.has(b.id)) continue;
            const ov = intersectPx(a, b);
            if (ov.w > 4 && ov.h > 4) {
              warnings.push(
                `overlap: #${a.id} and #${b.id} overlap by ${Math.round(ov.w)}x${Math.round(ov.h)}px inside #${parent.id} — add display: flex on #${parent.id}, adjust left/top, or set overlap: allowed if intentional`
              );
            }
          }
        }
      }
    }
    for (const el of els) {
      const kids = (el as { children?: DesignElement[] }).children;
      if (Array.isArray(kids) && kids.length > 0) walk(kids, el);
    }
  };
  walk(getActivePage(doc).children ?? []);
  return warnings;
}

function findOffParentWarnings(doc: DesignDocument, relevantIds: ReadonlySet<string>): string[] {
  const warnings: string[] = [];
  const walk = (els: readonly DesignElement[], parent?: DesignElement) => {
    if (warnings.length >= 2) return;
    if (parent && parent.width > 0 && parent.height > 0) {
      for (const el of els) {
        if (warnings.length >= 2) return;
        if (relevantIds.has(el.id) && el.visible !== false && el.width > 0 && el.height > 0) {
          const outside =
            el.x + el.width <= 0 ||
            el.x >= parent.width ||
            el.y + el.height <= 0 ||
            el.y >= parent.height;
          if (outside) {
            const pw = Math.round(parent.width);
            const ph = Math.round(parent.height);
            warnings.push(
              `off-parent: #${el.id} (${Math.round(el.x)}, ${Math.round(el.y)}, ${Math.round(el.width)}x${Math.round(el.height)}) is completely outside #${parent.id} (${pw}x${ph}) — child coords are local to #${parent.id} (0..${pw}, 0..${ph}); adjust left/top or @move #${el.id}`
            );
          }
        }
        const kids = (el as { children?: DesignElement[] }).children;
        if (Array.isArray(kids) && kids.length > 0) walk(kids, el);
      }
      return;
    }
    for (const el of els) {
      const kids = (el as { children?: DesignElement[] }).children;
      if (Array.isArray(kids) && kids.length > 0) walk(kids, el);
    }
  };
  walk(getActivePage(doc).children ?? []);
  return warnings;
}

function findRootFillWarnings(
  doc: DesignDocument,
  relevantIds: ReadonlySet<string>
): { warnings: string[]; flaggedIds: Set<string> } {
  const warnings: string[] = [];
  const flaggedIds = new Set<string>();
  const topLevel = getActivePage(doc).children ?? [];
  for (const el of topLevel) {
    if (!relevantIds.has(el.id)) continue;
    const sizing = (el as { sizing?: { width?: string; height?: string } }).sizing;
    const axes = [
      sizing?.width === "fill" ? "width: fill" : "",
      sizing?.height === "fill" ? "height: fill" : ""
    ].filter(Boolean);
    if (axes.length === 0) continue;
    flaggedIds.add(el.id);
    warnings.push(
      `root-fill: #${el.id} is at page root (outside any frame) with ${axes.join(" & ")} — did you forget "in #<parent>"? Use @move #${el.id} in #<parent>;`
    );
  }
  return { warnings, flaggedIds };
}

function geometryFixHint(doc: DesignDocument, kind: string, elementId: string, message: string): string {
  const pageChildren = getActivePage(doc).children ?? [];
  const el = findElementById(pageChildren, elementId);
  if (kind === "zero-size") {
    if (el && layoutOf(el as never)) {
      const childCount = Array.isArray((el as { children?: unknown[] }).children)
        ? ((el as { children?: unknown[] }).children?.length ?? 0)
        : 0;
      return childCount === 0
        ? " — container already has display: flex but has no children; add children or set explicit width/height/min-height"
        : " — container already has display: flex; give its children explicit sizes or set explicit width/height/min-height";
    }
    return " — add display: flex (so fit-content computes) or explicit width/height";
  }
  if (kind !== "overflow" && kind !== "clipped") return "";
  const parent = findParentById(pageChildren, elementId);
  const vertical = /\b(bottom|top)\b|taller than/.test(message)
    ? true
    : /\b(left|right)\b/.test(message)
      ? false
      : parent
        ? (layoutOf(parent as never)?.direction ?? "row") === "column"
        : false;
  const tail =
    kind === "clipped"
      ? " or set overflow: visible on the parent"
      : " or use position: absolute if it should overlay";
  if (vertical) {
    return ` — content exceeds fixed height: raise the height or use height: fit-content on the container${tail}`;
  }
  if (el?.type === "text") {
    return el.sizing?.width === "max-content"
      ? " — max-content does not wrap; set width: fill on the text so it wraps, or widen the parent"
      : ` — set width: fill on the text so it wraps, or widen the parent${tail}`;
  }
  return ` — set width: fill on children to share flex space or reduce fixed widths${tail}`;
}

function collectWarningsForScopedDoc(
  scopedDoc: DesignDocument,
  pageTouched: ReadonlySet<string>,
  allWarnings: string[],
  seen: Set<string>
): void {
  const push = (line: string) => {
    if (seen.has(line)) return;
    seen.add(line);
    allWarnings.push(line);
  };

  const relevant = collectRelevantIds(scopedDoc, pageTouched);
  const rootFill = findRootFillWarnings(scopedDoc, relevant);
  for (const line of rootFill.warnings) push(line);

  for (const line of findOffParentWarnings(scopedDoc, relevant)) push(line);

  for (const f of geometryReport(scopedDoc)) {
    if (!f.elementId || !relevant.has(f.elementId) || !HARD_KINDS.has(f.kind)) continue;
    if (f.kind === "zero-size" && rootFill.flaggedIds.has(f.elementId)) continue;
    const hint = geometryFixHint(scopedDoc, f.kind, f.elementId, f.message);
    const msg = f.message.length > 220 ? `${f.message.slice(0, 217).replace(/\s+\S*$/, "")}…` : f.message;
    push(`${f.kind}: #${f.elementId} ${msg}${hint}`);
  }

  for (const line of findSiblingOverlaps(scopedDoc, relevant)) push(line);
}

export function buildLayoutWarnings(doc: DesignDocument, touchedIds: ReadonlySet<string>): string[] {
  if (touchedIds.size === 0) return [];
  const allWarnings: string[] = [];
  const seen = new Set<string>();
  const pages = doc.pages && doc.pages.length > 0 ? doc.pages : [getActivePage(doc)];
  const activeId = getActivePage(doc).id;
  const orderedPages = [
    ...pages.filter((p) => p.id === activeId),
    ...pages.filter((p) => p.id !== activeId)
  ];

  for (const page of orderedPages) {
    const pageElementIds = new Set(flattenElements(page.children ?? []).map((el) => el.id));
    const pageTouched = new Set<string>();
    for (const id of touchedIds) {
      if (pageElementIds.has(id)) pageTouched.add(id);
    }
    if (pageTouched.size === 0) continue;
    const scopedDoc = page.id === doc.activePageId ? doc : withActivePage(doc, page.id);
    collectWarningsForScopedDoc(scopedDoc, pageTouched, allWarnings, seen);
  }

  if (allWarnings.length <= MAX_WARNINGS) return allWarnings;
  const hidden = allWarnings.length - MAX_WARNINGS;
  return [
    ...allWarnings.slice(0, MAX_WARNINGS),
    `+${hidden} more layout warning${hidden === 1 ? "" : "s"} — fix the root causes above or run check_design`
  ];
}
