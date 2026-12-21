import type { DesignDocument, DesignElement, Page } from "../../../core/dsl/types";

interface FlatNode {
  pageId: string;
  parentId: string | null;
  el: DesignElement;
}

export interface NodeDiff {
  id: string;
  name: string;
  type: string;
  pageId: string;
  structure?: string[];
  geometry?: Record<string, { from: unknown; to: unknown }>;
  style?: string[];
}

export interface IdDiff {
  added: string[];
  removed: string[];
  modified: string[];
}

export interface DocumentDiffResult {
  pages: IdDiff;
  tokens: IdDiff;
  styles: IdDiff;
  assets: IdDiff;
  elements: {
    added: { id: string; name: string; type: string; pageId: string }[];
    removed: { id: string; name: string; type: string; pageId: string }[];
    modified: NodeDiff[];
  };
}

function flattenDoc(doc: DesignDocument): Map<string, FlatNode> {
  const map = new Map<string, FlatNode>();
  const walk = (els: DesignElement[], pageId: string, parentId: string | null) => {
    for (const el of els) {
      map.set(el.id, { pageId, parentId, el });
      if ("children" in el && Array.isArray(el.children)) {
        walk(el.children, pageId, el.id);
      }
    }
  };
  for (const page of doc.pages) {
    walk(page.children, page.id, null);
  }
  return map;
}

function diffById<T extends { id: string }>(a: readonly T[] = [], b: readonly T[] = []): IdDiff {
  const mapA = new Map(a.map((item) => [item.id, item]));
  const mapB = new Map(b.map((item) => [item.id, item]));
  const added: string[] = [];
  const removed: string[] = [];
  const modified: string[] = [];
  for (const [id, itemB] of mapB) {
    const itemA = mapA.get(id);
    if (!itemA) added.push(id);
    else if (JSON.stringify(itemA) !== JSON.stringify(itemB)) modified.push(id);
  }
  for (const id of mapA.keys()) {
    if (!mapB.has(id)) removed.push(id);
  }
  return { added, removed, modified };
}

const GEOMETRY_KEYS = ["x", "y", "width", "height", "rotation"] as const;
const STYLE_KEYS = [
  "fills",
  "strokes",
  "effects",
  "opacity",
  "style",
  "layout",
  "display",
  "flex-direction",
  "padding",
  "gap",
  "sizing",
  "align",
  "justify",
  "borderRadius",
  "cornerRadius",
  "blendMode",
  "overflow"
] as const;

function diffNodes(a: FlatNode, b: FlatNode): NodeDiff | null {
  const structure: string[] = [];
  if (a.pageId !== b.pageId) structure.push(`page: ${a.pageId} -> ${b.pageId}`);
  if (a.parentId !== b.parentId) structure.push(`parent: ${a.parentId ?? "root"} -> ${b.parentId ?? "root"}`);
  if (a.el.type !== b.el.type) structure.push(`type: ${a.el.type} -> ${b.el.type}`);
  if (a.el.name !== b.el.name) structure.push(`name: ${a.el.name} -> ${b.el.name}`);

  const geometry: Record<string, { from: unknown; to: unknown }> = {};
  const elA = a.el as unknown as Record<string, unknown>;
  const elB = b.el as unknown as Record<string, unknown>;
  for (const k of GEOMETRY_KEYS) {
    if (JSON.stringify(elA[k]) !== JSON.stringify(elB[k])) {
      geometry[k] = { from: elA[k], to: elB[k] };
    }
  }

  const style: string[] = [];
  for (const k of STYLE_KEYS) {
    if (JSON.stringify(elA[k]) !== JSON.stringify(elB[k])) {
      style.push(k);
    }
  }
  if ("content" in a.el && "content" in b.el && a.el.content !== b.el.content) {
    structure.push("content");
  }

  if (structure.length === 0 && Object.keys(geometry).length === 0 && style.length === 0) {
    return null;
  }
  return {
    id: b.el.id,
    name: b.el.name ?? "",
    type: b.el.type,
    pageId: b.pageId,
    ...(structure.length > 0 ? { structure } : {}),
    ...(Object.keys(geometry).length > 0 ? { geometry } : {}),
    ...(style.length > 0 ? { style } : {})
  };
}

export function diffDocuments(docA: DesignDocument, docB: DesignDocument): DocumentDiffResult {
  const pages = diffById<Page>(docA.pages, docB.pages);
  const tokens = diffById(docA.tokens, docB.tokens);
  const styles = diffById(docA.styles, docB.styles);
  const assets = diffById(docA.assets, docB.assets);

  const nodesA = flattenDoc(docA);
  const nodesB = flattenDoc(docB);
  const added: { id: string; name: string; type: string; pageId: string }[] = [];
  const removed: { id: string; name: string; type: string; pageId: string }[] = [];
  const modified: NodeDiff[] = [];

  for (const [id, nodeB] of nodesB) {
    const nodeA = nodesA.get(id);
    if (!nodeA) {
      added.push({ id, name: nodeB.el.name ?? "", type: nodeB.el.type, pageId: nodeB.pageId });
    } else {
      const d = diffNodes(nodeA, nodeB);
      if (d) modified.push(d);
    }
  }
  for (const [id, nodeA] of nodesA) {
    if (!nodesB.has(id)) {
      removed.push({ id, name: nodeA.el.name ?? "", type: nodeA.el.type, pageId: nodeA.pageId });
    }
  }

  return { pages, tokens, styles, assets, elements: { added, removed, modified } };
}
