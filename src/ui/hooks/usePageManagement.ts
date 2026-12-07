import { useCallback } from "preact/hooks";
import { DesignDocument } from "../../core/dsl/types";
import { isLaidOut, relayoutDocumentTree as relayoutDocument } from "../../core/compile";
import { instanceSizeResolver } from "../../core/interactions/instance-resolve";
import {
  appendPage,
  enterPage,
  insertPageCopy,
  movePage,
  pageViewportOf,
  removePage,
  PageDropPosition
} from "../../core/interactions/page-ops";
import type { PageViewport } from "../../core/geometry/viewport";

interface UsePageManagementOptions {
  docRef: { current: DesignDocument };
  setDoc: (doc: DesignDocument) => void;
  commitSnapshot: (doc: DesignDocument) => void;
  setSelectedIds: (ids: Set<string>) => void;
  viewportRef: { current: PageViewport };
  setPan: (pan: { x: number; y: number }) => void;
  setZoom: (zoom: number) => void;
  onLeaveLayer: () => void;
}

export function usePageManagement({
  docRef,
  setDoc,
  commitSnapshot,
  setSelectedIds,
  viewportRef,
  setPan,
  setZoom,
  onLeaveLayer
}: UsePageManagementOptions) {
  const applyCamera = useCallback(
    (viewport?: PageViewport) => {
      if (!viewport) return;
      setPan({ x: viewport.x, y: viewport.y });
      setZoom(viewport.zoom);
    },
    [setPan, setZoom]
  );

  const handleSelectPage = useCallback(
    (pageId: string) => {
      if (pageId === docRef.current.activePageId) return;
      const entry = enterPage(docRef.current, pageId, viewportRef.current);
      if (!entry) return;
      const target = entry.page;
      const targetElements = isLaidOut(target.children)
        ? target.children
        : relayoutDocument(target.children, instanceSizeResolver(entry.doc));
      const nextDoc: DesignDocument = {
        ...entry.doc,
        pages: entry.doc.pages.map((p) => (p.id === target.id ? { ...p, children: targetElements } : p)),
        activePageId: target.id
      };
      setDoc(nextDoc);
      setSelectedIds(new Set());
      onLeaveLayer();
      applyCamera(entry.viewport);
    },
    [docRef, viewportRef, setDoc, setSelectedIds, onLeaveLayer, applyCamera]
  );

  const handleAddPage = useCallback(() => {
    const insertion = appendPage(docRef.current, viewportRef.current);
    commitSnapshot(insertion.doc);
    setSelectedIds(new Set());
  }, [docRef, viewportRef, commitSnapshot, setSelectedIds]);

  const handleRenamePage = useCallback(
    (pageId: string, newName: string) => {
      const nextDoc: DesignDocument = {
        ...docRef.current,
        pages: docRef.current.pages.map((p) => (p.id === pageId ? { ...p, name: newName } : p))
      };
      commitSnapshot(nextDoc);
    },
    [docRef, commitSnapshot]
  );

  const handleDeletePage = useCallback(
    (pageId: string) => {
      const previousActiveId = docRef.current.activePageId;
      const removal = removePage(docRef.current, pageId);
      if (!removal) return;
      commitSnapshot(removal.doc);
      setSelectedIds(new Set());
      if (removal.activated.id !== previousActiveId) applyCamera(pageViewportOf(removal.activated));
    },
    [docRef, commitSnapshot, setSelectedIds, applyCamera]
  );

  const handleDuplicatePage = useCallback(
    (pageId: string) => {
      const insertion = insertPageCopy(docRef.current, pageId, viewportRef.current);
      if (!insertion) return;
      commitSnapshot(insertion.doc);
      setSelectedIds(new Set());
    },
    [docRef, viewportRef, commitSnapshot, setSelectedIds]
  );

  const handleReorderPage = useCallback(
    (sourceId: string, targetId: string, position: PageDropPosition) => {
      const curDoc = docRef.current;
      const nextPages = movePage(curDoc.pages, sourceId, targetId, position);
      if (nextPages === curDoc.pages) return;
      commitSnapshot({ ...curDoc, pages: nextPages });
    },
    [docRef, commitSnapshot]
  );

  return {
    selectPage: handleSelectPage,
    addPage: handleAddPage,
    renamePage: handleRenamePage,
    deletePage: handleDeletePage,
    duplicatePage: handleDuplicatePage,
    reorderPage: handleReorderPage
  };
}
