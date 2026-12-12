import { useMemo, useRef } from "preact/hooks";
import { DesignElement, TextElement, DesignDocument } from "../../core/dsl/types";
import { OnPathGuide } from "../../core/geometry/on-path";
import type { TextEditRange } from "../../core/interactions/text-spans";
import { ViewportBox } from "../../core/geometry/cull";
import { worldSubtreeBounds } from "../../core/geometry/element-bounds";
import { deviceScale } from "./device-scale";
import { buildReferenceRegistry } from "./reference-registry";
import { NodeRenderContext, SvgNodeProps } from "./NodeRenderContext";
import { SvgNodeRenderer, MemoizedSvgNode, renderNodeList } from "./SvgNodeRenderer";
import { getActiveNumberMode, getActiveTheme } from "../../core/interactions/mode-ops";

export type { NodeRenderContext, SvgNodeProps };
export { SvgNodeRenderer, MemoizedSvgNode, renderNodeList };

const NO_CHANGE: ReadonlySet<string> = new Set();

function useSelectionChangedIds(selectedIds: Set<string>): ReadonlySet<string> {
  const previous = useRef<Set<string> | null>(null);
  return useMemo(() => {
    const before = previous.current;
    previous.current = selectedIds;
    if (!before || before === selectedIds) return NO_CHANGE;
    const changed = new Set<string>();
    for (const id of selectedIds) if (!before.has(id)) changed.add(id);
    for (const id of before) if (!selectedIds.has(id)) changed.add(id);
    return changed.size > 0 ? changed : NO_CHANGE;
  }, [selectedIds]);
}

export interface SvgElementRendererProps {
  onPathGuides?: ReadonlyMap<string, OnPathGuide>;
  elements: DesignElement[];
  boundsElements?: DesignElement[];
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  docRef: { current: DesignDocument };
  theme?: string;
  numberMode?: string;
  zoom: number;
  tiltGesture?: boolean;
  activeTool: string;
  viewportBox?: ViewportBox | null;
  dragOverFrameId: string | null;
  editingCanvasTextId: string | null;
  canvasTextDraft: string;
  setCanvasTextDraft: (s: string, edit?: TextEditRange) => void;
  canvasTextInputRef: { current: HTMLTextAreaElement | null };
  onElementMouseDown: (e: any, el: DesignElement) => void;
  onSetStartFrame?: (id: string) => void;
  onStartCanvasTextEdit: (el: TextElement) => void;
  onCommitCanvasText: () => void;
  onCancelCanvasText: () => void;
  onUndoCanvasText?: () => string | null;
  onRedoCanvasText?: () => string | null;
  onOnPathTextBounds?: (id: string, box: { x: number; y: number; width: number; height: number }) => void;
  editingPathId?: string | null;
  booleanPreview?: boolean;
  applyRuntimeStates?: (els: DesignElement[]) => DesignElement[];
  frameTitles?: boolean;
  presentMode?: boolean;
  startFrameTag?: boolean;
  skipFrameTag?: boolean;
  onTextSelect?: (range: { start: number; end: number } | null) => void;
  defsPrefix?: string;
  uriRevision?: number;
}

export function SvgElementRenderer(props: SvgElementRendererProps) {
  const { elements, boundsElements, docRef, zoom } = props;
  const registry = useMemo(() => buildReferenceRegistry(docRef.current), [docRef.current]);
  const worldBounds = useMemo(
    () => worldSubtreeBounds(boundsElements ?? elements),
    [boundsElements, elements]
  );
  const rasterScale = useMemo(() => deviceScale(zoom), [zoom]);

  const selectionChangedIds = useSelectionChangedIds(props.selectedIds);

  const ctx: NodeRenderContext = {
    ...props,
    theme: props.theme ?? getActiveTheme(docRef.current),
    numberMode: props.numberMode ?? getActiveNumberMode(docRef.current),
    registry,
    worldBounds,
    rasterScale,
    selectionChangedIds,
    booleanPreview: props.booleanPreview,
    defsPrefix: props.defsPrefix ?? ""
  };

  return <>{renderNodeList(elements, ctx, true, ctx.defsPrefix)}</>;
}
