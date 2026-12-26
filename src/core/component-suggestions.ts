import type { DesignDocument, DesignElement, Page } from "./dsl/types";

export interface ReuseSuggestion {
  elementId: string;
  message: string;
  code: string;
}

interface SubtreeShape {
  sig: string;
  size: number;
  hasReusable: boolean;
  ids: string[];
}

const REUSABLE_TYPES = new Set(["component", "componentSet", "instance"]);
const PRIMITIVE_DECOR_TYPES = new Set(["frame", "rect", "ellipse", "line", "arrow", "star", "polygon"]);
const MIN_NODES = 2;
const MAX_SUGGESTIONS_PER_PAGE = 4;

function isPrimitiveDecorSubtree(el: DesignElement): boolean {
  if (!PRIMITIVE_DECOR_TYPES.has(el.type)) return false;
  const rec = el as unknown as Record<string, unknown>;
  if (Array.isArray(rec.interactions) && rec.interactions.length > 0) return false;
  if (Array.isArray(rec.fills) && (rec.fills as Array<{ type?: string }>).some((f) => f?.type === "image")) {
    return false;
  }
  return childrenOf(el).every(isPrimitiveDecorSubtree);
}

function childrenOf(el: DesignElement): DesignElement[] {
  const children = (el as { children?: unknown }).children;
  return Array.isArray(children) ? (children as DesignElement[]) : [];
}

function layoutTag(el: DesignElement): string {
  const rec = el as unknown as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of ["display", "flex-direction", "justify-content", "align-items", "gap", "padding", "border-radius"]) {
    const value = rec[key];
    if (typeof value === "string" || typeof value === "number") parts.push(`${key}=${value}`);
    else if (value && typeof value === "object") parts.push(`${key}=${JSON.stringify(value)}`);
  }
  return parts.join(";");
}

function reuseShape(el: DesignElement, reusable: boolean, childShapes: SubtreeShape[]): SubtreeShape {
  const tag = layoutTag(el);
  if (childShapes.length === 0) {
    return { sig: reusable ? `@${el.type}` : `${el.type}${tag ? `[${tag}]` : ""}`, size: 1, hasReusable: reusable, ids: [el.id] };
  }
  return {
    sig: `${el.type}${tag ? `[${tag}]` : ""}(${childShapes.map((c) => c.sig).join(",")})`,
    size: 1 + childShapes.reduce((sum, c) => sum + c.size, 0),
    hasReusable: reusable || childShapes.some((c) => c.hasReusable),
    ids: [el.id, ...childShapes.flatMap((c) => c.ids)]
  };
}

function compactSig(sig: string): string {
  if (sig.length <= 96) return sig;
  let hash = 0;
  for (let i = 0; i < sig.length; i += 1) hash = (hash * 31 + sig.charCodeAt(i)) | 0;
  return `${sig.slice(0, 48)}#${(hash >>> 0).toString(36)}:${sig.length}`;
}

function collectPageSuggestions(page: Page, out: ReuseSuggestion[]): void {
  if (page.name.trim().toLowerCase() === "components") return;
  const groups = new Map<
    string,
    { size: number; occurrences: Array<{ id: string; name: string; type: string; ids: string[]; node: DesignElement }> }
  >();

  const walk = (el: DesignElement): SubtreeShape => {
    const reusable = REUSABLE_TYPES.has(el.type);
    const kids = childrenOf(el);
    const childShapes = kids.map(walk);
    const shape: SubtreeShape = reuseShape(el, reusable, childShapes);
    if (!shape.hasReusable && shape.size >= MIN_NODES) {
      const key = compactSig(shape.sig);
      let group = groups.get(key);
      if (!group) {
        group = { size: shape.size, occurrences: [] };
        groups.set(key, group);
      }
      group.occurrences.push({
        id: el.id,
        name: (el as { name?: string }).name ?? "",
        type: el.type,
        ids: shape.ids,
        node: el
      });
    }
    return shape;
  };

  for (const child of page.children ?? []) walk(child);

  const candidates = [...groups.values()]
    .filter((group) => {
      const count = group.occurrences.length;
      if (count < 2) return false;
      const decorativeOnly = group.occurrences.every((occ) => isPrimitiveDecorSubtree(occ.node));
      if (decorativeOnly) return group.size >= 6 && count >= 4;
      return group.size >= 4 || (group.size === 3 && count >= 4);
    })
    .sort((a, b) => b.size * b.occurrences.length - a.size * a.occurrences.length || b.size - a.size);

  const covered = new Set<string>();
  let emitted = 0;
  for (const group of candidates) {
    if (emitted >= MAX_SUGGESTIONS_PER_PAGE) break;
    const uncovered = group.occurrences.filter((occ) => !covered.has(occ.id));
    if (uncovered.length < 2) continue;
    const first = uncovered[0];
    const others = uncovered.slice(1, 6).map((occ) => `#${occ.id}`);
    const extraCount = uncovered.length - 1 - others.length;
    const more = extraCount > 0 ? ` (+${extraCount} more)` : "";
    const label = first.name ? `"${first.name}" (#${first.id})` : `#${first.id}`;
    const masterId = `${first.id}_master`;
    const caveats = collectOverrideCaveats(uncovered.map((u) => u.node));
    const caveatSuffix = caveats.length > 0 ? ` Note: ${caveats.join("; ")}.` : "";
    out.push({
      elementId: first.id,
      code: "component-candidate",
      message: `Repeated structure: ${uncovered.length} elements share the same ${group.size}-layer structure as ${label} (matches: ${others.join(", ")}${more}). Run: @extract #${first.id} as #${masterId} to 'Components'; then @swap ${others[0]} of #${masterId};${caveatSuffix}`
    });
    for (const occ of uncovered) for (const id of occ.ids) covered.add(id);
    emitted += 1;
  }
}

