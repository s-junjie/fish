import { buildPropsFromDeclarations, extractStyleBindingOps } from "./values";
import type {
  CompiledBlock,
  DeclaredParentMap,
  DslDiagnostic,
  DslPosition,
  NodeBlock
} from "./types";

export function positionToOpValue(pos: DslPosition | undefined): unknown {
  if (!pos) return undefined;
  return pos.kind === "side-by-side" ? "side-by-side" : { x: pos.x, y: pos.y };
}

export function deriveReadableName(id: string, type: string, content?: unknown): string {
  if (type === "text" && typeof content === "string" && content.trim()) {
    return content.trim().slice(0, 24);
  }
  return id.replace(/[_-]+/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
}

export function normalizePhotoProps(props: Record<string, unknown>): Record<string, unknown> {
  const out = { ...props };
  if (out.photo !== undefined) {
    const val = out.photo;
    delete out.photo;
    if (typeof val === "string" && /^https?:\/\//i.test(val.trim()) && out.url === undefined) {
      out.url = val.trim();
    } else if (out.query === undefined) {
      out.query = val;
    }
  }
  if (out.asset !== undefined) {
    const val = out.asset;
    delete out.asset;
    if (out.assetId === undefined) out.assetId = val;
  }
  return out;
}

export function compileNodeOp(
  node: NodeBlock,
  parentId: string | undefined,
  index: number | undefined,
  props: Record<string, unknown>
): Record<string, unknown> {
  const name = node.name ?? deriveReadableName(node.id, node.type, props.content);
  const posVal = positionToOpValue(node.position);
  if (node.type === "icon") {
    const { position: cssPosition, ...restProps } = props;
    return {
      op: "insert-icon",
      id: node.id,
      name,
      ...(parentId ? { parentId } : {}),
      ...(index !== undefined ? { index } : {}),
      ...(posVal !== undefined ? { position: posVal } : {}),
      ...(cssPosition !== undefined ? { elementProps: { position: cssPosition } } : {}),
      ...restProps
    };
  }
  if (node.type === "photo") {
    const { position: cssPosition, ...restProps } = normalizePhotoProps(props);
    return {
      op: "insert-photo",
      id: node.id,
      name,
      ...(parentId ? { parentId } : {}),
      ...(index !== undefined ? { index } : {}),
      ...(posVal !== undefined ? { position: posVal } : {}),
      ...(cssPosition !== undefined ? { elementProps: { position: cssPosition } } : {}),
      ...restProps
    };
  }
  if (node.type === "video") {
    const { position: cssPosition, ...restProps } = props;
    return {
      op: "insert-video",
      id: node.id,
      name,
      ...(parentId ? { parentId } : {}),
      ...(index !== undefined ? { index } : {}),
      ...(posVal !== undefined ? { position: posVal } : {}),
      ...(cssPosition !== undefined ? { elementProps: { position: cssPosition } } : {}),
      ...restProps
    };
  }
  return {
    op: "insert",
    ...(parentId ? { parentId } : {}),
    ...(index !== undefined ? { index } : {}),
    ...(posVal !== undefined ? { position: posVal } : {}),
    element: {
      id: node.id,
      type: node.type,
      name,
      ...props
    }
  };
}

interface NodeOrderEntry {
  id: string;
  parentId?: string;
  index?: number;
  line: number;
  order: number;
}

export function orderNodeEntries(entries: NodeOrderEntry[], diagnostics: DslDiagnostic[]): string[] {
  const byId = new Map<string, NodeOrderEntry>();
  const childrenOf = new Map<string, NodeOrderEntry[]>();
  const roots: NodeOrderEntry[] = [];
  for (const e of entries) byId.set(e.id, e);

  for (const e of entries) {
    if (e.parentId && byId.has(e.parentId)) {
      const list = childrenOf.get(e.parentId) ?? [];
      list.push(e);
      childrenOf.set(e.parentId, list);
    } else {
      roots.push(e);
    }
  }

  const bySiblingOrder = (a: NodeOrderEntry, b: NodeOrderEntry) => {
    const ai = a.index ?? Number.MAX_SAFE_INTEGER;
    const bi = b.index ?? Number.MAX_SAFE_INTEGER;
    return ai !== bi ? ai - bi : a.order - b.order;
  };
  for (const list of childrenOf.values()) list.sort(bySiblingOrder);

  const state = new Map<string, 0 | 1 | 2>();
  const ordered: string[] = [];
  const visit = (id: string) => {
    const s = state.get(id) ?? 0;
    if (s === 2) return;
    const entry = byId.get(id);
    if (s === 1) {
      diagnostics.push({
        line: entry?.line ?? 1,
        blockId: id,
        severity: "error",
        message: `circular parent/children reference involving #${id}`
      });
      return;
    }
    state.set(id, 1);
    const parentId = entry?.parentId;
    if (parentId && byId.has(parentId)) visit(parentId);
    state.set(id, 2);
    ordered.push(id);
    for (const child of childrenOf.get(id) ?? []) visit(child.id);
  };

  for (const r of roots) visit(r.id);
  for (const e of entries) visit(e.id);
  return ordered;
}

export function flushNodeSegment(
  segment: NodeBlock[],
  diagnostics: DslDiagnostic[],
  outBlocks: CompiledBlock[],
  declaredParentsByPage: DeclaredParentMap
): void {
  if (segment.length === 0) return;
  const nodeInfos = new Map<
    string,
    {
      node: NodeBlock;
      props: Record<string, unknown>;
      childrenIds: string[];
      parentId?: string;
      index?: number;
      order: number;
    }
  >();

  segment.forEach((stmt, order) => {
    const built = buildPropsFromDeclarations(stmt.declarations, diagnostics, stmt.id);
    let parentId = stmt.parentId ?? built.parentId;
    let index = stmt.index ?? built.index;
    if (!parentId) {
      const prior = declaredParentsByPage.get(stmt.page ?? "")?.get(stmt.id);
      if (prior) {
        parentId = prior.parentId;
        if (index === undefined) index = prior.index;
      }
    }
    nodeInfos.set(stmt.id, {
      node: stmt,
      props: built.props,
      childrenIds: built.childrenIds,
      parentId,
      index,
      order
    });
  });

  for (const info of nodeInfos.values()) {
    if (info.childrenIds.length === 0) continue;
    const pageKey = info.node.page ?? "";
    let pageParents = declaredParentsByPage.get(pageKey);
    if (!pageParents) {
      pageParents = new Map();
      declaredParentsByPage.set(pageKey, pageParents);
    }
    info.childrenIds.forEach((childId, childIdx) => {
      if (!pageParents.has(childId)) {
        pageParents.set(childId, { parentId: info.node.id, index: childIdx });
      }
      const child = nodeInfos.get(childId);
      if (child && !child.parentId) {
        child.parentId = info.node.id;
        if (child.index === undefined) child.index = childIdx;
      }
    });
  }

  const orderedIds = orderNodeEntries(
    [...nodeInfos.values()].map((i) => ({
      id: i.node.id,
      parentId: i.parentId,
      index: i.index,
      line: i.node.line,
      order: i.order
    })),
    diagnostics
  );

  for (const id of orderedIds) {
    const info = nodeInfos.get(id);
    if (!info) continue;
    const styleOps = extractStyleBindingOps(info.props, [id]);
    const op = compileNodeOp(info.node, info.parentId, info.index, info.props);
    outBlocks.push({
      blockId: id,
      kind: "node",
      page: info.node.page,
      line: info.node.line,
      ops: [op, ...styleOps],
      createsIds: [id],
      dependsOnIds: info.parentId ? [info.parentId] : []
    });
  }
  segment.length = 0;
}
