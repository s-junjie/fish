import { DesignDocument, DesignElement } from "../../core/dsl/types";
import { CanvasArea } from "./CanvasArea";

interface CanvasOnlyViewProps {
  canvasContainerRef: { current: HTMLDivElement | null };
  canvasSizeHost?: (el: HTMLDivElement | null) => void;
  headlessOrigin: { x: number; y: number } | null;
  doc: DesignDocument;
  allElements: DesignElement[];
  docRef: { current: DesignDocument };
  canvasTextInputRef: { current: HTMLTextAreaElement | null };
}

export function CanvasOnlyView({
  canvasContainerRef,
  canvasSizeHost,
  headlessOrigin,
  doc,
  allElements,
  docRef,
  canvasTextInputRef
}: CanvasOnlyViewProps) {
  return (
    <div className="w-screen h-screen overflow-hidden bg-panel select-none">
      <CanvasArea
        canvasSizeHost={canvasSizeHost}
        canvasContainerRef={canvasContainerRef}
        isCanvasOnlyView={true}
        headlessOrigin={headlessOrigin}
        doc={doc}
        allElements={allElements}
        docRef={docRef}
        zoom={1}
        pan={{ x: 0, y: 0 }}
        isCanvasPanning={false}
        isPanMode={false}
        activeTool="select"
        selectedIds={new Set()}
        setSelectedIds={() => {}}
        selectedElements={[]}
        primarySelected={null}
        multiBounds={null}
        activeGuides={[]}
        marqueeRect={null}
        dragOverFrameId={null}
        hoverSelectId={null}
        editingCanvasTextId={null}
        canvasTextDraft=""
        setCanvasTextDraft={() => {}}
        canvasTextInputRef={canvasTextInputRef}
        onCanvasMouseDown={() => {}}
        onCanvasMouseMove={() => {}}
        onCanvasMouseLeave={() => {}}
        onWheel={() => {}}
        onCanvasClick={() => {}}
        onElementMouseDown={() => {}}
        onResizePointerDown={() => {}}
        onRotatePointerDown={() => {}}
        onEndpointPointerDown={() => {}}
        onRadiusPointerDown={() => {}}
        onStartCanvasTextEdit={() => {}}
        onCommitCanvasText={() => {}}
        onCancelCanvasText={() => {}}
        onOnPathTextBounds={() => {}}
        onStartOffsetPointerDown={() => {}}
        onGradientHandlePointerDown={() => {}}
      />
    </div>
  );
}
