import { parseFlatDsl } from "./parser";
import { buildPropsFromDeclarations, extractFishDslFences } from "./values";
import type {
  CompileFlatDslResult,
  CompiledBlock,
  DeclaredParentMap,
  DslDeclaration,
  DslDiagnostic,
  DslPosition,
  NodeBlock
} from "./types";

export { extractFishDslFences };

function positionToOpValue(pos: DslPosition | undefined): unknown {
  if (!pos) return undefined;
  return pos.kind === "side-by-side" ? "side-by-side" : { x: pos.x, y: pos.y };
}

function deriveReadableName(id: string, type: string, content?: unknown): string {
  if (type === "text" && typeof content === "string" && content.trim()) {
    return content.trim().slice(0, 24);
  }
  return id.replace(/[_-]+/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
}

function normalizePhotoProps(props: Record<string, unknown>): Record<string, unknown> {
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

function compileNodeOp(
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

function orderNodeEntries(entries: NodeOrderEntry[], diagnostics: DslDiagnostic[]): string[] {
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

function flushNodeSegment(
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
    const op = compileNodeOp(info.node, info.parentId, info.index, info.props);
    outBlocks.push({
      blockId: id,
      kind: "node",
      page: info.node.page,
      line: info.node.line,
      ops: [op],
      createsIds: [id],
      dependsOnIds: info.parentId ? [info.parentId] : []
    });
  }
  segment.length = 0;
}

export function compileFlatDsl(
  source: string,
  opts?: { initialPage?: string; declaredParents?: DeclaredParentMap }
): CompileFlatDslResult {
  const doc = parseFlatDsl(source, opts?.initialPage);
  const diagnostics: DslDiagnostic[] = [...doc.diagnostics];
  const blocks: CompiledBlock[] = [];
  let pageScope: string | undefined = opts?.initialPage;
  const pendingNodes: NodeBlock[] = [];
  const declaredParentsByPage: DeclaredParentMap = new Map();
  if (opts?.declaredParents) {
    for (const [pageKey, childMap] of opts.declaredParents.entries()) {
      declaredParentsByPage.set(pageKey, new Map(childMap));
    }
  }

  for (const stmt of doc.statements) {
    if (stmt.kind === "node") {
      pendingNodes.push(stmt);
      continue;
    }
    flushNodeSegment(pendingNodes, diagnostics, blocks, declaredParentsByPage);

    if (stmt.kind === "page") {
      pageScope = stmt.page;
      continue;
    }
    if (stmt.kind === "add-page") {
      blocks.push({
        blockId: stmt.id ? `page:${stmt.id}` : `page:${stmt.name}`,
        kind: "add-page",
        line: stmt.line,
        ops: [{ op: "add-page", ...(stmt.id ? { id: stmt.id } : {}), ...(stmt.name ? { name: stmt.name } : {}) }],
        createsIds: [],
        dependsOnIds: []
      });
      pageScope = stmt.name || stmt.id;
      continue;
    }
    if (stmt.kind === "remove-page") {
      blocks.push({
        blockId: stmt.id ? `page:${stmt.id}` : `page:${stmt.page}`,
        kind: "remove-page",
        line: stmt.line,
        ops: [
          {
            op: "remove-page",
            ...(stmt.id ? { id: stmt.id } : {}),
            ...(stmt.page ? { name: stmt.page } : {}),
            ...(stmt.force ? { force: true } : {})
          }
        ],
        createsIds: [],
        dependsOnIds: []
      });
      if (pageScope && (pageScope === stmt.id || pageScope === stmt.page)) {
        pageScope = undefined;
      }
      continue;
    }
    if (stmt.kind === "tokens") {
      const ops: Array<Record<string, unknown>> = [];
      for (const decl of stmt.declarations) {
        const name = decl.name.startsWith("--") ? decl.name.slice(2) : decl.name;
        const pxMatch = /^(-?\d+(?:\.\d+)?)px$/i.exec(decl.value);
        const isNum = /^\-?\d+(?:\.\d+)?$/.test(decl.value) || Boolean(pxMatch);
        ops.push({
          op: "create-token",
          name,
          type: isNum ? "number" : "color",
          value: isNum ? Number(pxMatch ? pxMatch[1] : decl.value) : decl.value,
          ...(stmt.mode ? { mode: stmt.mode } : {})
        });
      }
      blocks.push({
        blockId: stmt.mode ? `:root[theme="${stmt.mode}"]` : ":root",
        kind: "tokens",
        line: stmt.line,
        ops,
        createsIds: [],
        dependsOnIds: []
      });
      continue;
    }
    if (stmt.kind === "patch") {
      const ownDecls = stmt.declarations.filter((d) => !d.overrideTarget);
      const overrideDecls = stmt.declarations.filter((d) => Boolean(d.overrideTarget));
      const { props, childrenIds, parentId } = buildPropsFromDeclarations(ownDecls, diagnostics, stmt.ids[0]);
      if (parentId || (childrenIds.length > 0 && (stmt.ids.length > 1 || (Object.keys(props).length === 0 && overrideDecls.length === 0)))) {
        diagnostics.push({
          line: stmt.line,
          blockId: stmt.ids[0],
          severity: "error",
          message: `${childrenIds.length > 0 ? '"children"' : '"parent"'} cannot be changed inside a patch block`,
          hint: "Use @move #child in #parent [at N]; to reparent or reorder existing elements"
        });
        if (Object.keys(props).length === 0 && overrideDecls.length === 0) continue;
      }
      const ops: Array<Record<string, unknown>> = [];
      if (Object.keys(props).length > 0 || childrenIds.length > 0 || overrideDecls.length === 0) {
        ops.push(
          stmt.ids.length === 1
            ? {
                op: "patch",
                targetId: stmt.ids[0],
                props,
                ...(childrenIds.length > 0 ? { expectedChildren: childrenIds } : {})
              }
            : { op: "batch-patch", targetIds: stmt.ids, props }
        );
      }
      if (overrideDecls.length > 0) {
        for (const instId of stmt.ids) {
          const byTarget = new Map<string, DslDeclaration[]>();
          for (const decl of overrideDecls) {
            const suffix = decl.overrideTarget!
              .split("/")
              .map((s) => s.trim())
              .filter(Boolean)
              .join("_");
            const target = suffix ? `${instId}_${suffix}` : instId;
            const list = byTarget.get(target) ?? [];
            list.push(decl);
            byTarget.set(target, list);
          }
          for (const [targetId, decls] of byTarget.entries()) {
            const builtOv = buildPropsFromDeclarations(decls, diagnostics, instId);
            if (Object.keys(builtOv.props).length > 0) {
              ops.push({
                op: "patch",
                targetId,
                props: builtOv.props,
                allowNoop: true
              });
            }
          }
        }
      }
      blocks.push({
        blockId: stmt.ids[0],
        kind: "patch",
        page: stmt.page,
        line: stmt.line,
        ops,
        createsIds: [],
        dependsOnIds: stmt.ids
      });
      continue;
    }
    if (stmt.kind === "ops") {
      blocks.push({
        blockId: `ops_${stmt.line}`,
        kind: "ops",
        page: stmt.page,
        line: stmt.line,
        ops: stmt.ops,
        createsIds: [],
        dependsOnIds: []
      });
      continue;
    }
    if (stmt.kind === "reset" || stmt.kind === "detach") {
      blocks.push({
        blockId: stmt.id,
        kind: stmt.kind,
        page: stmt.page,
        line: stmt.line,
        ops: [{ op: stmt.kind === "reset" ? "reset-instance" : "detach-instance", targetId: stmt.id }],
        createsIds: [],
        dependsOnIds: [stmt.id]
      });
      continue;
    }
    if (stmt.kind === "add-variant") {
      blocks.push({
        blockId: stmt.id,
        kind: "add-variant",
        page: stmt.page,
        line: stmt.line,
        ops: [{ op: "add-variant", targetId: stmt.id, property: stmt.property }],
        createsIds: [],
        dependsOnIds: [stmt.id]
      });
      continue;
    }
    if (stmt.kind === "replace") {
      const { props, childrenIds } = buildPropsFromDeclarations(stmt.declarations, diagnostics, stmt.id);
      if (childrenIds.length > 0) {
        diagnostics.push({
          line: stmt.line,
          blockId: stmt.id,
          severity: "error",
          message: "@replace cannot declare children",
          hint: "Attach children with following blocks or use @ops [ ... ] with a replace op"
        });
      }
      blocks.push({
        blockId: stmt.id,
        kind: "replace",
        page: stmt.page,
        line: stmt.line,
        ops: [
          {
            op: "replace",
            targetId: stmt.id,
            ...(stmt.parentId ? { parentId: stmt.parentId } : {}),
            ...(stmt.index !== undefined ? { index: stmt.index } : {}),
            ...(stmt.position ? { position: positionToOpValue(stmt.position) } : {}),
            element: { id: stmt.id, type: stmt.type, ...(stmt.name ? { name: stmt.name } : {}), ...props }
          }
        ],
        createsIds: [],
        dependsOnIds: stmt.parentId ? [stmt.parentId] : []
      });
      continue;
    }
    if (stmt.kind === "wrap") {
      blocks.push({
        blockId: `wrap_${stmt.line}`,
        kind: "wrap",
        page: stmt.page,
        line: stmt.line,
        ops: [
          {
            op: "intent",
            intent: stmt.intent,
            targetIds: stmt.targetIds,
            ...(Object.keys(stmt.params).length > 0 ? { params: stmt.params } : {})
          }
        ],
        createsIds: [],
        dependsOnIds: stmt.targetIds
      });
      continue;
    }
    if (stmt.kind === "repeat") {
      blocks.push({
        blockId: `repeat_${stmt.line}`,
        kind: "repeat",
        page: stmt.page,
        line: stmt.line,
        ops: [
          {
            op: "repeat",
            ...(stmt.parentId ? { parentId: stmt.parentId } : {}),
            template: stmt.template,
            ...(stmt.count !== undefined ? { count: stmt.count } : { over: stmt.over }),
            as: stmt.as
          }
        ],
        createsIds: [],
        dependsOnIds: stmt.parentId ? [stmt.parentId] : []
      });
      continue;
    }
    if (stmt.kind === "remove") {
      const removed = new Set(stmt.ids);
      const pageParents = declaredParentsByPage.get(stmt.page ?? "");
      if (pageParents) {
        for (const [childId, entry] of [...pageParents.entries()]) {
          if (removed.has(childId) || removed.has(entry.parentId)) pageParents.delete(childId);
        }
      }
      blocks.push({
        blockId: stmt.ids[0],
        kind: "remove",
        page: stmt.page,
        line: stmt.line,
        ops: [{ op: "remove", targetIds: stmt.ids }],
        createsIds: [],
        dependsOnIds: stmt.ids
      });
      continue;
    }
    if (stmt.kind === "move") {
      blocks.push({
        blockId: stmt.id,
        kind: "move",
        page: stmt.page,
        line: stmt.line,
        ops: [
          {
            op: "move",
            targetId: stmt.id,
            ...(stmt.parentId ? { parentId: stmt.parentId } : {}),
            ...(stmt.index !== undefined ? { index: stmt.index } : {})
          }
        ],
        createsIds: [],
        dependsOnIds: [stmt.id, ...(stmt.parentId ? [stmt.parentId] : [])]
      });
      continue;
    }
    if (stmt.kind === "duplicate") {
      blocks.push({
        blockId: stmt.id,
        kind: "duplicate",
        page: stmt.page,
        line: stmt.line,
        ops: [
          {
            op: "duplicate",
            targetId: stmt.id,
            count: stmt.count,
            ...(stmt.parentId ? { parentId: stmt.parentId } : {}),
            ...(stmt.index !== undefined ? { index: stmt.index } : {})
          }
        ],
        createsIds: [],
        dependsOnIds: [stmt.id, ...(stmt.parentId ? [stmt.parentId] : [])]
      });
      continue;
    }
    if (stmt.kind === "component") {
      blocks.push({
        blockId: stmt.id,
        kind: "component",
        page: stmt.page,
        line: stmt.line,
        ops: [{ op: "make-component", targetId: stmt.id }],
        createsIds: [],
        dependsOnIds: [stmt.id]
      });
      continue;
    }
    if (stmt.kind === "extract") {
      blocks.push({
        blockId: stmt.masterId,
        kind: "extract",
        page: stmt.page,
        line: stmt.line,
        ops: [
          {
            op: "extract-component",
            targetId: stmt.sourceId,
            componentId: stmt.masterId,
            ...(stmt.toPage ? { page: stmt.toPage } : {})
          }
        ],
        createsIds: [stmt.masterId],
        dependsOnIds: [stmt.sourceId]
      });
      continue;
    }
    if (stmt.kind === "swap") {
      const instId = stmt.newId ?? stmt.targetId;
      const ops: Array<Record<string, unknown>> = [
        {
          op: "swap-instance",
          targetId: stmt.targetId,
          ...(stmt.newId ? { id: stmt.newId } : {}),
          componentId: stmt.componentId
        }
      ];
      const byTarget = new Map<string, DslDeclaration[]>();
      for (const decl of stmt.declarations) {
        const suffix = decl.overrideTarget
          ? decl.overrideTarget.split("/").map((s) => s.trim()).filter(Boolean).join("_")
          : "";
        const target = suffix ? `${instId}_${suffix}` : instId;
        const list = byTarget.get(target) ?? [];
        list.push(decl);
        byTarget.set(target, list);
      }
      for (const [targetId, decls] of byTarget.entries()) {
        const { props } = buildPropsFromDeclarations(decls, diagnostics, instId);
        if (Object.keys(props).length > 0) {
          ops.push({ op: "patch", targetId, props });
        }
      }
      blocks.push({
        blockId: instId,
        kind: "swap",
        page: stmt.page,
        line: stmt.line,
        ops,
        createsIds: stmt.newId && stmt.newId !== stmt.targetId ? [stmt.newId] : [],
        dependsOnIds: [stmt.targetId, stmt.componentId]
      });
      continue;
    }
    if (stmt.kind === "variant") {
      blocks.push({
        blockId: stmt.id,
        kind: "variant",
        page: stmt.page,
        line: stmt.line,
        ops: [{ op: "make-variant", targetId: stmt.id, property: stmt.property, value: stmt.value }],
        createsIds: [],
        dependsOnIds: [stmt.id]
      });
      continue;
    }
    if (stmt.kind === "boolean") {
      blocks.push({
        blockId: stmt.id,
        kind: "boolean",
        page: stmt.page,
        line: stmt.line,
        ops: [
          {
            op: "boolean",
            intent: stmt.operation,
            targetIds: stmt.sources,
            id: stmt.id,
            ...(stmt.name ? { name: stmt.name } : {})
          }
        ],
        createsIds: [stmt.id],
        dependsOnIds: stmt.sources
      });
      continue;
    }
    if (stmt.kind === "instance") {
      const prior = !stmt.parentId ? declaredParentsByPage.get(stmt.page ?? "")?.get(stmt.id) : undefined;
      const instParentId = stmt.parentId ?? prior?.parentId;
      const instIndex = stmt.index ?? prior?.index;
      const ops: Array<Record<string, unknown>> = [
        {
          op: "instantiate",
          id: stmt.id,
          componentId: stmt.componentId,
          ...(instParentId ? { parentId: instParentId } : {}),
          ...(instIndex !== undefined ? { index: instIndex } : {}),
          ...(stmt.position ? { position: positionToOpValue(stmt.position) } : {})
        }
      ];
      const byTarget = new Map<string, DslDeclaration[]>();
      for (const decl of stmt.declarations) {
        const suffix = decl.overrideTarget
          ? decl.overrideTarget.split("/").map((s) => s.trim()).filter(Boolean).join("_")
          : "";
        const target = suffix ? `${stmt.id}_${suffix}` : stmt.id;
        const list = byTarget.get(target) ?? [];
        list.push(decl);
        byTarget.set(target, list);
      }
      for (const [targetId, decls] of byTarget.entries()) {
        const { props } = buildPropsFromDeclarations(decls, diagnostics, stmt.id);
        if (Object.keys(props).length > 0) {
          ops.push({
            op: "patch",
            targetId,
            props,
            ...(targetId !== stmt.id ? { allowNoop: true } : {})
          });
        }
      }
      blocks.push({
        blockId: stmt.id,
        kind: "instance",
        page: stmt.page,
        line: stmt.line,
        ops,
        createsIds: [stmt.id],
        dependsOnIds: [stmt.componentId, ...(instParentId ? [instParentId] : [])]
      });
    }
  }

  flushNodeSegment(pendingNodes, diagnostics, blocks, declaredParentsByPage);
  return { blocks, diagnostics, pageScope, declaredParents: declaredParentsByPage };
}