function flattenSubtree(el: DesignElement, out: DesignElement[] = []): DesignElement[] {
  out.push(el);
  for (const child of childrenOf(el)) flattenSubtree(child, out);
  return out;
}

function isResponsiveAxis(el: DesignElement, axis: "width" | "height"): boolean {
  if (el.type === "text") return true;
  const mode = el.sizing?.[axis];
  return mode === "fill" || mode === "fit-content" || mode === "max-content";
}

function collectOverrideCaveats(occurrences: readonly DesignElement[]): string[] {
  if (occurrences.length < 2) return [];
  const trees = occurrences.map((occ) => flattenSubtree(occ));
  const caveats: string[] = [];
  let hasFixedChildSizeDiff = false;
  let hasRootSizeDiff = false;
  let hasPathDiff = false;
  const base = trees[0];
  const baseDisplay = (base[0] as unknown as { display?: string }).display;
  const isAutoLayoutRoot = baseDisplay === "flex" || baseDisplay === "grid";

  for (let i = 1; i < trees.length; i += 1) {
    const cur = trees[i];
    for (let j = 0; j < Math.min(base.length, cur.length); j += 1) {
      const a = base[j];
      const b = cur[j];
      const widthDiff = Math.abs((a.width ?? 0) - (b.width ?? 0)) > 1;
      const heightDiff = Math.abs((a.height ?? 0) - (b.height ?? 0)) > 1;
      if (j === 0) {
        if (widthDiff || heightDiff) hasRootSizeDiff = true;
      } else {
        const fixedWidthDiff = widthDiff && !isResponsiveAxis(a, "width") && !isResponsiveAxis(b, "width");
        const fixedHeightDiff = heightDiff && !isResponsiveAxis(a, "height") && !isResponsiveAxis(b, "height");
        if (fixedWidthDiff || fixedHeightDiff) hasFixedChildSizeDiff = true;
      }
      if (a.type === "path" && b.type === "path") {
        const ad = (a as { d?: string }).d;
        const bd = (b as { d?: string }).d;
        if (ad !== bd) hasPathDiff = true;
      }
    }
  }
  if (hasFixedChildSizeDiff) {
    caveats.push("fixed child sizes differ; make the master display: flex with fill/fit-content children and set sizeOverride: true on instances");
  } else if (hasRootSizeDiff && !isAutoLayoutRoot) {
    caveats.push("instance sizes differ; use display: flex with fill/fit-content children on the master and sizeOverride: true on instances");
  }
  if (hasPathDiff) caveats.push("vector path glyphs differ; wrap icons as component instances to swap via componentId");
  return caveats;
}

export function reuseSuggestions(doc: DesignDocument): ReuseSuggestion[] {
  const out: ReuseSuggestion[] = [];
  const pages = Array.isArray(doc.pages) && doc.pages.length > 0 ? doc.pages : [];
  for (const page of pages) collectPageSuggestions(page, out);
  return out;
}
