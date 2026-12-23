import { useMemo, useRef } from "preact/hooks";
import { measureOnPathTextBounds } from "../../core/engine/canvas2d-on-path";
import type { ComponentSetElement, DesignDocument, DesignElement, InstanceElement, TextElement } from "../../core/dsl/types";
import { CANVAS_COMPONENT, CANVAS_SELECT } from "./canvas-colors";
import { isElementInViewport, type ViewportBox } from "../../core/geometry/cull";
import { elementAABB } from "../../core/geometry/element-bounds";
import type { Matrix2D } from "../../core/geometry/matrix";
import { isSectionElement } from "../../core/geometry/tree-query";
import { deviceScale } from "./device-scale";
import { FrameTitleOverlay } from "./FrameTitleOverlay";
import { resolveFrameTitles, type FrameTitleName } from "./frame-titles";
import type { NodeRenderContext } from "./NodeRenderContext";
import type { RenderScene } from "../../core/engine/scene-graph";
import { buildReferenceRegistry, findMasterComponentFast } from "./reference-registry";

export function isSpecialSvgElement(_el: DesignElement): boolean {
  return false;
}

export function collectSpecialSvgNodeIds(
  _elements: readonly DesignElement[],
  _doc?: DesignDocument,
  _scene?: RenderScene | null
): Set<string> | null {
  return null;
}

export function collectPromotedOverlayIds(_scene: RenderScene | null | undefined): Set<string> | null {
  return null;
}

export function collectOverlayHiddenIds(
  _elements: readonly DesignElement[],
  _doc?: DesignDocument,
  _scene?: RenderScene | null,
  _precomputedPromoted?: ReadonlySet<string> | null
): Set<string> | null {
  return null;
}

function matrixAttr(m: Matrix2D): string | undefined {
  if (m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.e === 0 && m.f === 0) {
    return undefined;
  }
  return `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`;
}

export interface CanvasChromeAndSpecialOverlayProps {
  elements: DesignElement[];
  allElements: DesignElement[];
  doc: DesignDocument;
  docRef: { current: DesignDocument };
  scene?: RenderScene | null;
  promotedIds?: ReadonlySet<string> | null;
  zoom: number;
  tiltGesture?: boolean;
  viewportBox?: ViewportBox | null;
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  activeTool: string;
  dragOverFrameId: string | null;
  isDraggingElement?: boolean;
  editingCanvasTextId: string | null;
  editingPathId?: string | null;
  prototypeMode?: boolean;
  booleanPreview?: boolean;
  onElementMouseDown: (e: any, el: DesignElement) => void;
  onSetStartFrame?: (id: string) => void;
  onStartCanvasTextEdit: (el: TextElement) => void;
  onOnPathTextBounds?: (id: string, box: { x: number; y: number; width: number; height: number }) => void;
}

const noop = () => {};
const NO_REF: { current: HTMLTextAreaElement | null } = { current: null };

