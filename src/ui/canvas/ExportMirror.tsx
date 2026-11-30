import { DesignDocument } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { flattenElements } from "../../core/geometry/tree-ops";
import { buildOnPathGuides } from "../../core/geometry/on-path";
import { CanvasDefs } from "./CanvasDefs";
import { SvgElementRenderer } from "./SvgElementRenderer";

const NO_IDS: Set<string> = new Set();
const NO_INPUT_REF = { current: null as HTMLTextAreaElement | null };
const noop = () => {};

export function ExportMirror({
  doc,
  docRef,
  hostRef
}: {
  doc: DesignDocument;
  docRef: { current: DesignDocument };
  hostRef: { current: HTMLDivElement | null };
}) {
  const activePage = getActivePage(doc);
  const onPathGuides = buildOnPathGuides(flattenElements(activePage.children));
  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      style={{
        position: "fixed",
        left: "-100000px",
        top: "0",
        width: "1px",
        height: "1px",
        overflow: "hidden",
        pointerEvents: "none"
      }}
    >
      <svg width="1" height="1" style={{ display: "block" }}>
        <CanvasDefs
          allElements={flattenElements(activePage.children)}
          viewportBox={null}
          selectedIds={NO_IDS}
          assets={doc.assets}
          docRef={docRef}
          onPathGuides={onPathGuides}
        />
        <SvgElementRenderer
          onPathGuides={onPathGuides}
          elements={activePage.children}
          selectedIds={NO_IDS}
          setSelectedIds={noop}
          docRef={docRef}
          zoom={1}
          activeTool="select"
          viewportBox={null}
          dragOverFrameId={null}
          editingCanvasTextId={null}
          canvasTextDraft=""
          setCanvasTextDraft={noop}
          canvasTextInputRef={NO_INPUT_REF}
          onElementMouseDown={noop}
          onStartCanvasTextEdit={noop}
          onCommitCanvasText={noop}
          onCancelCanvasText={noop}
          editingPathId={null}
        />
      </svg>
    </div>
  );
}
