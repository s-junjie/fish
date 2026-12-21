import { useMemo } from "preact/hooks";
import type { DesignDocument, DesignElement, Paint, TextElement } from "../../core/dsl/types";
import { buildOnPathGuides } from "../../core/geometry/on-path";
import type { TextEditRange } from "../../core/interactions/text-spans";
import { findNodeById, worldMatrixOf } from "../../core/interactions/component-swap";
import { buildReferenceRegistry } from "./reference-registry";
import type { NodeRenderContext } from "./NodeRenderContext";
import { SvgTextNode } from "./SvgTextNode";

export interface InlineTextEditOverlayProps {
  doc: DesignDocument;
  docRef: { current: DesignDocument };
  allElements: DesignElement[];
  editingCanvasTextId: string;
  zoom: number;
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  activeTool: string;
  canvasTextDraft: string;
  setCanvasTextDraft: (s: string, edit?: TextEditRange) => void;
  canvasTextInputRef: { current: HTMLTextAreaElement | null };
  onElementMouseDown: (e: any, el: DesignElement) => void;
  onStartCanvasTextEdit: (el: TextElement) => void;
  onTextSelect?: (range: { start: number; end: number } | null) => void;
  onCommitCanvasText: () => void;
  onCancelCanvasText: () => void;
  onUndoCanvasText?: () => string | null;
  onRedoCanvasText?: () => string | null;
  onOnPathTextBounds?: (id: string, box: { x: number; y: number; width: number; height: number }) => void;
}

export function InlineTextEditOverlay({
  doc,
  docRef,
  allElements,
  editingCanvasTextId,
  zoom,
  selectedIds,
  setSelectedIds,
  activeTool,
  canvasTextDraft,
  setCanvasTextDraft,
  canvasTextInputRef,
  onElementMouseDown,
  onStartCanvasTextEdit,
  onTextSelect,
  onCommitCanvasText,
  onCancelCanvasText,
  onUndoCanvasText,
  onRedoCanvasText,
  onOnPathTextBounds
}: InlineTextEditOverlayProps) {
  const el = useMemo(() => {
    const found = findNodeById(doc, editingCanvasTextId);
    return found && found.type === "text" ? (found as TextElement) : null;
  }, [doc, editingCanvasTextId]);

  const registry = useMemo(() => buildReferenceRegistry(doc), [doc]);
  const onPathGuides = useMemo(
    () => (el?.onPath?.pathId ? buildOnPathGuides(allElements) : undefined),
    [el?.onPath?.pathId, allElements]
  );

  if (!el) return null;

  const m = worldMatrixOf(doc, el);
  const transform = `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`;

  const rawFills = el.fills ?? [];
  const activeFills: Paint[] =
    el.fillEnabled === false ? [] : rawFills.filter((f) => f && f.enabled !== false);
  const rawStrokes = el.strokes ?? [];
  const activeStrokes = rawStrokes.filter((s: any) => s && s.enabled !== false && s.width > 0);

  const ctx: NodeRenderContext = {
    docRef,
    registry,
    zoom,
    rasterScale: zoom,
    worldBounds: new Map(),
    viewportBox: null,
    selectedIds,
    setSelectedIds,
    activeTool,
    dragOverFrameId: null,
    editingCanvasTextId,
    onPathGuides,
    canvasTextDraft,
    setCanvasTextDraft,
    canvasTextInputRef,
    onElementMouseDown,
    onStartCanvasTextEdit,
    onTextSelect,
    onCommitCanvasText,
    onCancelCanvasText,
    onUndoCanvasText,
    onRedoCanvasText,
    onOnPathTextBounds
  };

  return (
    <g
      data-overlay="true"
      data-inline-text-edit="true"
      data-element-id={el.id}
      transform={transform}
    >
      <SvgTextNode
        el={el}
        isEditingText={true}
        activeFills={activeFills}
        activeStrokes={activeStrokes}
        fillLayerIndex={(f, fallback) => {
          const idx = rawFills.indexOf(f);
          return idx >= 0 ? idx : fallback;
        }}
        strokeLayerIndex={(s, fallback) => {
          const idx = rawStrokes.indexOf(s);
          return idx >= 0 ? idx : fallback;
        }}
        ctx={ctx}
      />
    </g>
  );
}