export function CanvasChromeAndSpecialOverlay({
  elements,
  doc,
  docRef,
  scene = null,
  zoom,
  tiltGesture = false,
  viewportBox = null,
  selectedIds,
  setSelectedIds,
  activeTool,
  dragOverFrameId,
  isDraggingElement = false,
  editingCanvasTextId,
  editingPathId = null,
  prototypeMode = false,
  booleanPreview = false,
  onElementMouseDown,
  onSetStartFrame,
  onStartCanvasTextEdit,
  onOnPathTextBounds
}: CanvasChromeAndSpecialOverlayProps) {
  const registry = useMemo(() => buildReferenceRegistry(doc), [doc]);

  const titleName: FrameTitleName = (el) => {
    if (el.type !== "instance") return el.name || "";
    const inst = el as InstanceElement;
    const master = findMasterComponentFast(docRef.current, inst.componentId, registry);
    return inst.name || master?.name || "Instance";
  };

  const lastOnPathRevRef = useRef<number>(-1);
  if (scene && onOnPathTextBounds && scene.onPathGuides.size > 0 && lastOnPathRevRef.current !== scene.revision) {
    lastOnPathRevRef.current = scene.revision;
    const pending: Array<{ id: string; box: { x: number; y: number; width: number; height: number } }> = [];
    for (const [id, guide] of scene.onPathGuides) {
      const node = scene.byId.get(id);
      if (!node || node.type !== "text") continue;
      const el = node.el as TextElement;
      const box = measureOnPathTextBounds(el, guide);
      if (!box) continue;
      if (
        Math.abs((el.x || 0) - box.x) > 1 ||
        Math.abs((el.y || 0) - box.y) > 1 ||
        Math.abs((el.width || 0) - box.width) > 1 ||
        Math.abs((el.height || 0) - box.height) > 1
      ) {
        pending.push({ id, box });
      }
    }
    if (pending.length > 0) {
      queueMicrotask(() => {
        for (const item of pending) onOnPathTextBounds(item.id, item.box);
      });
    }
  }

  const titles = useMemo(() => resolveFrameTitles(elements, zoom, titleName), [elements, zoom, doc, registry]);

  const titledItems = useMemo(() => {
    if (titles.size === 0) return [];
    return elements.filter((item) => {
      if (!titles.has(item.id)) return false;
      if (isDraggingElement && selectedIds.has(item.id)) return false;
      if (!viewportBox || selectedIds.has(item.id) || isSectionElement(item)) return true;
      return isElementInViewport(elementAABB(item), viewportBox);
    });
  }, [elements, titles, viewportBox, selectedIds, isDraggingElement]);

  const ctx: NodeRenderContext = {
    docRef,
    registry,
    zoom,
    tiltGesture,
    rasterScale: deviceScale(zoom),
    worldBounds: new Map(),
    viewportBox,
    selectedIds,
    setSelectedIds,
    activeTool,
    dragOverFrameId,
    editingCanvasTextId,
    editingPathId,
    booleanPreview,
    onPathGuides: new Map(),
    canvasTextDraft: "",
    setCanvasTextDraft: noop,
    canvasTextInputRef: NO_REF,
    onElementMouseDown,
    onSetStartFrame,
    onStartCanvasTextEdit,
    onCommitCanvasText: noop,
    onCancelCanvasText: noop,
    onOnPathTextBounds,
    frameTitles: true,
    presentMode: false,
    startFrameTag: prototypeMode,
    skipFrameTag: prototypeMode,
    defsPrefix: ""
  };

  return (
    <>
      {elements.map((el) => {
        if (el.type !== "componentSet" || el.visible === false) return null;
        if (isDraggingElement && selectedIds.has(el.id)) return null;
        const set = el as ComponentSetElement;
        if (viewportBox && !selectedIds.has(set.id) && !isElementInViewport(elementAABB(set), viewportBox)) {
          return null;
        }
        const isDragOver = dragOverFrameId === set.id;
        return (
          <rect
            key={`cs_outline_${set.id}`}
            data-component-set-outline="true"
            data-drag-over={isDragOver ? "true" : undefined}
            data-collapsed={set.collapsed ? "true" : undefined}
            x={set.x}
            y={set.y}
            width={set.width}
            height={set.height}
            fill="none"
            stroke={isDragOver ? CANVAS_SELECT : CANVAS_COMPONENT}
            pointerEvents="none"
          />
        );
      })}
      {dragOverFrameId && (() => {
        const node = scene?.byId.get(dragOverFrameId);
        if (!node || (node.type !== "frame" && node.type !== "component")) return null;
        return (
          <rect
            key={`drag_over_${node.id}`}
            data-overlay="true"
            data-drag-over-ring="true"
            x={0}
            y={0}
            width={node.width}
            height={node.height}
            transform={matrixAttr(node.worldMatrix)}
            fill="none"
            stroke={node.type === "component" ? CANVAS_COMPONENT : CANVAS_SELECT}
            pointerEvents="none"
          />
        );
      })()}
      {titledItems.length > 0 && (
        <FrameTitleOverlay items={titledItems} titles={titles} ctx={ctx} />
      )}
    </>
  );
}
