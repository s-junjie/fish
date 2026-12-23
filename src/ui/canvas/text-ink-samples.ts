
import type { DesignDocument, DesignElement } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { findElementById } from "../../core/geometry/tree-ops";
import { measureElement } from "../../core/measure";
import type { TextInkMetrics } from "../../core/plugins/plugin-contract";
import {
  authoredAlignmentOf,
  pickGroupAnchor,
  unionInkRects,
  type AuditTolerance,
  type GroupCandidate,
  type Rect,
  type TextInkSample
} from "../../core/audit/text-ink";

export interface InkCollection {
  samples: TextInkSample[];
  skipped: Array<{ elementId: string; reason: string }>;
  zoom: number;
}

const rectOf = (r: DOMRect): Rect => ({ x: r.left, y: r.top, width: r.width, height: r.height });
const area = (r: Rect) => r.width * r.height;

function inkRects(container: Element): Rect[] {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const out: Rect[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue?.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of Array.from(range.getClientRects())) out.push(rectOf(r));
  }
  return out;
}

function trackingOf(container: Element): number {
  const spacing = parseFloat(getComputedStyle(container).letterSpacing);
  return Number.isFinite(spacing) ? spacing : 0;
}

function nodeOf(id: string, root: ParentNode = document): SVGGElement | null {
  return root.querySelector(`[data-element-id="${CSS.escape(id)}"]`) as SVGGElement | null;
}

function groupCandidates(
  node: SVGGElement,
  byId: Map<string, DesignElement>
): { own: Rect; parent: Rect; candidates: GroupCandidate[] } | null {
  const parent = node.parentElement?.closest("[data-element-id]");
  if (!parent) return null;
  const own = rectOf(node.getBoundingClientRect());
  const parentBox = rectOf(parent.getBoundingClientRect());
  const candidates = Array.from(parent.querySelectorAll("[data-element-id]"))
    .filter((sib) => sib !== node && sib.parentElement?.closest("[data-element-id]") === parent)
    .map((sib) => {
      const elementId = sib.getAttribute("data-element-id") ?? "";
      const el = byId.get(elementId);
      return {
        elementId,
        box: rectOf(sib.getBoundingClientRect()),
        surface: el ? paintsSurface(el) : undefined
      };
    })
    .filter((sib) => sib.elementId !== "" && area(sib.box) > 0.5);
  return { own, parent: parentBox, candidates };
}

const SURFACE_PAINTS: ReadonlySet<string> = new Set([
  "image",
  "linear-gradient",
  "radial-gradient",
  "angular-gradient",
  "diamond-gradient",
  "pattern"
]);

function paintsSurface(el: DesignElement): boolean {
  const any = el as unknown as Record<string, unknown>;
  const fills = Array.isArray(any.fills) ? (any.fills as Array<{ type?: string; enabled?: boolean }>) : [];
  if (fills.some((fill) => fill && fill.enabled !== false && SURFACE_PAINTS.has(String(fill.type)))) return true;
  if (typeof any.blendMode === "string" && any.blendMode !== "normal") return true;
  const effects = Array.isArray(any.effects) ? (any.effects as Array<{ type?: string; enabled?: boolean }>) : [];
  return effects.some(
    (e) => e?.enabled !== false && (e.type === "layer-blur" || e.type === "backdrop-blur" || e.type === "liquid-glass")
  );
}

function measureZoom(pairs: Array<{ measured: number; declared: number }>): number {
  const ratios = pairs
    .filter((p) => p.declared > 0.5 && p.measured > 0.5)
    .map((p) => p.measured / p.declared)
    .sort((a, b) => a - b);
  if (ratios.length === 0) return 1;
  const mid = Math.floor(ratios.length / 2);
  const median = ratios.length % 2 === 0 ? (ratios[mid - 1] + ratios[mid]) / 2 : ratios[mid];
  return Number.isFinite(median) && median > 0 ? median : 1;
}

