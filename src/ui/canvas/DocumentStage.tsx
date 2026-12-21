import { useMemo, useState } from "preact/hooks";
import { memo } from "../memo";
import { AssetRef, DesignDocument, DesignElement, TextElement } from "../../core/dsl/types";
import { ViewportBox } from "../../core/geometry/cull";
import type { TextEditRange } from "../../core/interactions/text-spans";
import { buildOnPathGuides } from "../../core/geometry/on-path";
import { onRenderUriReady, scheduleTierRelease } from "../../core/assets/render-uri";
import { useRefEffect } from "../hooks/lifecycle";
import { CanvasDefs } from "./CanvasDefs";
import { deviceScale, imageDisplayScale, pixelScale } from "./device-scale";
import { alignStageToDeviceGrid } from "./pixel-align";
import { SvgElementRenderer } from "./SvgElementRenderer";
import { useSettledValue } from "../hooks/useSettledValue";

const ALIGN_SETTLE_MS = 120;

export interface DocumentStageProps {
  elements: DesignElement[];

  allElements: DesignElement[];
  docRef: { current: DesignDocument };
  zoom: number;
  tiltGesture?: boolean;
  viewportBox?: ViewportBox | null;
  assets?: AssetRef[];
  selectedIds?: Set<string>;

  setSelectedIds?: (ids: Set<string>) => void;
  activeTool?: string;
  dragOverFrameId?: string | null;
  editingCanvasTextId?: string | null;
  canvasTextDraft?: string;
  setCanvasTextDraft?: (s: string, edit?: TextEditRange) => void;
  canvasTextInputRef?: { current: HTMLTextAreaElement | null };
  onTextSelect?: (range: { start: number; end: number } | null) => void;
  onElementMouseDown?: (e: any, el: DesignElement) => void;
  onSetStartFrame?: (id: string) => void;
  onStartCanvasTextEdit?: (el: TextElement) => void;
  onCommitCanvasText?: () => void;
  onCancelCanvasText?: () => void;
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
  defsPrefix?: string;
}

const NO_IDS: Set<string> = new Set();
const NO_REF: { current: HTMLTextAreaElement | null } = { current: null };
const noop = () => { };

function DocumentStageBase({
  elements,
  allElements,
  docRef,
  zoom,
  tiltGesture = false,
  viewportBox = null,
  assets,
  selectedIds = NO_IDS, setSelectedIds = noop,
  activeTool = "select",
  dragOverFrameId = null,
  editingCanvasTextId = null,
  canvasTextDraft = "",
  setCanvasTextDraft = noop,
  canvasTextInputRef = NO_REF,
  onTextSelect,
  onElementMouseDown = noop,
  onSetStartFrame,
  onStartCanvasTextEdit = noop,
  onCommitCanvasText = noop,
  onCancelCanvasText = noop,
  onUndoCanvasText,
  onRedoCanvasText,
  onOnPathTextBounds,
  editingPathId = null,
  booleanPreview = false,
  applyRuntimeStates,
  frameTitles,
  presentMode,
  startFrameTag,
  skipFrameTag,
  defsPrefix = ""
}: DocumentStageProps) {

  const onPathGuides = useMemo(() => buildOnPathGuides(allElements), [allElements]);


  const settledZoom = useSettledValue(zoom, ALIGN_SETTLE_MS);
  useMemo(() => scheduleTierRelease(), [settledZoom, assets]);

  const aligned = useMemo(
    () => alignStageToDeviceGrid(elements, allElements, settledZoom),
    [elements, allElements, settledZoom]
  );

  const alignedElements = aligned.tree;
  const alignedAllElements = aligned.flat;

  const authoredBoxOf = useMemo(() => {
    const sizes = new Map<string, { width: number; height: number }>();
    for (const el of allElements) {
      if (el.type === "instance") continue;
      sizes.set(el.id, { width: Math.max(1, el.width), height: Math.max(1, el.height) });
    }
    return (el: DesignElement) => sizes.get(el.id);
  }, [allElements]);

  let uriRevision = 0;
  let stageHost: ((el: SVGElement | null) => void) | undefined;
  try {
    const [rev, setRev] = useState(0);
    uriRevision = rev;
    stageHost = useRefEffect<SVGElement>(() => onRenderUriReady(() => setRev((n) => n + 1)));
  } catch {
    uriRevision = 0;
  }

  return (
    <>
      <CanvasDefs
        allElements={alignedAllElements}
        viewportBox={viewportBox}
        selectedIds={selectedIds}
        viewScale={deviceScale(settledZoom)}
        imageScale={imageDisplayScale(settledZoom)}
        pixelScale={pixelScale(settledZoom)}
        assets={assets}
        docRef={docRef}
        onPathGuides={onPathGuides}
        authoredBoxOf={authoredBoxOf}
        defsPrefix={defsPrefix}
      />
      {stageHost ? <g ref={stageHost as any} style={{ display: "none" }} /> : null}
      <SvgElementRenderer
        elements={alignedElements}
        boundsElements={elements}
        selectedIds={selectedIds}
        setSelectedIds={setSelectedIds}
        docRef={docRef}
        onPathGuides={onPathGuides}
        zoom={settledZoom}
        tiltGesture={tiltGesture}
        activeTool={activeTool}
        viewportBox={viewportBox}
        dragOverFrameId={dragOverFrameId}
        editingCanvasTextId={editingCanvasTextId}
        canvasTextDraft={canvasTextDraft}
        setCanvasTextDraft={setCanvasTextDraft}
        canvasTextInputRef={canvasTextInputRef}
        onTextSelect={onTextSelect}
        onElementMouseDown={onElementMouseDown}
        onSetStartFrame={onSetStartFrame}
        onStartCanvasTextEdit={onStartCanvasTextEdit}
        onCommitCanvasText={onCommitCanvasText}
        onCancelCanvasText={onCancelCanvasText}
        onUndoCanvasText={onUndoCanvasText}
        onRedoCanvasText={onRedoCanvasText}
        onOnPathTextBounds={onOnPathTextBounds}
        editingPathId={editingPathId}
        booleanPreview={booleanPreview}
        applyRuntimeStates={applyRuntimeStates}
        frameTitles={frameTitles}
        presentMode={presentMode}
        startFrameTag={startFrameTag}
        skipFrameTag={skipFrameTag}
        defsPrefix={defsPrefix}
        uriRevision={uriRevision}
      />
    </>
  );
}

function documentStagePropsEqual(prev: DocumentStageProps, next: DocumentStageProps): boolean {
  return (
    prev.elements === next.elements &&
    prev.allElements === next.allElements &&
    prev.zoom === next.zoom &&
    prev.tiltGesture === next.tiltGesture &&
    prev.viewportBox === next.viewportBox &&
    prev.assets === next.assets &&
    prev.selectedIds === next.selectedIds &&
    prev.activeTool === next.activeTool &&
    prev.dragOverFrameId === next.dragOverFrameId &&
    prev.editingCanvasTextId === next.editingCanvasTextId &&
    prev.canvasTextDraft === next.canvasTextDraft &&
    prev.editingPathId === next.editingPathId &&
    prev.booleanPreview === next.booleanPreview &&
    prev.applyRuntimeStates === next.applyRuntimeStates &&
    prev.frameTitles === next.frameTitles &&
    prev.presentMode === next.presentMode &&
    prev.startFrameTag === next.startFrameTag &&
    prev.skipFrameTag === next.skipFrameTag &&
    prev.defsPrefix === next.defsPrefix
  );
}

export const DocumentStage = memo(DocumentStageBase, documentStagePropsEqual);

