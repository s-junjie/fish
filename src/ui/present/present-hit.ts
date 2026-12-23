import type { ComponentElement, DesignDocument, DesignElement, InstanceElement, Interaction } from "../../core/dsl/types";
import type { RenderNode, RenderScene } from "../../core/engine/scene-graph";
import { hitTestScene } from "../../core/engine/hit-test";
import { findMasterComponent } from "../../core/interactions/component-inventory";
import { elementHasStateOverrides } from "../../core/prototype/element-states";

export interface PresentStageHitTarget {
  kind: "main" | "overlay";
  frameId: string | null;
  scene: RenderScene | null;
  container: HTMLElement | null;
  pan: { x: number; y: number };
  zoom: number;
}

export interface PresentHitNode {
  id: string;
  node: RenderNode;
  stage: PresentStageHitTarget;
  interactions: Interaction[];
}

export function effectiveNodeInteractions(el: DesignElement, doc: DesignDocument): Interaction[] {
  const list: Interaction[] = [];
  if (el.interactions && el.interactions.length > 0) {
    list.push(...el.interactions);
  } else if (el.type === "instance") {
    const master = findMasterComponent(doc, (el as InstanceElement).componentId);
    if (master?.interactions?.length) list.push(...master.interactions);
  }
  return list;
}

export function stageClientToWorld(
  stage: PresentStageHitTarget,
  clientX: number,
  clientY: number
): { x: number; y: number } | null {
  if (!stage.container || stage.zoom <= 0) return null;
  const rect = stage.container.getBoundingClientRect();
  if (
    clientX < rect.left ||
    clientX > rect.right ||
    clientY < rect.top ||
    clientY > rect.bottom
  ) {
    return null;
  }
  return {
    x: (clientX - rect.left - stage.pan.x) / stage.zoom,
    y: (clientY - rect.top - stage.pan.y) / stage.zoom
  };
}

export function nodeClientRect(stage: PresentStageHitTarget, node: RenderNode): DOMRect {
  const rect = stage.container?.getBoundingClientRect();
  const ox = (rect?.left ?? 0) + stage.pan.x;
  const oy = (rect?.top ?? 0) + stage.pan.y;
  const left = ox + node.minX * stage.zoom;
  const top = oy + node.minY * stage.zoom;
  const width = Math.max(1, (node.maxX - node.minX) * stage.zoom);
  const height = Math.max(1, (node.maxY - node.minY) * stage.zoom);
  return {
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    toJSON() {
      return { x: left, y: top, width, height };
    }
  };
}

export function hitChainAtPoint(
  stages: readonly PresentStageHitTarget[],
  clientX: number,
  clientY: number,
  doc: DesignDocument
): { stage: PresentStageHitTarget; chain: PresentHitNode[] } | null {
  for (let i = stages.length - 1; i >= 0; i--) {
    const stage = stages[i];
    if (!stage.scene) continue;
    const pt = stageClientToWorld(stage, clientX, clientY);
    if (!pt) continue;
    const hit = hitTestScene(stage.scene, pt.x, pt.y);
    if (!hit) {
      if (stage.kind === "overlay") {
        const rect = stage.container?.getBoundingClientRect();
        if (rect && clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
          return { stage, chain: [] };
        }
      }
      continue;
    }
    const chain: PresentHitNode[] = [];
    let cursor: RenderNode | undefined = hit;
    while (cursor) {
      chain.push({
        id: cursor.id,
        node: cursor,
        stage,
        interactions: effectiveNodeInteractions(cursor.el, doc)
      });
      cursor = cursor.parentIndex >= 0 ? stage.scene.nodes[cursor.parentIndex] : undefined;
    }
    return { stage, chain };
  }
  return null;
}

export function collectSceneStatesAtPoint(
  stages: readonly PresentStageHitTarget[],
  clientX: number,
  clientY: number,
  doc: DesignDocument
): { hover: Set<string>; press: Set<string> } {
  const hover = new Set<string>();
  const press = new Set<string>();
  const res = hitChainAtPoint(stages, clientX, clientY, doc);
  if (!res || !res.stage.scene || res.chain.length === 0) return { hover, press };

  const pathIds = new Set<string>();
  for (const item of res.chain) {
    pathIds.add(item.id);
    const el = item.node.el;
    const master: ComponentElement | null =
      el.type === "instance" ? findMasterComponent(doc, (el as InstanceElement).componentId) : null;
    if (elementHasStateOverrides(el, "hover", master)) hover.add(item.id);
    if (elementHasStateOverrides(el, "pressed", master)) press.add(item.id);
  }

  const scene = res.stage.scene;
  for (let i = 0; i < scene.nodes.length; i++) {
    const n = scene.nodes[i];
    if (!n.el.followParentState) continue;
    const master: ComponentElement | null =
      n.el.type === "instance" ? findMasterComponent(doc, (n.el as InstanceElement).componentId) : null;
    const hasHover = elementHasStateOverrides(n.el, "hover", master);
    const hasPress = elementHasStateOverrides(n.el, "pressed", master);
    if (!hasHover && !hasPress) continue;

    let ownerIdx = n.parentIndex;
    let directNonRoot: RenderNode | null = null;
    let checkedDirect = false;
    let owner: RenderNode | null = null;
    while (ownerIdx >= 0) {
      const p = scene.nodes[ownerIdx];
      const pMaster: ComponentElement | null =
        p.el.type === "instance" ? findMasterComponent(doc, (p.el as InstanceElement).componentId) : null;
      if (elementHasStateOverrides(p.el, "hover", pMaster) || elementHasStateOverrides(p.el, "pressed", pMaster)) {
        owner = p;
        break;
      }
      if (!checkedDirect) {
        checkedDirect = true;
        if (effectiveNodeInteractions(p.el, doc).length > 0) {
          owner = p;
          break;
        }
        if (p.parentIndex >= 0) directNonRoot = p;
      }
      ownerIdx = p.parentIndex;
    }
    const resolvedOwner = owner ?? directNonRoot;
    if (resolvedOwner && pathIds.has(resolvedOwner.id)) {
      if (hasHover) hover.add(n.id);
      if (hasPress) press.add(n.id);
    }
  }

  return { hover, press };
}

export function isPointInteractive(
  stages: readonly PresentStageHitTarget[],
  clientX: number,
  clientY: number,
  doc: DesignDocument
): boolean {
  const res = hitChainAtPoint(stages, clientX, clientY, doc);
  if (!res || res.chain.length === 0) return false;
  for (const item of res.chain) {
    if (item.interactions.length > 0) return true;
    const el = item.node.el;
    const master: ComponentElement | null =
      el.type === "instance" ? findMasterComponent(doc, (el as InstanceElement).componentId) : null;
    if (elementHasStateOverrides(el, "hover", master) || elementHasStateOverrides(el, "pressed", master)) {
      return true;
    }
  }
  return false;
}