export function collectTextInk(doc: DesignDocument, rawDoc: unknown, root: ParentNode = document): InkCollection {
  const samples: TextInkSample[] = [];
  const skipped: InkCollection["skipped"] = [];
  const sizes: Array<{ measured: number; declared: number }> = [];

  const rawById = new Map<string, unknown>();
  for (const el of rawElements(rawDoc)) {
    const id = el.id;
    if (typeof id === "string") rawById.set(id, el);
  }

  const byId = new Map<string, DesignElement>();
  const indexPath = (elements: DesignElement[]) => {
    for (const el of elements) {
      byId.set(el.id, el);
      const kids = (el as { children?: DesignElement[] }).children;
      if (kids?.length) indexPath(kids);
    }
  };
  indexPath(getActivePage(doc).children);

  const pairOf = (node: SVGGElement) => {
    const found = groupCandidates(node, byId);
    const anchor = found ? pickGroupAnchor(found.own, found.candidates, found.parent) : null;
    return anchor ? { elementId: anchor.elementId, box: anchor.box } : null;
  };

  const walk = (elements: DesignElement[]) => {
    for (const el of elements) {
      if (el.type === "text") {
        const node = nodeOf(el.id, root);
        const foreign = node?.querySelector("foreignObject") ?? null;
        const container = (foreign?.firstElementChild ?? null) as HTMLElement | null;
        if (!node) {
          skipped.push({ elementId: el.id, reason: "not on the canvas (hidden, or under a hidden ancestor)" });
        } else if ((el as { onPath?: unknown }).onPath) {
          skipped.push({ elementId: el.id, reason: "text on a path — no line box to grade" });
        } else if (!foreign || !container) {
          skipped.push({ elementId: el.id, reason: "no HTML line box under this text node" });
        } else {
          const box = rectOf(foreign.getBoundingClientRect());
          sizes.push({ measured: box.width, declared: el.width ?? 0 });
          samples.push({
            elementId: el.id,
            content: (el as { content?: string }).content ?? "",
            authored: authoredAlignmentOf(rawById.get(el.id)),
            computedAlign: getComputedStyle(container).textAlign,
            computedJustify: getComputedStyle(container).justifyContent,
            box,
            ink: unionInkRects(inkRects(container), trackingOf(container)),
            group: pairOf(node)
          });
        }
      }
      const kids = (el as { children?: DesignElement[] }).children;
      if (kids?.length) walk(kids);
    }
  };

  walk(getActivePage(doc).children);
  return { samples, skipped, zoom: measureZoom(sizes) };
}

function* rawElements(rawDoc: unknown): Generator<Record<string, unknown>> {
  const doc = rawDoc as Record<string, unknown> | null;
  if (!doc || typeof doc !== "object") return;
  const pages = Array.isArray(doc.pages) ? (doc.pages as Array<Record<string, unknown>>) : null;
  const roots: unknown[] = pages
    ? pages.flatMap((p) => (Array.isArray(p?.children) ? (p.children as unknown[]) : []))
    : Array.isArray(doc.elements)
      ? (doc.elements as unknown[])
      : [];
  const stack = [...roots].reverse();
  while (stack.length > 0) {
    const next = stack.pop();
    if (!next || typeof next !== "object") continue;
    const el = next as Record<string, unknown>;
    yield el;
    const children = Array.isArray(el.children) ? (el.children as unknown[]) : [];
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
}

export function scaledTolerance(collection: InkCollection, base: AuditTolerance): AuditTolerance {
  const z = Number.isFinite(collection.zoom) && collection.zoom > 0 ? collection.zoom : 1;
  return { x: base.x * z, y: base.y * z };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function measureTextInkForElement(
  doc: DesignDocument,
  elementId: string,
  root: ParentNode = document,
  viewportZoom?: number
): TextInkMetrics | null {
  const el = findElementById(getActivePage(doc).children, elementId);
  if (!el || el.type !== "text" || (el as { onPath?: unknown }).onPath) return null;
  const node = nodeOf(elementId, root);
  const foreign = node?.querySelector("foreignObject") ?? null;
  const container = (foreign?.firstElementChild ?? null) as HTMLElement | null;
  if (!foreign || !container) return null;
  const ink = unionInkRects(inkRects(container), trackingOf(container));
  if (!ink) return null;
  const foreignRect = rectOf(foreign.getBoundingClientRect());
  const measured = measureElement(doc, elementId);
  const inferredZoom =
    el.width > 0.5 && foreignRect.width > 0.5 ? foreignRect.width / el.width : 1;
  const zoom =
    typeof viewportZoom === "number" && Number.isFinite(viewportZoom) && viewportZoom > 0
      ? viewportZoom
      : Number.isFinite(inferredZoom) && inferredZoom > 0
        ? inferredZoom
        : 1;
  const left = (ink.x - foreignRect.x) / zoom;
  const top = (ink.y - foreignRect.y) / zoom;
  const width = ink.width / zoom;
  const height = ink.height / zoom;
  const right = (foreignRect.x + foreignRect.width - (ink.x + ink.width)) / zoom;
  const bottom = (foreignRect.y + foreignRect.height - (ink.y + ink.height)) / zoom;
  const baseX = measured?.x ?? el.x;
  const baseY = measured?.y ?? el.y;
  return {
    canvas: {
      x: round2(baseX + left),
      y: round2(baseY + top),
      width: round2(width),
      height: round2(height)
    },
    offset: {
      left: round2(left),
      top: round2(top),
      right: round2(right),
      bottom: round2(bottom)
    }
  };
}
