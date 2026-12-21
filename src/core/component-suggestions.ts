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
const MIN_NODES = 2;
const MAX_SUGGESTIONS_PER_PAGE = 4;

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
    { size: number; occurrences: Array<{ id: string; name: string; type: string; ids: string[] }> }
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
        ids: shape.ids
      });
    }
    return shape;
  };

  for (const child of page.children ?? []) walk(child);

  const candidates = [...groups.values()]
    .filter((group) => {
      const count = group.occurrences.length;
      if (count < 2) return false;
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
    out.push({
      elementId: first.id,
      code: "component-candidate",
      message: `Repeated structure: ${uncovered.length} elements share the same ${group.size}-layer structure as ${label} (matches: ${others.join(", ")}${more}). Run: @extract #${first.id} as #${masterId} to 'Components'; then @swap ${others[0]} of #${masterId};`
    });
    for (const occ of uncovered) for (const id of occ.ids) covered.add(id);
    emitted += 1;
  }
}

export function reuseSuggestions(doc: DesignDocument): ReuseSuggestion[] {
  const out: ReuseSuggestion[] = [];
  const pages = Array.isArray(doc.pages) && doc.pages.length > 0 ? doc.pages : [];
  for (const page of pages) collectPageSuggestions(page, out);
  return out;
}
