import { useMemo } from "preact/hooks";
import type { ComponentSetElement, DesignDocument, DesignElement, InstanceElement, TextElement } from "../../core/dsl/types";
import { CANVAS_COMPONENT, CANVAS_SELECT } from "./canvas-colors";
import { clipsContent } from "../../core/dsl/overflow";
import { buildOnPathGuides } from "../../core/geometry/on-path";
import { getShapeLocalPath } from "../../core/geometry/gradient-utils";
import { isElementInViewport, type ViewportBox } from "../../core/geometry/cull";
import { transformBoundsToAABB } from "../../core/geometry/bounds";
import { elementAABB } from "../../core/geometry/element-bounds";
import { identityMatrix, multiply, translation, type Matrix2D } from "../../core/geometry/matrix";
import { childScrollOffset } from "../../core/geometry/scroll-bounds";
import { elementPivot, elementTransformMatrix } from "../../core/geometry/transforms";
import { isSectionElement } from "../../core/geometry/tree-query";
import { CanvasDefs } from "./CanvasDefs";
import { deviceScale, imageDisplayScale, pixelScale } from "./device-scale";
import { FrameTitleOverlay } from "./FrameTitleOverlay";
import { resolveFrameTitles, type FrameTitleName } from "./frame-titles";
import type { NodeRenderContext } from "./NodeRenderContext";
import { buildReferenceRegistry, findMasterComponentFast } from "./reference-registry";
import { MemoizedSvgNode } from "./SvgNodeRenderer";

interface SpecialClip {
  id: string;
  worldMatrix: Matrix2D;
  pathD: string;
}

interface SpecialItem {
  el: DesignElement;
  parentWorldMatrix: Matrix2D;
  effectiveOpacity: number;
  clips: SpecialClip[];
}

export function isSpecialSvgElement(el: DesignElement): boolean {
  if (el.visible === false) return false;
  if (el.type === "text" && Boolean((el as TextElement).onPath?.pathId)) return true;
  if (
    (typeof el.rotateX === "number" && Math.abs(el.rotateX) > 1e-3) ||
    (typeof el.rotateY === "number" && Math.abs(el.rotateY) > 1e-3)
  ) {
    return true;
  }
  if (el.effects && el.effects.length > 0) {
    for (let i = 0; i < el.effects.length; i++) {
      const ef = el.effects[i];
      if (!ef || ef.enabled === false) continue;
      if (ef.type === "liquid-glass" || ef.type === "tear") return true;
    }
  }
  return false;
}

function collectSubtreeIds(el: DesignElement, out: Set<string>): void {
  out.add(el.id);
  const kids = (el as { children?: DesignElement[] }).children;
  if (!kids || kids.length === 0) return;
  for (let i = 0; i < kids.length; i++) {
    collectSubtreeIds(kids[i], out);
  }
}

export function collectSpecialSvgNodeIds(elements: readonly DesignElement[]): Set<string> | null {
  const out = new Set<string>();
  const walk = (list: readonly DesignElement[]) => {
    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      if (!el || el.visible === false) continue;
      if (isSpecialSvgElement(el)) {
        collectSubtreeIds(el, out);
        continue;
      }
      const kids = (el as { children?: DesignElement[] }).children;
      if (kids && kids.length > 0 && el.type !== "boolean") {
        walk(kids);
      }
    }
  };
  walk(elements);
  return out.size > 0 ? out : null;
}

