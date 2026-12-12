import { useCallback, useRef } from "preact/hooks";
import { useHostLifecycle } from "./lifecycle";
import { useSignalValue } from "./useSignalValue";
import { EditorStore } from "../../core/store/editor-store";
import { DesignDocument } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { loadInitialDocument } from "../../core/data-bridge";
import { textMeasureRevision } from "../../core/geometry/text-measure";


export interface ViewportSnapshot {
  x: number;
  y: number;
  zoom: number;
}

export function useEditorStore(restoreViewport?: (v: ViewportSnapshot) => void) {
  const storeRef = useRef<EditorStore | null>(null);
  const bootMeasureRevRef = useRef<number>(0);
  if (!storeRef.current) {
    storeRef.current = new EditorStore(loadInitialDocument());
    bootMeasureRevRef.current = textMeasureRevision();
  }
  const store = storeRef.current;
  useSignalValue(store.revision);
  const gestureActive = useSignalValue(store.gestureActive);
  const doc = store.getViewDoc();
  const readOnly = store.isReadOnly();
  const docRef = useRef<DesignDocument>(doc);
  docRef.current = store.getViewDoc();

  const setDoc = useCallback(
    (updater: DesignDocument | ((prev: DesignDocument) => DesignDocument)) => {
      const next = typeof updater === "function" ? updater(store.getDoc()) : updater;
      store.setTransient(next);
      docRef.current = store.getViewDoc();
    },
    [store]
  );

  const commitSnapshot = useCallback(
    (newDoc: DesignDocument, options?: { skipHistory?: boolean }) => {
      store.commit(newDoc, options);
      docRef.current = store.getViewDoc();
    },
    [store]
  );

  const startDragGesture = useCallback(() => {
    store.startGesture();
  }, [store]);

  const endDragGesture = useCallback(() => {
    store.endGesture();
  }, [store]);

  const restoreRef = useRef(restoreViewport);
  restoreRef.current = restoreViewport;

const bootedRef = useRef(false);
  useHostLifecycle(() => {
    if (!bootedRef.current) {
      bootedRef.current = true;
      const viewport = getActivePage(store.getDoc()).metadata?.viewport;
      if (viewport) restoreRef.current?.({ x: viewport.x, y: viewport.y, zoom: viewport.zoom });
    }
    if (textMeasureRevision() !== bootMeasureRevRef.current) store.rebaselineInitialLayout();
    return () => store.dispose();
  });

  const restoreAfterStep = useCallback(
    (pageIdBefore: string) => {
      const page = getActivePage(store.getDoc());
      if (page.id === pageIdBefore) return;
      const viewport = page.metadata?.viewport;
      if (viewport) restoreRef.current?.({ x: viewport.x, y: viewport.y, zoom: viewport.zoom });
    },
    [store]
  );

  const undo = useCallback(() => {
    const pageIdBefore = getActivePage(store.getDoc()).id;
    if (!store.undo()) return;
    restoreAfterStep(pageIdBefore);
  }, [store, restoreAfterStep]);

  const redo = useCallback(() => {
    const pageIdBefore = getActivePage(store.getDoc()).id;
    if (!store.redo()) return;
    restoreAfterStep(pageIdBefore);
  }, [store, restoreAfterStep]);

  return {
    store,
    doc,
    docRef,
readOnly,
    setDoc,
    commitSnapshot,
    startDragGesture,
    endDragGesture,
    gestureActive,
    undo,
    redo
  };
}
