import { DesignDocument, DesignElement } from "../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../core/dsl/document-ops";
import { relayoutDocumentTree } from "../../core/compile";
import { instanceSizeResolver } from "../../core/interactions/instance-size";
import { clearHeldMasters } from "../../core/interactions/detached-masters";
import { perfClear, perfTotals } from "../../core/perf";
import { getPresentStages } from "../../core/engine/active-scene";
import { compileRenderScene, type RenderNode } from "../../core/engine/scene-graph";
import { hitTestScene } from "../../core/engine/hit-test";
import { transformBoundsToAABB } from "../../core/geometry/bounds";

export interface UseTestBridgeOptions {
  docRef: { current: DesignDocument };
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  commitSnapshot: (doc: DesignDocument) => void;
  undo: () => void;
  redo: () => void;
}

let live: UseTestBridgeOptions | null = null;
let installed = false;

function activeScene() {
  const doc = live!.docRef.current;
  return compileRenderScene(doc, getActivePage(doc).children);
}

function stageScreenMatrix(): DOMMatrix | null {
  const stage = document.querySelector("[data-canvas-root] [data-stage-transform]") as SVGGElement | null;
  if (!stage || typeof stage.getScreenCTM !== "function") return null;
  return stage.getScreenCTM();
}

function projectBounds(m: DOMMatrix, minX: number, minY: number, maxX: number, maxY: number) {
  const corners = [
    [minX, minY],
    [maxX, minY],
    [maxX, maxY],
    [minX, maxY]
  ];
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const [x, y] of corners) {
    const p = new DOMPoint(x, y).matrixTransform(m);
    left = Math.min(left, p.x);
    top = Math.min(top, p.y);
    right = Math.max(right, p.x);
    bottom = Math.max(bottom, p.y);
  }
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

interface InkBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function isPaintedSelf(node: RenderNode): boolean {
  if (node.isMask) return false;
  if (node.fills.length > 0 || node.strokes.length > 0 || node.effects.length > 0) return true;
  return (
    node.type === "text" ||
    node.type === "line" ||
    node.type === "arrow" ||
    node.type === "video" ||
    node.type === "html"
  );
}

function nodeContentBounds(scene: ReturnType<typeof activeScene>, n: RenderNode): InkBounds {
  if (n.type === "text" && scene.onPathGuides.has(n.id) && n.width > 0 && n.height > 0) {
    const box = transformBoundsToAABB({ x: 0, y: 0, width: n.width, height: n.height }, n.worldMatrix);
    if (box) {
      return { minX: box.x, minY: box.y, maxX: box.x + box.width, maxY: box.y + box.height };
    }
  }
  return { minX: n.minX, minY: n.minY, maxX: n.maxX, maxY: n.maxY };
}

function inkBoundsOf(scene: ReturnType<typeof activeScene>, node: RenderNode, paint: boolean): InkBounds | null {
  let bounds: InkBounds | null = null;
  const add = (n: RenderNode) => {
    const next: InkBounds = paint
      ? { minX: n.paintMinX, minY: n.paintMinY, maxX: n.paintMaxX, maxY: n.paintMaxY }
      : nodeContentBounds(scene, n);
    if (!bounds) {
      bounds = next;
      return;
    }
    bounds = {
      minX: Math.min(bounds.minX, next.minX),
      minY: Math.min(bounds.minY, next.minY),
      maxX: Math.max(bounds.maxX, next.maxX),
      maxY: Math.max(bounds.maxY, next.maxY)
    };
  };
  if (isPaintedSelf(node)) add(node);
  for (let i = node.index + 1; i <= node.subtreeEndIndex; i++) {
    const child = scene.nodes[i];
    if (!child || child.isMask) continue;
    if (isPaintedSelf(child)) add(child);
  }
  return bounds ?? { minX: node.minX, minY: node.minY, maxX: node.maxX, maxY: node.maxY };
}

function screenBoxOf(node: RenderNode, scene: ReturnType<typeof activeScene>, paint = false) {
  const m = stageScreenMatrix();
  if (!m) return null;
  const bounds = inkBoundsOf(scene, node, paint) ?? {
    minX: node.minX,
    minY: node.minY,
    maxX: node.maxX,
    maxY: node.maxY
  };
  return projectBounds(m, bounds.minX, bounds.minY, bounds.maxX, bounds.maxY);
}

function serializeNode(node: RenderNode) {
  const elAny = node.el as unknown as Record<string, unknown>;
  return {
    id: node.id,
    type: node.type,
    x: node.el.x,
    y: node.el.y,
    width: node.width,
    height: node.height,
    rotation: node.el.rotation ?? 0,
    worldMatrix: node.worldMatrix,
    paintMinX: node.paintMinX,
    paintMinY: node.paintMinY,
    paintMaxX: node.paintMaxX,
    paintMaxY: node.paintMaxY,
    opacity: node.effectiveOpacity,
    blendMode: node.blendMode,
    fills: JSON.parse(JSON.stringify(node.fills ?? [])),
    strokes: JSON.parse(JSON.stringify(node.strokes ?? [])),
    effects: JSON.parse(JSON.stringify(node.effects ?? [])),
    interactions: elAny.interactions ? JSON.parse(JSON.stringify(elAny.interactions)) : undefined,
    textColor: (elAny.style as { color?: string } | undefined)?.color,
    textDecoration: (elAny.style as { textDecoration?: string[] } | undefined)?.textDecoration,
    textContent: typeof elAny.content === "string" ? elAny.content : undefined,
    painted: isPaintedSelf(node),
    shapePathD: node.shapePathD,
    fillRule: node.fillRule
  };
}