function collectSpecialItems(
  list: readonly DesignElement[],
  parentMatrix: Matrix2D,
  parentOpacity: number,
  parentClips: SpecialClip[],
  out: SpecialItem[]
): void {
  for (let i = 0; i < list.length; i++) {
    const el = list[i];
    if (!el || el.visible === false) continue;

    if (isSpecialSvgElement(el)) {
      out.push({
        el,
        parentWorldMatrix: parentMatrix,
        effectiveOpacity: parentOpacity,
        clips: parentClips
      });
      continue;
    }

    if (
      (el.type === "frame" || el.type === "component" || el.type === "componentSet") &&
      el.children &&
      el.children.length > 0
    ) {
      const w = Number.isFinite(el.width) ? el.width : 0;
      const h = Number.isFinite(el.height) ? el.height : 0;
      const x = Number.isFinite(el.x) ? el.x : 0;
      const y = Number.isFinite(el.y) ? el.y : 0;
      const pivot = elementPivot(el, w, h);
      const localTransform = elementTransformMatrix(el, pivot.x, pivot.y);
      const localOrigin = multiply(localTransform, translation(x, y));
      const worldMatrix = multiply(parentMatrix, localOrigin);
      const opacity = typeof el.opacity === "number" ? el.opacity : 1;
      const effectiveOpacity = parentOpacity * opacity;

      const clipped = el.type !== "componentSet" && clipsContent(el);
      const shapeD = clipped ? getShapeLocalPath(el) : "";
      const childClips =
        clipped && shapeD
          ? [...parentClips, { id: `sp_clip_${el.id}`, worldMatrix, pathD: shapeD }]
          : parentClips;

      const sx = (el as { scrollX?: number }).scrollX || 0;
      const sy = (el as { scrollY?: number }).scrollY || 0;
      const hasScroll = (sx !== 0 || sy !== 0) && clipped;

      if (!hasScroll) {
        collectSpecialItems(el.children, worldMatrix, effectiveOpacity, childClips, out);
      } else {
        for (const child of el.children) {
          const { offsetX, offsetY } = childScrollOffset(child, el as any, sx, sy);
          const childBase =
            offsetX !== 0 || offsetY !== 0
              ? multiply(worldMatrix, translation(offsetX, offsetY))
              : worldMatrix;
          collectSpecialItems([child], childBase, effectiveOpacity, childClips, out);
        }
      }
    }
  }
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
  zoom: number;
  tiltGesture?: boolean;
  viewportBox?: ViewportBox | null;
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  activeTool: string;
  dragOverFrameId: string | null;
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
  allElements,
  doc,
  docRef,
  zoom,
  tiltGesture = false,
  viewportBox = null,
  selectedIds,
  setSelectedIds,
  activeTool,
  dragOverFrameId,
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

  const specialItems = useMemo(() => {
    const out: SpecialItem[] = [];
    collectSpecialItems(elements, identityMatrix(), 1, [], out);
    return out;
  }, [elements]);

  const hasSpecial = specialItems.length > 0;
  const onPathGuides = useMemo(
    () => (hasSpecial ? buildOnPathGuides(allElements) : new Map()),
    [hasSpecial, allElements]
  );

  const titleName: FrameTitleName = (el) => {
    if (el.type !== "instance") return el.name || "";
    const inst = el as InstanceElement;
    const master = findMasterComponentFast(docRef.current, inst.componentId, registry);
    return inst.name || master?.name || "Instance";
  };

  const titles = useMemo(() => resolveFrameTitles(elements, zoom, titleName), [elements, zoom, doc, registry]);

  const titledItems = useMemo(() => {
    if (titles.size === 0) return [];
    return elements.filter((item) => {
      if (!titles.has(item.id)) return false;
      if (!viewportBox || selectedIds.has(item.id) || isSectionElement(item)) return true;
      return isElementInViewport(elementAABB(item), viewportBox);
    });
  }, [elements, titles, viewportBox, selectedIds]);

  const uniqueClips = new Map<string, SpecialClip>();
  for (const item of specialItems) {
    for (const clip of item.clips) {
      if (!uniqueClips.has(clip.id)) uniqueClips.set(clip.id, clip);
    }
  }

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
    onPathGuides,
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

  const specialSubtreeFlat = useMemo(() => {
    if (!hasSpecial) return [];
    const flat: DesignElement[] = [];
    const walk = (el: DesignElement) => {
      flat.push(el);
      const kids = (el as { children?: DesignElement[] }).children;
      if (kids) {
        for (const k of kids) walk(k);
      }
    };
    for (const item of specialItems) walk(item.el);
    return flat;
  }, [hasSpecial, specialItems]);

  return (
    <>
      {hasSpecial && (
        <g data-canvas-special-svg="true">
          <CanvasDefs
            allElements={specialSubtreeFlat}
            viewportBox={null}
            selectedIds={selectedIds}
            viewScale={deviceScale(zoom)}
            imageScale={imageDisplayScale(zoom)}
            pixelScale={pixelScale(zoom)}
            assets={doc.assets}
            docRef={docRef}
            onPathGuides={onPathGuides}
            defsPrefix=""
          />
          {uniqueClips.size > 0 && (
            <defs>
              {[...uniqueClips.values()].map((clip) => (
                <clipPath key={clip.id} id={clip.id}>
                  <path d={clip.pathD} transform={matrixAttr(clip.worldMatrix)} />
                </clipPath>
              ))}
            </defs>
          )}
          {specialItems.map(({ el, parentWorldMatrix, effectiveOpacity, clips }) => {
            if (el.type === "text" && editingCanvasTextId === el.id) return null;
            if (viewportBox && !selectedIds.has(el.id) && !(el as TextElement).onPath?.pathId) {
              const box = transformBoundsToAABB(elementAABB(el), parentWorldMatrix);
              if (box && !isElementInViewport(box, viewportBox)) return null;
            }
            let content: preact.VNode = (
              <g
                transform={matrixAttr(parentWorldMatrix)}
                opacity={effectiveOpacity < 1 ? effectiveOpacity : undefined}
              >
                <MemoizedSvgNode
                  el={el}
                  isSelected={selectedIds.has(el.id)}
                  isDragOver={dragOverFrameId === el.id}
                  isEditingText={editingCanvasTextId === el.id}
                  isEditingPath={editingPathId === el.id}
                  isMaskStencil={false}
                  ctx={ctx}
                />
              </g>
            );
            for (let i = clips.length - 1; i >= 0; i--) {
              content = <g clipPath={`url(#${clips[i].id})`}>{content}</g>;
            }
            return <g key={el.id}>{content}</g>;
          })}
        </g>
      )}
      {elements.map((el) => {
        if (el.type !== "componentSet" || el.visible === false) return null;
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
      {titledItems.length > 0 && (
        <FrameTitleOverlay items={titledItems} titles={titles} ctx={ctx} />
      )}
    </>
  );
}
