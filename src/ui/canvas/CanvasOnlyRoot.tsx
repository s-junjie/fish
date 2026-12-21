import { useCallback, useMemo, useRef, useState } from "preact/hooks";
import { useRefEffect } from "../hooks/lifecycle";
import { getActivePage, withActivePage } from "../../core/dsl/document-ops";
import { flattenElements } from "../../core/geometry/tree-ops";
import { useBlockBrowserZoom } from "../hooks/useBlockBrowserZoom";
import { useEditorStore } from "../hooks/useEditorStore";
import { useFishBridge } from "../hooks/useFishBridge";
import { useFontStatusSync } from "../hooks/useFontStatusSync";
import { useHeadlessReport } from "../hooks/useHeadlessReport";
import { useReadOnlyLock } from "../hooks/useReadOnlyLock";
import { useTestBridge } from "../hooks/useTestBridge";
import { CanvasOnlyView } from "./CanvasOnlyView";

export interface CanvasOnlyRootProps {
  readOnly: boolean;
}

const EMBED_VIEWPORT = { zoom: 1, pan: { x: 0, y: 0 } };

export function CanvasOnlyRoot({ readOnly }: CanvasOnlyRootProps) {
  useBlockBrowserZoom();
  const { store, doc, docRef, setDoc, commitSnapshot, undo, redo } = useEditorStore();
  useReadOnlyLock(store, readOnly);
useFontStatusSync(doc);

  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const canvasTextInputRef = useRef<HTMLTextAreaElement>(null);
  const switchPage = useCallback(
    (pageId: string) => setDoc((prev) => withActivePage(prev, pageId)),
    [setDoc]
  );
  const [headlessOrigin, reportHost] = useHeadlessReport(doc, docRef, switchPage);
  const canvasHost = useRefEffect<HTMLDivElement>((el) => {
    canvasContainerRef.current = el;
    reportHost(el);
    return () => {
      if (canvasContainerRef.current === el) canvasContainerRef.current = null;
      reportHost(null);
    };
  });
const activePage = getActivePage(doc);
  const allElements = useMemo(() => flattenElements(activePage.children), [activePage.children]);

  useFishBridge({
    docRef,
    canvasContainerRef,
    zoom: EMBED_VIEWPORT.zoom,
    pan: EMBED_VIEWPORT.pan
  });

const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  useTestBridge({ docRef, selectedIds, setSelectedIds, commitSnapshot, undo, redo });

  return (
    <CanvasOnlyView
      canvasContainerRef={canvasContainerRef}
      canvasSizeHost={canvasHost}
      headlessOrigin={headlessOrigin}
      doc={doc}
      allElements={allElements}
      docRef={docRef}
      canvasTextInputRef={canvasTextInputRef}
    />
  );
}
