import { useState, useRef, useCallback, useMemo } from "preact/hooks";
import type { ToolType } from "../core/tools";
import { loadInitialComments } from "../core/data-bridge";
import { DesignElement, PathElement } from "../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../core/dsl/document-ops";
import { t } from "../i18n";
import { collectComponents, findComponentOwnerPageId } from "../core/interactions/component-inventory";
import { resolveInstanceSelection, resolvedEditChangesNode, commitInstanceOverrides } from "../core/interactions/instance-resolve";
import type { InstanceSelection } from "../core/interactions/instance-resolve";
import {
  createEmptyCommentsDocument,
  type FishCommentsDocument
} from "../core/comments/types";
import { worldMatrixOf, worldOriginOf } from "../core/interactions/component-swap";
import { applyAutoLayout, relayoutDocumentTree } from "../core/compile";
import { isTextInAutoLayout, resolveTextEditBox } from "../core/layout/text-edit-box";
import { layoutOf } from "../core/dsl/layout-flat";
import { useContextMenu } from "./context-menu/useContextMenu";
import { useBlockBrowserZoom } from "./hooks/useBlockBrowserZoom";
import { usePageManagement } from "./hooks/usePageManagement";
import { useFileWriteback } from "./hooks/useFileWriteback";
import { useDocumentJsonActions } from "./hooks/useDocumentJsonActions";
import { useInlineEditing } from "./hooks/useInlineEditing";
import { useToolState } from "./hooks/useToolState";
import { useHint } from "./hooks/useHint";
import { usePresentation } from "./present/usePresentation";
import { useCanvasViewport } from "./hooks/useCanvasViewport";
import { useElementSize } from "./hooks/useElementSize";
import { useShortcuts } from "./hooks/useShortcuts";
import { useCanvasGestures } from "./hooks/useCanvasGestures";
import { useSmartSelectionGesture } from "./hooks/useSmartSelectionGesture";
import { useAlignmentCommands } from "./hooks/useAlignmentCommands";
import { setCanvasNavigation } from "./hooks/canvas-navigation";
import { useFishBridge } from "./hooks/useFishBridge";
import { useAssetInsertion } from "./hooks/useAssetInsertion";
import { useHtmlImport } from "./hooks/useHtmlImport";
import { useFigmaImport } from "./hooks/useFigmaImport";
import { useLayerRowActions } from "./hooks/useLayerRowActions";
import { useZoomCommands } from "./hooks/useZoomCommands";
import { useHtmlEmbedSnapshotListener } from "./hooks/useHtmlEmbedSnapshotListener";
import { useFontStatusSync } from "./hooks/useFontStatusSync";
import { openLayerSearch } from "./layers/layer-search";
import { EditorShell } from "./EditorShell";
import { useEditorStore } from "./hooks/useEditorStore";
import { editorHostRef, useHostLifecycle } from "./hooks/lifecycle";
import { installFrameResizeModifier } from "./hooks/useFrameResizeModifier";
import { getImageCropTarget, setImageCropTarget } from "./hooks/image-crop-edit";
import { useReadOnlyLock } from "./hooks/useReadOnlyLock";
import { usePenEditing } from "./hooks/usePenEditing";
import { useTestBridge } from "./hooks/useTestBridge";
import { useStructuralCommands } from "./hooks/useStructuralCommands";
import { useComponentCommands } from "./hooks/useComponentCommands";
import { useComponentImport } from "./hooks/useComponentImport";
import { useAssetUsage } from "./hooks/useAssetUsage";
import { useFramePresetCreate, type FramePresetViewport } from "./hooks/useFramePresetCreate";
import { findElementById, flattenElements, mapElements, isContainer } from "../core/geometry/tree-ops";
import { computeParentOrigin } from "../core/geometry/tree-coords";
import { elementWorldAABB } from "../core/geometry/tree-hit";
import { elementAABB, isLineElement } from "../core/geometry/element-bounds";
import { transformBoundsToAABB } from "../core/geometry/bounds";
import { detectSmartSelection } from "../core/geometry/smart-selection";
import { calculateVisibleViewport } from "../core/geometry/cull";
import { setLineSize } from "../core/interactions/line-ops";
import { useComments } from "./hooks/useComments";
import type { CommentsOverlayProps } from "./canvas/CommentsOverlay";
import type { CommentsPanelProps } from "./comments/CommentsPanel";
import type { DesignDocument } from "../core/dsl/types";
import { resolveCommentCanvasPoint } from "../core/comments/anchor";