function findPresentNode(id: string) {
  const stages = getPresentStages();
  for (let i = stages.length - 1; i >= 0; i--) {
    const st = stages[i];
    const node = st.scene.byId.get(id);
    if (node) return { st, node };
  }
  return null;
}

function presentScreenBoxOf(id: string, paint = false) {
  const hit = findPresentNode(id);
  if (!hit) return null;
  const { st, node } = hit;
  const rect = st.el.getBoundingClientRect();
  const bounds = inkBoundsOf(st.scene, node, paint) ?? {
    minX: node.minX,
    minY: node.minY,
    maxX: node.maxX,
    maxY: node.maxY
  };
  const left = rect.left + st.pan.x + bounds.minX * st.zoom;
  const top = rect.top + st.pan.y + bounds.minY * st.zoom;
  const right = rect.left + st.pan.x + bounds.maxX * st.zoom;
  const bottom = rect.top + st.pan.y + bounds.maxY * st.zoom;
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

function installBridge(): void {
  (window as any).__FISH_BRIDGE__ = {
    getDoc: () => live!.docRef.current,
    getElements: () => getActivePage(live!.docRef.current).children,
    applyDoc: (newDoc: DesignDocument) => {
      clearHeldMasters();
      const cur = getActivePage(newDoc);
      live!.commitSnapshot(
        updateActivePageElements(
          newDoc,
          relayoutDocumentTree(cur.children, instanceSizeResolver(newDoc))
        )
      );
    },
    setElements: (elements: DesignElement[], patch: Partial<DesignDocument> = {}) => {
      clearHeldMasters();
      const base: DesignDocument = { ...live!.docRef.current, ...patch };
      live!.commitSnapshot(
        updateActivePageElements(
          base,
          relayoutDocumentTree(elements, instanceSizeResolver(base))
        )
      );
    },
    insertElement: (el: DesignElement) => {
      const cur = getActivePage(live!.docRef.current);
      live!.commitSnapshot(updateActivePageElements(live!.docRef.current, [...cur.children, el]));
    },
    selectElement: (id: string) => live!.setSelectedIds(new Set([id])),
    selectElements: (ids: string[]) => live!.setSelectedIds(new Set(ids)),
    getSelectedIds: () => Array.from(live!.selectedIds),
    perf: () => perfTotals(),
    perfClear: () => perfClear(),
    undo: () => live!.undo(),
    redo: () => live!.redo(),
    getScene: () => {
      const scene = activeScene();
      return scene.nodes.map((n) => ({ id: n.id, type: n.type, isDerived: n.isDerived }));
    },
    getPaintedIds: () => activeScene().nodes.map((n) => n.id),
    getPresentElementIds: () => {
      const ids: string[] = [];
      for (const st of getPresentStages()) {
        for (const n of st.scene.nodes) ids.push(n.id);
      }
      return ids;
    },
    getPresentScreenBox: (id: string) => presentScreenBoxOf(id, false),
    getPresentNodeInfo: (id: string) => {
      const hit = findPresentNode(id);
      return hit ? serializeNode(hit.node) : null;
    },
    getScreenBox: (id: string) => {
      const presentBox = presentScreenBoxOf(id, false);
      if (presentBox) return presentBox;
      const scene = activeScene();
      const node = scene.byId.get(id);
      return node ? screenBoxOf(node, scene) : null;
    },
    getScreenPaintBox: (id: string) => {
      const presentBox = presentScreenBoxOf(id, true);
      if (presentBox) return presentBox;
      const scene = activeScene();
      const node = scene.byId.get(id);
      return node ? screenBoxOf(node, scene, true) : null;
    },
    getScreenBoxes: (ids: string[]) => {
      const scene = activeScene();
      const out: Record<string, ReturnType<typeof screenBoxOf>> = {};
      for (const id of ids) {
        const presentBox = presentScreenBoxOf(id, false);
        if (presentBox) {
          out[id] = presentBox;
          continue;
        }
        const node = scene.byId.get(id);
        out[id] = node ? screenBoxOf(node, scene) : null;
      }
      return out;
    },
    getNodeInfo: (id: string) => {
      const presentHit = findPresentNode(id);
      if (presentHit) return serializeNode(presentHit.node);
      const node = activeScene().byId.get(id);
      return node ? serializeNode(node) : null;
    },
    hitTestAt: (clientX: number, clientY: number) => {
      const m = stageScreenMatrix();
      if (!m) return null;
      const local = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
      const scene = activeScene();
      const zoom = Math.max(1e-4, m.a);
      const hit = hitTestScene(scene, local.x, local.y, { zoom, allowDerived: true });
      return hit ? hit.id : null;
    },
    getView: () => {
      const m = stageScreenMatrix();
      const root = document.querySelector("[data-canvas-root]") as HTMLElement | null;
      const rect = root ? root.getBoundingClientRect() : null;
      if (!m) return root && rect ? { left: rect.left, top: rect.top, zoom: 1, panX: 0, panY: 0 } : null;
      return {
        left: rect ? rect.left : 0,
        top: rect ? rect.top : 0,
        zoom: m.a,
        panX: m.e,
        panY: m.f
      };
    }
  };
}

export function useTestBridge(options: UseTestBridgeOptions) {
  live = options;
  if (installed || typeof window === "undefined") return;
  installed = true;
  installBridge();
}