export interface EditorRootProps {
  readOnly: boolean;
}

export function EditorRoot({ readOnly }: EditorRootProps) {
  const {
    canvasContainerRef,
    zoom,
    setZoom,
    pan,
    setPan,
    isSpacePressed,
    setIsSpacePressed,
    isCanvasPanning,
    handleWheel,
    startCanvasPan,
    updateCanvasPan,
    endCanvasPan,
    fitBounds,
    focusOn,
    zoomByStep,
    zoomToActualSize,
    visibleWorldRect,
    dropTopLeft
  } = useCanvasViewport();
  useBlockBrowserZoom();
  useHostLifecycle(() => installFrameResizeModifier());

  const viewportRef = useRef({ x: pan.x, y: pan.y, zoom });
  viewportRef.current = { x: pan.x, y: pan.y, zoom };

  const {
    store,
    doc,
    docRef,
    setDoc,
    commitSnapshot,
    startDragGesture,
    endDragGesture,
    undo: handleUndo,
    redo: handleRedo
  } = useEditorStore((v) => {
    setPan({ x: v.x, y: v.y });
    setZoom(v.zoom);
  });

useReadOnlyLock(store, readOnly);

const commentsRef = useRef<FishCommentsDocument>(createEmptyCommentsDocument());
  const getComments = useCallback(() => commentsRef.current, []);
const [bootComments] = useState(() => loadInitialComments());
  const commentWriteback = useMemo(
    () => ({ get: getComments, loaded: bootComments }),
    [getComments, bootComments]
  );

  const file = useFileWriteback(store, viewportRef, commentWriteback);
  const documentJsonActions = useDocumentJsonActions(store, file.flashSaveStatus);

useFontStatusSync(doc);

  const [selectedIds, setSelectedIdsRaw] = useState<Set<string>>(new Set());
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;

  const setSelectedIds = useCallback((next: Set<string> | ((prev: Set<string>) => Set<string>)) => {
    const active = typeof document !== "undefined" ? document.activeElement : null;
    if (active && (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) {
      active.blur();
    }
    const value = typeof next === "function" ? next(selectedIdsRef.current) : next;
    selectedIdsRef.current = value;
    const crop = getImageCropTarget();
    if (crop && !value.has(crop.elId)) setImageCropTarget(null);
    setSelectedIdsRaw(value);
  }, []);
  const requestPersist = useCallback(() => {
file.controllerRef.current?.markDirty();
    store.touch();
  }, [store, file.controllerRef]);
  const comments = useComments(docRef, requestPersist);
  commentsRef.current = comments.comments;

  const hint = useHint();
  const [isUiVisible, setIsUiVisible] = useState(true);

  const [is4Corners, setIs4Corners] = useState(false);

const [morphLines, setMorphLines] = useState(true);

useFishBridge({ docRef, canvasContainerRef, zoom, pan });

const activePage = getActivePage(doc);
  const allElements = useMemo(() => flattenElements(activePage.children), [activePage.children]);
  const realSelected = useMemo(
    () => allElements.filter((el) => selectedIds.has(el.id)),
    [allElements, selectedIds]
  );
  const virtualSelections = useMemo(() => {
    const out: InstanceSelection[] = [];
    const realIds = new Set(realSelected.map((el) => el.id));
    for (const id of selectedIds) {
      if (realIds.has(id)) continue;
      const sel = resolveInstanceSelection(doc, id);
      if (sel) out.push(sel);
    }
    return out;
  }, [selectedIds, doc, realSelected]);
  const selectedElements = useMemo(
    () => [...realSelected, ...virtualSelections.map((s) => s.node)],
    [realSelected, virtualSelections]
  );
  const inline = useInlineEditing({
    store,
    docRef,
    setDoc,
    commitSnapshot,
    startDragGesture,
    endDragGesture,
    setSelectedIds,
    selectedIds
  });
  const leaveComments = useCallback(
    (next: ToolType) => {
      if (next === "comment") return;
      comments.setActiveThreadId(null);
      comments.setDraftTarget(null);
    },
    [comments.setActiveThreadId, comments.setDraftTarget]
  );
  const tool = useToolState(docRef, selectedIds, leaveComments);
  const primarySelected = selectedElements[0] as DesignElement | undefined;

  const handleOnPathTextBounds = useCallback(
    (id: string, box: { x: number; y: number; width: number; height: number }) => {
      store.recordMeasuredTextBounds(id, box);
    },
    [store]
  );

  const pen = usePenEditing({
    docRef,
    doc,
    activePage,
    commitSnapshot,
    setSelectedIds,
    setEditingPathId: inline.setEditingPathId,
    setSelectedAnchorIdxs: inline.setSelectedAnchorIdxs,
    setActiveTool: tool.setActiveTool,
    showHint: hint.showHint
  });

const {
    importHtmlFile: handleImportHtmlFile,
    importHtmlClip: handleImportHtmlClip,
    importProgress: htmlImportProgress,
    pendingAssets,
    attachAssetFolder: handleAttachAssetFolder,
    dismissPendingAssets: handleDismissAssetFolder
  } = useHtmlImport({
    docRef,
    commitSnapshot,
    select: setSelectedIds,
    showHint: hint.showHint,
    setPan,
    setZoom
  });

  const {
    insertImageFile: handleInsertImage,
    insertImageUrl: handleInsertImageUrl,
    insertVideoUrl: handleInsertVideoUrl,
    insertHtmlUrl: handleInsertHtmlUrl,
    insertHtmlFile: handleInsertHtmlFile,
    insertHtmlCode: handleInsertHtmlCode,
    insertAsset: handleAssetInsert,
    dropAssetJson: handleAssetDropJson,
    embedAsset: handleEmbedAsset
  } = useAssetInsertion({
    docRef,
    commitSnapshot,
    select: setSelectedIds,
    showHint: hint.showHint,
    dropTopLeft,
    importVectorFile: handleImportHtmlFile
  });

  const { importFigmaExport: handleImportFigmaExport } = useFigmaImport({
    docRef,
    commitSnapshot,
    select: setSelectedIds,
    showHint: hint.showHint,
    setPan,
    setZoom
  });

const importFigmaFromClipboard = useCallback(
    (text: string) =>
      handleImportFigmaExport(new File([text], "fish-figma-export.json", { type: "application/json" }), {
        paste: true
      }),
    [handleImportFigmaExport]
  );

  const structural = useStructuralCommands({
    docRef,
    commitSnapshot,
    selectedIds,
    setSelectedIds,
    selectedElements,
    realSelected,
    showHint: hint.showHint,
    startPathEdit: inline.startPathEdit
  });

  useTestBridge({
    docRef,
    selectedIds,
    setSelectedIds,
    commitSnapshot,
    undo: handleUndo,
    redo: handleRedo
  });

  const uiVisibleRef = useRef(isUiVisible);
  uiVisibleRef.current = isUiVisible;
  const toggleUiVisible = useCallback(() => {
    const next = !uiVisibleRef.current;
    uiVisibleRef.current = next;
    setIsUiVisible(next);
    if (next) hint.setHintMessage("");
    else hint.showHint(t("view.uiHidden"));
  }, [hint.setHintMessage, hint.showHint]);

const present = usePresentation(doc, primarySelected?.id ?? null, hint.showHint);

  const {
    zoomToFit: handleZoomToFit,
    zoomToSelection: handleZoomToSelection,
    zoomIn: handleZoomIn,
    zoomOut: handleZoomOut
  } = useZoomCommands({ docRef, selectedElements, fitBounds, zoomByStep });

const handleZoomFit = useCallback(() => {
    (selectedElements.length > 0 ? handleZoomToSelection : handleZoomToFit)();
  }, [selectedElements, handleZoomToSelection, handleZoomToFit]);

useShortcuts({
    onCyclePenMode: pen.cycleMode,
    penActive: tool.activeTool === "path",
    selectedIds,
    onSetScaleTool: tool.scaleTool.toggle,
    isScaleToolActive: tool.isScaleTool,
    onLeaveScaleTool: tool.scaleTool.leave,
    setSelectedIds,
    primarySelected: primarySelected || null,
    docRef,
    commitSnapshot,
    canvasContainerRef,
    handleUndo,
    handleRedo,
    triggerSave: readOnly ? undefined : file.triggerSave,
    triggerSaveAs: readOnly ? undefined : file.triggerSaveAs,
    startRenaming: inline.startRenaming,
    startCanvasTextEdit: inline.startCanvasTextEdit,
    setHintMessage: hint.showHint,
    onPngCopyProgress: (busy) => hint.setBusy(busy ? t("clipboard.copyImageInProgress") : null),
    isSpacePressed,
    setIsSpacePressed,
    setActiveTool: tool.setActiveTool,
    activeTool: tool.activeTool,
    setCurrentNavTool: tool.setCurrentNavTool,
    setCurrentShapeTool: tool.setCurrentShapeTool,
    editingPathId: inline.editingPathId,
    onStartPathEdit: inline.startPathEdit,
    onExitPathEdit: inline.exitPathEdit,
    visibleWorldRect,
    onZoomToFit: handleZoomToFit,
    onZoomToActualSize: zoomToActualSize,
    onZoomIn: handleZoomIn,
    onZoomOut: handleZoomOut,
    onZoomToSelection: handleZoomToSelection,
    onToggleUiVisible: toggleUiVisible,
    onOpenLayerSearch: () => {
      if (!uiVisibleRef.current) setIsUiVisible(true);
      openLayerSearch();
    },
    onImportFigmaExport: importFigmaFromClipboard,
    onImportHtmlClip: handleImportHtmlClip,
    presentation: present.active ? present.keys : null,
    onTogglePresent: present.toggle,
  });

const selectByColor = useCallback(
    (ids: string[]) => {
      const elements = getActivePage(docRef.current).children;
      const present = ids.filter(
        (id) => findElementById(elements, id) || resolveInstanceSelection(docRef.current, id)
      );
      if (present.length === 0) {
        hint.showHint(t("selectedColors.noneOnCanvas"));
        return;
      }
      setSelectedIds(new Set(present));
    },
    [docRef, setSelectedIds, hint.showHint]
  );

  const isPanMode = tool.activeTool === "hand" || isSpacePressed;
  setCanvasNavigation(isPanMode);

const isPanModeRef = useRef(false);
  isPanModeRef.current = isPanMode;

const gestures = useCanvasGestures({
    docRef,
    setDoc,
    selectedIds,
    setSelectedIds,
    primarySelected: primarySelected || null,
    activeTool: tool.activeTool,
    setActiveTool: tool.setActiveTool,
    zoom,
    pan,
    isPanMode,
    isPanModeRef,
    startCanvasPan,
    updateCanvasPan,
    endCanvasPan,
    canvasContainerRef,
    startDragGesture,
    endDragGesture,
    commitSnapshot,
    setHintMessage: hint.showHint,
    startCanvasTextEdit: inline.startCanvasTextEdit,
    editingPathId: inline.editingPathId,
    onAnchorMarquee: inline.handleAnchorMarquee,
    onCommentAtElement: comments.handleCommentAtElement,
    onCommentAtCanvas: comments.handleCommentAtCanvas
  });

  useHtmlEmbedSnapshotListener(docRef, commitSnapshot);

  const multiBounds = useMemo(() => {
    if (selectedElements.length < 2) return null;
const boxes = selectedElements.map((e) =>
      transformBoundsToAABB(elementAABB(e), worldMatrixOf(docRef.current, e))!
    );
    const minX = Math.min(...boxes.map((b) => b.x));
    const minY = Math.min(...boxes.map((b) => b.y));
    const maxX = Math.max(...boxes.map((b) => b.x + b.width));
    const maxY = Math.max(...boxes.map((b) => b.y + b.height));
    return {
      minX,
      minY,
      width: maxX - minX,
      height: maxY - minY
    };
  }, [selectedElements, doc]);

const smartSelection = useMemo(
    () =>
      detectSmartSelection(
        selectedElements.filter((el) => !el.locked),
{ originOf: (el) => worldOriginOf(doc, el), matrixOf: (el) => worldMatrixOf(doc, el) }
      ),
    [selectedElements, doc]
  );

const smartSelectionGesture = useSmartSelectionGesture({
    docRef,
    setDoc,
    commitSnapshot,
    selectedIds,
    setSelectedIds,
    zoom,
    smartSelection,
    startDragGesture,
    endDragGesture
  });

useAlignmentCommands({ docRef, commitSnapshot, selectedIds, smartSelection, align: structural.align });

const [canvasSize, canvasSizeHost] = useElementSize<HTMLDivElement>();
  const viewportBox = useMemo(() => {
    return canvasSize.width > 0 && canvasSize.height > 0
      ? calculateVisibleViewport(pan, zoom, canvasSize.width, canvasSize.height, 250)
      : null;
  }, [pan.x, pan.y, zoom, canvasSize.width, canvasSize.height]);

  const editingPathElement = inline.editingPathId
    ? (() => {
      const el = findElementById(activePage.children, inline.editingPathId);
      return el && el.type === "path" ? (el as PathElement) : null;
    })()
    : null;

const mutateInputsRef = useRef({ selectedIds });
  mutateInputsRef.current = { selectedIds };

  const mutateSelected = useCallback(
    (updater: (el: DesignElement) => DesignElement, discrete = false) => {
      const { selectedIds } = mutateInputsRef.current;
const children = getActivePage(docRef.current).children;
      const virtualSelections: InstanceSelection[] = [];
      let hasReal = false;
      for (const id of selectedIds) {
        if (findElementById(children, id)) hasReal = true;
        else {
          const sel = resolveInstanceSelection(docRef.current, id);
          if (sel) virtualSelections.push(sel);
        }
      }
      if (virtualSelections.length > 0) {
        const virtualNext = commitInstanceOverrides(docRef.current, virtualSelections, updater);
        if (virtualNext) {
          if (!hasReal) {
            if (discrete) commitSnapshot(virtualNext);
            else setDoc(virtualNext);
            return;
          }
        } else if (!hasReal) {
          if (virtualSelections.some((s) => resolvedEditChangesNode(s.node, updater))) {
            hint.showHint(t("component.derivedChildLocked"));
          }
          return;
        }
      }
      if (!hasReal) return;

      const cur = getActivePage(docRef.current);
      const updatedElements = mapElements(cur.children, (item) => {
        if (selectedIds.has(item.id)) {
          let updated = updater({ ...item });
          if (isContainer(updated) && layoutOf(updated)) {
            updated = applyAutoLayout(updated);
          }
          if (
            updated.type === "instance" &&
            (updated.width !== item.width || updated.height !== item.height)
          ) {
            updated = { ...updated, sizeOverride: true };
          }

          if (isLineElement(item) && isLineElement(updated)) {
            const boxChanged = updated.width !== item.width || updated.height !== item.height;
            const deltaUnchanged = updated.dx === item.dx && updated.dy === item.dy;
            if (boxChanged && deltaUnchanged) {
              updated = setLineSize(updated as any, updated.width, updated.height) as any;
            }
          }
          if (
            item.type === "text" &&
            updated.type === "text" &&
            updated.x === item.x &&
            updated.width === item.width
          ) {
            updated = resolveTextEditBox(item, updated, isTextInAutoLayout(cur.children, item));
          }
          return updated;
        }
        return item;
      });

      const nextDoc = updateActivePageElements(docRef.current, relayoutDocumentTree(updatedElements));
      if (discrete) {
        commitSnapshot(nextDoc);
      } else {
        setDoc(nextDoc);
      }
    },
    [commitSnapshot, setDoc, docRef, hint.showHint]
  );

  const {
    reorder: handleLayerReorder,
    toggleVisibility: handleLayerToggleVisibility,
    toggleLock: handleLayerToggleLock,
    commitRename: handleLayerCommitRename
  } = useLayerRowActions({
    docRef,
    commitSnapshot,
    showHint: hint.showHint,
    endRename: () => inline.setRenamingId(null)
  });

  const {
    selectPage: handleSelectPage,
    addPage: handleAddPage,
    renamePage: handleRenamePage,
    deletePage: handleDeletePage,
    duplicatePage: handleDuplicatePage,
    reorderPage: handleReorderPage
  } = usePageManagement({
    docRef,
    setDoc,
    commitSnapshot,
    setSelectedIds,
    viewportRef,
    setPan,
    setZoom,
    onLeaveLayer: () => {
      inline.setEditingCanvasTextId(null);
      inline.setEditingPathId(null);
    }
  });

  const components = useMemo(() => collectComponents(doc), [doc]);

  const handleImportComponents = useComponentImport({ docRef, commitSnapshot, setHintMessage: hint.showHint });

  const { assetUsage, cleanUnusedAssets } = useAssetUsage({
    doc,
    docRef,
    commitSnapshot,
    showHint: hint.showHint
  });

const handleLocateComponent = useCallback(
    (componentId: string) => {
      const cur = docRef.current;
      const pageId = findComponentOwnerPageId(cur, componentId);
      if (pageId && pageId !== getActivePage(cur).id) {
        handleSelectPage(pageId);
      }
      setSelectedIds(new Set([componentId]));
const master = findElementById(getActivePage(docRef.current).children, componentId);
      if (!master) return;
      const origin = worldOriginOf(docRef.current, master);
      const box = elementAABB(master);
      focusOn({ x: box.x + origin.x, y: box.y + origin.y, width: box.width, height: box.height });
    },
    [focusOn, handleSelectPage, setSelectedIds]
  );

  const handleLayerCancelRename = useCallback(() => inline.setRenamingId(null), []);

useComponentCommands({
    docRef,
    commitSnapshot,
    setSelectedIds,
    selectedIds,
    primarySelected: primarySelected || null,
    locateComponent: handleLocateComponent,
    showHint: hint.showHint
  });

const framePresetViewportRef = useRef<FramePresetViewport>({ dropTopLeft, visibleWorldRect, focusOn });
  framePresetViewportRef.current = { dropTopLeft, visibleWorldRect, focusOn };

  const handleCreateFramePreset = useFramePresetCreate({
    docRef,
    commitSnapshot,
    select: setSelectedIds,
    setActiveTool: tool.setActiveTool,
    viewportRef: framePresetViewportRef
  });

  const [renamingPageId, setRenamingPageId] = useState<string | null>(null);
  const handleStartRenamePage = useCallback((pageId: string) => {
    setRenamingPageId(pageId);
  }, []);
  const handleCancelRenamePage = useCallback(() => {
    setRenamingPageId(null);
  }, []);

  const {
    contextMenu,
    contextMenuEntries,
    closeContextMenu,
    openCanvasContextMenu,
    openLayerContextMenu,
    openPageContextMenu
  } = useContextMenu({
    docRef,
    commitSnapshot,
    selectedIds,
    onRenamePage: handleStartRenamePage,
    onDuplicatePage: handleDuplicatePage,
    onDeletePage: handleDeletePage,
    onHint: hint.showHint
  });

  const findElementBounds = useCallback(
    (elementId: string) => {
      const page = getActivePage(docRef.current);
      const el = findElementById(page.children, elementId);
      if (!el) return undefined;
      const parentOrigin = computeParentOrigin(page.children, el.id);
      const box = elementWorldAABB(el, parentOrigin.x, parentOrigin.y);
      return { ...box, name: el.name ?? el.type, type: el.type };
    },
    [docRef]
  );

const handleFocusCommentThread = useCallback(
    (threadId: string) => {
      const thread = comments.comments.threads.find((item) => item.id === threadId);
      if (!thread) return;
      if (thread.pageId !== getActivePage(docRef.current).id) {
        handleSelectPage(thread.pageId);
      }
      const point = resolveCommentCanvasPoint(thread.target, findElementBounds);
      focusOn({ x: point.x, y: point.y, width: 0, height: 0 });
      comments.setActiveThreadId(threadId);
    },
    [comments, docRef, findElementBounds, focusOn, handleSelectPage]
  );

  const commentsOverlayProps: CommentsOverlayProps = {
    comments: comments.comments,
    pageId: activePage.id,
    viewport: { panX: pan.x, panY: pan.y, zoom },
    findElement: findElementBounds,
    onAddComment: comments.handleAddComment,
    onReplyComment: comments.handleReplyComment,
    onResolveComment: comments.handleResolveComment,
    onReopenComment: comments.handleReopenComment,
    onDeleteComment: comments.handleDeleteComment,
    onMoveComment: comments.handleMoveComment,
    draftTarget: comments.draftTarget,
    setDraftTarget: comments.setDraftTarget,
    activeThreadId: comments.activeThreadId,
    setActiveThreadId: comments.setActiveThreadId,
    hidden: !isUiVisible
  };

const pageNames = useMemo(
    () => Object.fromEntries(doc.pages.map((page) => [page.id, page.name ?? page.id])),
    [doc.pages]
  );

  const commentsPanelProps: CommentsPanelProps = useMemo(
    () => ({
      comments: comments.comments,
      pageId: activePage.id,
      pageNames,
      activeThreadId: comments.activeThreadId,
      onFocusThread: handleFocusCommentThread,
      onResolve: comments.handleResolveComment,
      onReopen: comments.handleReopenComment,
      onDelete: comments.handleDeleteComment
    }),
    [
      comments.comments,
      comments.activeThreadId,
      comments.handleResolveComment,
      comments.handleReopenComment,
      comments.handleDeleteComment,
      pageNames,
      activePage.id,
      handleFocusCommentThread
    ]
  );

const handleRecover = useCallback(() => {
    if (file.pendingRecovery) commitSnapshot(file.pendingRecovery);
    comments.replaceComments(file.recoveredComments);
  }, [file.pendingRecovery, file.recoveredComments, commitSnapshot, comments.replaceComments]);

  return (
    <EditorShell
      shellRef={editorHostRef}
      file={file}
      documentJson={documentJsonActions}
      hint={hint}
      ui={{
        isUiVisible,
        is4Corners,
        setIs4Corners,
        morphLines,
        setMorphLines
      }}
      docState={{
        doc,
        activePage,
        allElements,
        components,
        docRef,
        assetUsage,
        setDoc,
        commitSnapshot,
        startDragGesture,
        endDragGesture,
        editingPathElement
      }}
      selection={{ selectedIds, setSelectedIds, selectedElements, primarySelected: primarySelected || null, multiBounds }}
      viewport={{ canvasContainerRef, canvasSizeHost, zoom, pan, isCanvasPanning, isPanMode, handleWheel, viewportBox, dropTopLeft }}
      gestures={gestures}
      smart={{ ...smartSelectionGesture, smartSelection }}
      inline={inline}
      tool={tool}
      pen={pen}
      present={present}
      commands={{
        handleZoomIn,
        handleZoomOut,
        handleZoomFit,
        handleZoomActualSize: zoomToActualSize,
        handleAlignment: structural.align,
        selectByColor,
        handleBooleanAction: structural.boolean,
        handleLocateComponent,
        handleImportComponents,
        handleCleanUnusedAssets: cleanUnusedAssets,
        handleAssetInsert,
        handleAssetDropJson,
        handleEmbedAsset,
        handleInsertImage,
        handleInsertImageUrl,
        handleInsertVideoUrl,
        handleInsertHtmlUrl,
        handleInsertHtmlFile,
        handleInsertHtmlCode,
        handleImportHtmlFile,
        pendingAssets,
        handleAttachAssetFolder,
        handleDismissAssetFolder,
        handleImportFigmaExport,
        handleOnPathTextBounds,
        handleCreateFramePreset
      }}
      layers={{
        handleLayerReorder,
        handleLayerToggleVisibility,
        handleLayerToggleLock,
        handleLayerCommitRename,
        handleLayerCancelRename
      }}
      pages={{
        handleSelectPage,
        handleAddPage,
        handleStartRenamePage,
        handleRenamePage,
        handleDeletePage,
        handleDuplicatePage,
        handleReorderPage,
        renamingPageId,
        handleCancelRenamePage
      }}
      menu={{
        contextMenu,
        contextMenuEntries,
        closeContextMenu,
        openCanvasContextMenu,
        openLayerContextMenu,
        openPageContextMenu
      }}
      mutate={mutateSelected}
      htmlImportProgress={htmlImportProgress}
      commentsOverlayProps={commentsOverlayProps}
      commentsPanelProps={commentsPanelProps}
      commentsOpen={tool.activeTool === "comment"}
      onRecover={handleRecover}
    />
  );
}
