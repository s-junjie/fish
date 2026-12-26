import { ContainerElement, DesignDocument, DesignElement, InstanceElement, Page, PathElement } from "../core/dsl/types";
import { getActivePage, updateActivePage, updateActivePageElements } from "../core/dsl/document-ops";
import { useState, useRef, useCallback, useMemo } from "preact/hooks";
import { collectDescendantIds } from "../core/geometry/tree-query";
import { mapElements } from "../core/geometry/tree-edit";
import { findElementAtPoint } from "../core/geometry/tree-hit";
import { canContainerScroll, clampScrollOffset, findScrollableContainersAtPoint, hasScrollableOverflow } from "../core/geometry/scroll-bounds";
import { collectComponents } from "../core/interactions/component-inventory";
import { nextTerminalFreeTrigger } from "../core/dsl/interactions";
import type { ViewportBox } from "../core/geometry/cull";
import { TITLE_BAR_HEIGHT } from "./toolbar/titlebar-layout";
import { t } from "../i18n";
import { TopNoticeStack } from "./TopNoticeStack";
import { McpConnectBanner } from "./McpConnectBanner";
import { FileMismatchDialog } from "./toolbar/FileMismatchDialog";
import { ImportJsonDialog } from "./toolbar/ImportJsonDialog";
import { HistoryPanel } from "./HistoryPanel";
import { MissingFontsDialog } from "./MissingFontsDialog";
import { LayerPanel } from "./LayerPanel";
import { CanvasArea } from "./canvas/CanvasArea";
import type { CommentsOverlayProps } from "./canvas/CommentsOverlay";
import type { CommentsPanelProps } from "./comments/CommentsPanel";
import { CommentsRail } from "./comments/CommentsRail";
import { ContextMenu } from "./context-menu/ContextMenu";
import { InspectorPanel } from "./inspector/InspectorPanel";
import { BottomToolbar } from "./toolbar/BottomToolbar";
import { BottomAgentPill } from "./toolbar/BottomAgentPill";
import { BottomControlsPill } from "./toolbar/BottomControlsPill";
import { ContextualHud } from "./canvas-hud/ContextualHud";
import { GlobalTooltip } from "./GlobalTooltip";
import { canvasElementDragging } from "./workspace-state";
import { PresentOverlay } from "./present/PresentOverlay";
import { TitleBar } from "./toolbar/TitleBar";
import { PluginPanelsLayer } from "./plugins/PluginPanelsLayer";
import { usePluginContexts } from "./plugins/usePluginContexts";
import type { PluginCommentsBridge, PluginTransactionHandle } from "../core/plugins/plugin-contract";
import {
  agentPanelOpen,
  agentPendingHandoff,
  consumeAgentHandoff,
  consumeHandoff,
  openAgentPanel,
  openPluginPanel,
  pendingHandoff,
  toggleAgentPanel
} from "./plugins/plugin-runtime";
import { useUpdateStatus } from "./hooks/useUpdateStatus";
import { useHostLifecycle } from "./hooks/lifecycle";
import { useSignalValue } from "./hooks/useSignalValue";
import { MutateContext, MutateSelected } from "./inspector/mutate-channel";
import { inspectorTab as inspectorTabSignal, type InspectorTab } from "./inspector/inspector-tab";
import { requestInteractionEdit } from "./inspector/interaction-edit-request";
import { StylePreviewContext, useStylePreviewController } from "./inspector/style-preview-channel";
import type { AlignmentType } from "../core/interactions/alignment";
import type { BooleanOp } from "../core/geometry/boolean-ops";
import type { SmartSelectionInfo } from "../core/geometry/smart-selection";
import type { FramePreset } from "../core/frame-presets";
import type { useAssetInsertion } from "./hooks/useAssetInsertion";
import type { useComponentImport } from "./hooks/useComponentImport";
import type { useLayerRowActions } from "./hooks/useLayerRowActions";
import type { usePageManagement } from "./hooks/usePageManagement";
import type { useContextMenu } from "./context-menu/useContextMenu";
import type { useZoomCommands } from "./hooks/useZoomCommands";
import type { ToolState } from "./hooks/useToolState";
import type { useCanvasGestures } from "./hooks/useCanvasGestures";
import type { useInlineEditing } from "./hooks/useInlineEditing";
import type { useSmartSelectionGesture } from "./hooks/useSmartSelectionGesture";
import type { usePresentation } from "./present/usePresentation";
import type { useFileWriteback } from "./hooks/useFileWriteback";
import type { useDocumentJsonActions } from "./hooks/useDocumentJsonActions";
import type { useHint } from "./hooks/useHint";

export interface EditorUiState {
  isUiVisible: boolean;
  is4Corners: boolean;
  setIs4Corners: (val: boolean) => void;
  morphLines: boolean;
  setMorphLines: (val: boolean) => void;
}

export interface EditorDocState {
  doc: DesignDocument;
  activePage: Page;
  allElements: DesignElement[];
  components: ReturnType<typeof collectComponents>;
  docRef: { current: DesignDocument };
assetUsage: Map<string, number>;
  setDoc: (updater: DesignDocument | ((prev: DesignDocument) => DesignDocument)) => void;
editingPathElement: PathElement | null;
  commitSnapshot: (doc: DesignDocument) => void;
  undo: () => void;
  redo: () => void;
  beginTransaction: () => PluginTransactionHandle;
  setPreviewDoc: (doc: DesignDocument | null) => void;
  setRunPreview?: (runId: string, doc: DesignDocument | null) => void;
  commitScopedOps?: (apply: (latestDoc: DesignDocument) => DesignDocument | null) => DesignDocument;
  startDragGesture: () => void;
  endDragGesture: () => void;
  gestureActive?: boolean;
}

export interface EditorSelectionState {
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  selectedElements: DesignElement[];
  primarySelected: DesignElement | null;
  multiBounds: { minX: number; minY: number; width: number; height: number } | null;
}

export interface EditorViewportState {
  canvasContainerRef: { current: HTMLDivElement | null };
  canvasSizeHost: (el: HTMLDivElement | null) => void;
  zoom: number;
  pan: { x: number; y: number };
  isCanvasPanning: boolean;
  isPanMode: boolean;
  handleWheel: (e: any) => void;
  viewportBox: ViewportBox | null;
  dropTopLeft: (size: { width: number; height: number }) => { x: number; y: number };
  focusElements: (elements: DesignElement[]) => void;
}

export interface EditorCommands {
  handleZoomIn: ReturnType<typeof useZoomCommands>["zoomIn"];
  handleZoomOut: ReturnType<typeof useZoomCommands>["zoomOut"];
handleZoomFit: () => void;
  handleZoomActualSize: () => void;
  handleAlignment: (type: AlignmentType) => void;
  selectByColor: (ids: string[]) => void;
  handleBooleanAction: (op: BooleanOp) => void;
  handleLocateComponent: (componentId: string) => void;
  handleImportComponents: ReturnType<typeof useComponentImport>;
  handleCleanUnusedAssets: () => void;
  handleAssetInsert: ReturnType<typeof useAssetInsertion>["insertAsset"];
  handleAssetDropJson: ReturnType<typeof useAssetInsertion>["dropAssetJson"];
  handleEmbedAsset: ReturnType<typeof useAssetInsertion>["embedAsset"];
  handleInsertImage: ReturnType<typeof useAssetInsertion>["insertImageFile"];
  handleInsertImageUrl: ReturnType<typeof useAssetInsertion>["insertImageUrl"];
  handleInsertVideoUrl: ReturnType<typeof useAssetInsertion>["insertVideoUrl"];
  handleInsertHtmlUrl: ReturnType<typeof useAssetInsertion>["insertHtmlUrl"];
  handleInsertHtmlFile: ReturnType<typeof useAssetInsertion>["insertHtmlFile"];
  handleOnPathTextBounds: (id: string, box: { x: number; y: number; width: number; height: number }) => void;
handleCreateFramePreset: (preset: FramePreset) => void;
}

export interface EditorLayerCommands {
  handleLayerReorder: ReturnType<typeof useLayerRowActions>["reorder"];
  handleLayerToggleVisibility: ReturnType<typeof useLayerRowActions>["toggleVisibility"];
  handleLayerToggleLock: ReturnType<typeof useLayerRowActions>["toggleLock"];
  handleLayerCommitRename: ReturnType<typeof useLayerRowActions>["commitRename"];
  handleLayerCancelRename: () => void;
}

export interface EditorPageCommands {
  handleSelectPage: ReturnType<typeof usePageManagement>["selectPage"];
  handleAddPage: ReturnType<typeof usePageManagement>["addPage"];
  handleStartRenamePage: (pageId: string) => void;
  handleRenamePage: ReturnType<typeof usePageManagement>["renamePage"];
  handleDeletePage: ReturnType<typeof usePageManagement>["deletePage"];
  handleDuplicatePage: ReturnType<typeof usePageManagement>["duplicatePage"];
  handleReorderPage: ReturnType<typeof usePageManagement>["reorderPage"];
  renamingPageId: string | null;
  handleCancelRenamePage: () => void;
}

export interface EditorContextMenuState {
  contextMenu: ReturnType<typeof useContextMenu>["contextMenu"];
  contextMenuEntries: ReturnType<typeof useContextMenu>["contextMenuEntries"];
  closeContextMenu: ReturnType<typeof useContextMenu>["closeContextMenu"];
  openCanvasContextMenu: ReturnType<typeof useContextMenu>["openCanvasContextMenu"];
  openLayerContextMenu: ReturnType<typeof useContextMenu>["openLayerContextMenu"];
  openPageContextMenu: ReturnType<typeof useContextMenu>["openPageContextMenu"];
}

export interface EditorShellProps {
shellRef?: (el: HTMLElement | null) => void;
  file: ReturnType<typeof useFileWriteback>;
  documentJson: ReturnType<typeof useDocumentJsonActions>;
  hint: ReturnType<typeof useHint>;
  ui: EditorUiState;
  docState: EditorDocState;
  selection: EditorSelectionState;
  viewport: EditorViewportState;
  gestures: ReturnType<typeof useCanvasGestures>;
smart: ReturnType<typeof useSmartSelectionGesture> & { smartSelection: SmartSelectionInfo | null };
  inline: ReturnType<typeof useInlineEditing>;
  tool: ToolState;
  present: ReturnType<typeof usePresentation>;
  commands: EditorCommands;
  layers: EditorLayerCommands;
  pages: EditorPageCommands;
  menu: EditorContextMenuState;
mutate: MutateSelected;
  commentsOverlayProps?: CommentsOverlayProps | null;
  commentsPanelProps?: CommentsPanelProps | null;
  commentsBridge?: PluginCommentsBridge;
commentsOpen?: boolean;
onRecover?: () => void;
}

export function EditorShell(p: EditorShellProps) {
  const { file, documentJson, hint, tool, inline, present, mutate, gestures } = p;
  const { isUiVisible, is4Corners, setIs4Corners, morphLines, setMorphLines } = p.ui;
  const inspectorTab = useSignalValue(inspectorTabSignal);
  const handleInspectorTabChange = useCallback((next: InspectorTab) => {
    if (next === "agent") openAgentPanel();
    else inspectorTabSignal.value = next;
  }, []);
  const [hoveredPair, setHoveredPair] = useState<{ forId: string | undefined; pairId: string | null } | null>(null);
  const [elementState, setElementState] = useState<{ id: string | undefined; state: "default" | "hover" | "pressed" }>({
    id: undefined,
    state: "default"
  });
  const {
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
    gestureActive = false,
    editingPathElement
  } = p.docState;
const updates = useUpdateStatus(doc, file.noteUpdatedFile);
const stylePreview = useStylePreviewController(docRef, setDoc);
  const { selectedIds, setSelectedIds, selectedElements, primarySelected, multiBounds } = p.selection;

  const selectedId = primarySelected?.id;
  const hoverPairId = hoveredPair && hoveredPair.forId === selectedId ? hoveredPair.pairId : null;
  const setHoverPairId = (pairId: string | null) => setHoveredPair({ forId: selectedId, pairId });
  const editingElementState = elementState.id === selectedId ? elementState.state : "default";
  const setEditingElementState = (state: "default" | "hover" | "pressed") =>
    setElementState({ id: selectedId, state });

  const handleCustomOverlayOffsetChange = useCallback(
    (interactionIndex: number, x: number, y: number, commit = false) => {
      mutate((el) => {
        const list = el.interactions;
        if (!list || !list[interactionIndex]) return el;
        const target = list[interactionIndex];
        if (target.action !== "open-overlay") return el;
        const nextList = list.map((item, idx) =>
          idx === interactionIndex
            ? { ...item, overlay: { ...item.overlay, position: "custom" as const, x, y } }
            : item
        );
        return { ...el, interactions: nextList };
      }, commit);
    },
    [mutate]
  );

  const handleCustomOverlayResize = useCallback(
    (interactionIndex: number, x: number, y: number, width: number, height: number, commit = false) => {
      mutate((el) => {
        const list = el.interactions;
        if (!list || !list[interactionIndex]) return el;
        const target = list[interactionIndex];
        if (target.action !== "open-overlay") return el;
        const nextList = list.map((item, idx) =>
          idx === interactionIndex
            ? { ...item, overlay: { ...item.overlay, position: "custom" as const, x, y, width, height } }
            : item
        );
        return { ...el, interactions: nextList };
      }, commit);
    },
    [mutate]
  );

  const handleFlowConnect = useCallback(
    (targetFrameId: string, action: "navigate" | "open-overlay") => {
      mutate((el) => {
        const list = el.interactions ?? [];
        if (list.some((item) => item.action === action && item.frame === targetFrameId)) return el;
        const trigger = nextTerminalFreeTrigger(list);
        if (!trigger) return el;
        return { ...el, interactions: [...list, { trigger, action, frame: targetFrameId }] };
      }, true);
    },
    [mutate]
  );

  const handleFlowEdgeSelect = useCallback(
    (sourceId: string, index: number) => {
      setSelectedIds(new Set([sourceId]));
      requestInteractionEdit(sourceId, index);
    },
    [setSelectedIds]
  );

  const handleSetStartFrame = useCallback(
    (frameId: string) => {
      setDoc((prev) => updateActivePage(prev, () => ({ startFrameId: frameId })));
    },
    [setDoc]
  );

  const {
    canvasContainerRef,
    zoom,
    pan,
    isCanvasPanning,
    isPanMode,
    handleWheel,
    viewportBox,
    dropTopLeft,
    focusElements
  } = p.viewport;

  const scrollCommitTimerRef = useRef<number | null>(null);

  useHostLifecycle(() => () => {
    if (scrollCommitTimerRef.current !== null) clearTimeout(scrollCommitTimerRef.current);
  });

  const pageWheelNeedsHitTest = useMemo(() => {
    const stack: DesignElement[] = [...activePage.children];
    while (stack.length > 0) {
      const el = stack.pop()!;
      if (el.type === "html") return true;
      const ov = (el as { overflow?: string }).overflow;
      const ovx = (el as { overflowX?: string }).overflowX;
      const ovy = (el as { overflowY?: string }).overflowY;
      if (
        ov === "auto" ||
        ov === "scroll" ||
        ovx === "auto" ||
        ovx === "scroll" ||
        ovy === "auto" ||
        ovy === "scroll"
      ) {
        return true;
      }
      if ("children" in el && Array.isArray(el.children)) {
        for (let i = 0; i < el.children.length; i++) stack.push(el.children[i]);
      }
    }
    return false;
  }, [activePage.children]);

  const handleCanvasWheel = useCallback((e: WheelEvent) => {
    if (e.ctrlKey || e.metaKey || !pageWheelNeedsHitTest) {
      handleWheel(e);
      return;
    }
    const container = canvasContainerRef.current;
    if (!container) {
      handleWheel(e);
      return;
    }
    const rect = container.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    const worldX = (mouseX - pan.x) / zoom;
    const worldY = (mouseY - pan.y) / zoom;

    const page = getActivePage(docRef.current);

const hit = findElementAtPoint(page.children, worldX, worldY, { includeLocked: true });
    if (hit && hit.type === "html") {
      e.preventDefault();
      e.stopPropagation();
      const iframe = container.querySelector<HTMLIFrameElement>(`iframe[data-html-embed-id="${hit.id}"]`);
      if (iframe && iframe.contentWindow) {
        try {
          iframe.contentWindow.scrollBy({ left: e.deltaX, top: e.deltaY, behavior: "auto" });
        } catch {
}
      }
      return;
    }

    const candidates = findScrollableContainersAtPoint(page.children, worldX, worldY, docRef.current);
    if (candidates.length > 0) {
      let target: (ContainerElement | InstanceElement) | null = null;
      for (const cand of candidates) {
        if (canContainerScroll(cand, e.deltaX, e.deltaY, docRef.current)) {
          target = cand;
          break;
        }
      }

      if (target) {
        e.preventDefault();
        e.stopPropagation();

        const curX = target.scrollX ?? 0;
        const curY = target.scrollY ?? 0;
        const { scrollX: nextX, scrollY: nextY } = clampScrollOffset(
          target as any,
          curX + e.deltaX,
          curY + e.deltaY,
          undefined,
          docRef.current
        );

        if (nextX !== curX || nextY !== curY) {
          const targetId = target.id;
          setDoc((prev) => {
            const p = getActivePage(prev);
            const nextChildren = mapElements(p.children, (el) =>
              el.id === targetId ? ({ ...el, scrollX: nextX, scrollY: nextY } as DesignElement) : el
            );
            return updateActivePageElements(prev, nextChildren);
          });

          if (scrollCommitTimerRef.current !== null) {
            clearTimeout(scrollCommitTimerRef.current);
          }
          scrollCommitTimerRef.current = window.setTimeout(() => {
            commitSnapshot(docRef.current);
            scrollCommitTimerRef.current = null;
          }, 250);
        }
        return;
      }

      const hasOverflow = candidates.some((cand) => hasScrollableOverflow(cand, docRef.current));
      if (hasOverflow) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }

    handleWheel(e);
  }, [handleWheel, pageWheelNeedsHitTest, canvasContainerRef, pan, zoom, docRef, setDoc, commitSnapshot]);
  const {
    dragOverFrameId,
    dropSlot,
    activeGuides,
    marqueeRect,
    shapeDraft,
    measurement,
    hoverSelectId,
    handleCanvasMouseDown,
    handleCanvasMouseMove,
    handleCanvasMouseLeave,
    handleCanvasClick,
    handleElementMouseDown,
    handleResizePointerDown,
    handleMultiResizePointerDown,
    handleRotatePointerDown,
    handleLineEndpointPointerDown,
    handleRadiusPointerDown,
    handleStartOffsetPointerDown,
    handleGradientHandlePointerDown,
    handleGradientStopPointerDown,
    handleGradientStopInsert,
    handleGradientStopDelete
  } = p.gestures;
  const {
    smartSelection,
    isSmartDragActive,
    isGapDragActive,
    swapDropBox,
    handleGapDragStart,
    handlePaddingDragStart,
    handleTidySpacing,
    handleDotDragStart
  } = p.smart;
  const {
    handleZoomIn,
    handleZoomOut,
    handleZoomFit,
    handleZoomActualSize,
    handleAlignment,
    selectByColor,
    handleBooleanAction,
    handleLocateComponent,
    handleImportComponents,
    handleCleanUnusedAssets,
    handleAssetInsert,
    handleAssetDropJson,
    handleEmbedAsset,
    handleInsertImage,
    handleInsertImageUrl,
    handleInsertVideoUrl,
    handleInsertHtmlUrl,
    handleInsertHtmlFile,
    handleOnPathTextBounds,
    handleCreateFramePreset
  } = p.commands;
  const {
    handleLayerReorder,
    handleLayerToggleVisibility,
    handleLayerToggleLock,
    handleLayerCommitRename,
    handleLayerCancelRename
  } = p.layers;
  const {
    handleSelectPage,
    handleAddPage,
    handleStartRenamePage,
    handleRenamePage,
    handleDeletePage,
    handleDuplicatePage,
    handleReorderPage,
    renamingPageId,
    handleCancelRenamePage
  } = p.pages;
  const {
    contextMenu,
    contextMenuEntries,
    closeContextMenu,
    openCanvasContextMenu,
    openLayerContextMenu,
    openPageContextMenu
  } = p.menu;

  const handoff = useSignalValue(pendingHandoff);
  const agentOpen = useSignalValue(agentPanelOpen);
  const agentHandoff = useSignalValue(agentPendingHandoff);
  const isCanvasDragging = useSignalValue(canvasElementDragging);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const commentsMode = Boolean(p.commentsOpen && p.commentsPanelProps);
  const agentDocked = false;
  const rightRailVisible = !commentsMode;

  const handleInsertImageUrlToolbar = useCallback(
    (url: string, signal?: AbortSignal) => handleInsertImageUrl(url, undefined, undefined, signal),
    [handleInsertImageUrl]
  );
  const handleInsertVideoUrlToolbar = useCallback(
    (url: string, signal?: AbortSignal) => handleInsertVideoUrl(url, undefined, undefined, signal),
    [handleInsertVideoUrl]
  );
  const handleInsertHtmlUrlToolbar = useCallback(
    (url: string) => handleInsertHtmlUrl(url, undefined, undefined),
    [handleInsertHtmlUrl]
  );
  const handleOpenPluginToolbar = useCallback((pluginId: string) => {
    openPluginPanel(pluginId);
  }, []);
  const { pluginContext, agentContext } = usePluginContexts({
    docRef,
    canvasContainerRef,
    pan,
    zoom,
    primarySelected: primarySelected || null,
    selectedIds,
    commitSnapshot,
    undo: p.docState.undo,
    redo: p.docState.redo,
    beginTransaction: p.docState.beginTransaction,
    setPreviewDoc: p.docState.setPreviewDoc,
    setRunPreview: p.docState.setRunPreview,
    commitScopedOps: p.docState.commitScopedOps,
    setSelectedIds,
    focusElements,
    notify: hint.showHint,
    dropTopLeft,
    commentsBridge: p.commentsBridge,
    handoff,
    consumeHandoff,
    agentHandoff,
    consumeAgentHandoff
  });

  const restoreVersion = (id: string) => {
    void file.controllerRef.current?.restoreVersion(id).then((ok) => {
      if (!ok) return;
      file.closeHistory();
      hint.showHint(t("history.restoreDone"));
    });
  };

  return (
    <MutateContext.Provider value={mutate}>
      <div ref={p.shellRef} className="relative h-screen w-screen bg-paper text-ink overflow-hidden select-none">
        <TitleBar
          hidden={!isUiVisible}
          docName={file.writebackTarget ?? file.openedDocName ?? null}
          autosaveStatus={file.autosaveStatus}
          saveStatus={file.saveStatus}
          showActivateAutosave={file.showActivateAutosave}
          writebackTarget={file.writebackTarget}
          openedName={file.openedName}
          filePath={file.filePath}
          fileDirectory={file.fileDirectory}
          savedAsCopyOf={file.savedAsCopyOf}
          otherTabActive={file.otherTabActive}
          writebackPaused={file.writebackPaused}
          onActivateAutosave={file.activateAutosave}
          onToggleWritebackPaused={file.setWritebackPaused}
          onSave={file.triggerSave}
          onSaveAs={file.triggerSaveAs}
          onSaveReadOnly={file.triggerSaveAsReadOnly}
          onSavePresentation={file.triggerSaveAsPresentation}
          onNewFile={file.triggerNewFile}
          onOpenHistory={() => (file.showHistory ? file.closeHistory() : file.openHistory())}
          historyOpen={file.showHistory}
          commentsActive={tool.activeTool === "comment"}
          onComment={() => {
            inline.exitPathEdit();
            tool.setActiveTool(tool.activeTool === "comment" ? "select" : "comment");
          }}
          onExportJson={documentJson.exportJson}
          onImportJson={documentJson.openImport}
          onImportFromFile={documentJson.importFromFile}
          canUseFilePicker={documentJson.canUseFilePicker}
          onPresent={present.start}
          updates={updates}
        />

        <McpConnectBanner />

        <TopNoticeStack
          pendingRecovery={file.pendingRecovery}
          onRecover={p.onRecover}
          openedName={file.openedName}
          loadFailed={file.loadFailed}
          hintMessage={hint.hintMessage}
          onHintDismiss={hint.dismissHint}
          busyMessage={hint.busyMessage}
          saveStatus={file.saveStatus}
          historyOpen={file.showHistory}
          previewingId={file.previewingId}
          onRestorePreview={restoreVersion}
          onCloseHistory={file.closeHistory}
          fileConflict={file.fileConflict}
          fileUpdated={file.fileUpdated}
          onLoadFromDisk={file.loadFromDisk}
          onKeepMine={file.keepMine}
          onDismissFileUpdated={file.dismissFileUpdated}
          commitSnapshot={commitSnapshot}
          setPendingRecovery={file.setPendingRecovery}
          controllerRef={file.controllerRef}
        />

        {file.pickMismatch && (
          <FileMismatchDialog
            reason={file.pickMismatch.reason}
            openedName={file.openedName}
            filePath={file.filePath}
            fileDirectory={file.fileDirectory}
            onDismiss={file.dismissPickMismatch}
onRetry={() => {
              void file.activateAutosave();
            }}
          />
        )}


        {documentJson.pendingImport && (
          <ImportJsonDialog
            picked={documentJson.pendingImport}
            writebackTarget={file.writebackTarget}
            onDismiss={documentJson.closeImport}
            onReplace={() => documentJson.replaceWith(documentJson.pendingImport!.doc)}
            onMerge={() => documentJson.mergeWith(documentJson.pendingImport!.doc)}
          />
        )}

        <MissingFontsDialog doc={doc} commitSnapshot={commitSnapshot} selectedIds={selectedIds} />

        {file.showHistory && (
          <HistoryPanel versions={file.versions}
            hidden={!isUiVisible || isCanvasDragging}
            previewingId={file.previewingId}
            onPreview={file.previewVersion}
            onExitPreview={file.exitPreview}
            onClose={file.closeHistory}
            onRestore={restoreVersion}
            onName={(id, label) => file.controllerRef.current?.nameVersion(id, label)}
            onDelete={(id) => file.controllerRef.current?.deleteVersion(id)}
            onExport={(id) => file.controllerRef.current?.exportVersion(id)}
          />
        )}

        <LayerPanel
          hidden={!isUiVisible}
          dragHidden={isCanvasDragging}
          elements={activePage.children}
          totalCount={allElements.length}
          selectedIds={selectedIds}
          primarySelectedId={primarySelected?.id}
          onSelect={setSelectedIds}
          onReorder={handleLayerReorder}
          onToggleVisibility={handleLayerToggleVisibility}
          onToggleLock={handleLayerToggleLock}
          renamingId={inline.renamingId}
          onStartRename={inline.handleLayerStartRename}
          onCommitRename={handleLayerCommitRename}
          onCancelRename={handleLayerCancelRename}
          pages={doc.pages}
          activePageId={doc.activePageId}
          onSelectPage={handleSelectPage}
          onAddPage={handleAddPage}
          onStartRenamePage={handleStartRenamePage}
          onRenamePage={handleRenamePage}
          onDeletePage={handleDeletePage}
          onDuplicatePage={handleDuplicatePage}
          onReorderPage={handleReorderPage}
          onPageContextMenu={openPageContextMenu}
          renamingPageId={renamingPageId}
          onCancelRenamePage={handleCancelRenamePage}
          assets={doc.assets || []}
          components={components}
          docRef={docRef}
          assetUsage={assetUsage}
          onAssetInsert={handleAssetInsert}
          onSelectComponent={handleLocateComponent}
          onImportComponents={handleImportComponents}
          onCleanUnusedAssets={handleCleanUnusedAssets}
          onRowContextMenu={openLayerContextMenu}
          onEmbedAsset={handleEmbedAsset}
        />

        <CanvasArea
          presentActive={present.active}
          canvasContainerRef={canvasContainerRef}
          canvasSizeHost={p.viewport.canvasSizeHost}
          doc={doc}
          allElements={allElements}
          docRef={docRef}
          zoom={zoom}
          pan={pan}
          isCanvasPanning={isCanvasPanning}
          isPanMode={isPanMode}
          activeTool={tool.activeTool}
          selectedIds={selectedIds}
          setSelectedIds={setSelectedIds}
          selectedElements={selectedElements}
          primarySelected={primarySelected || null}
          multiBounds={multiBounds}
          activeGuides={activeGuides}
          marqueeRect={marqueeRect}
          shapeDraft={shapeDraft}
          measurement={measurement}
          smartSelection={smartSelection}
          isSmartDragActive={isSmartDragActive}
          isGapDragActive={isGapDragActive}
          showMorphLines={morphLines}
          morphHighlightId={hoverPairId}
          swapDropBox={swapDropBox}
          onGapDragStart={handleGapDragStart}
          onPaddingDragStart={handlePaddingDragStart}
          onTidySpacing={handleTidySpacing}
          onDotDragStart={handleDotDragStart}
          viewportBox={viewportBox}
          editingPathElement={editingPathElement}
          booleanPreview={gestureActive}
          vectorTool={inline.vectorTool}
          activeVertexId={inline.activeVertexId}
          activeOutTangent={inline.activeOutTangent}
          selectedVertexIds={inline.selectedVertexIds}
          selectedSegmentIds={inline.selectedSegmentIds}
          selectedRegionIdxs={inline.selectedRegionIdxs}
          onSelectOnlyVertex={inline.selectOnlyVertex}
          onToggleVertex={inline.toggleVertex}
          onSelectOnlySegment={inline.selectOnlySegment}
          onToggleSegment={inline.toggleSegment}
          onSelectOnlyRegion={inline.selectOnlyRegion}
          onToggleRegion={inline.toggleRegion}
          onSetActiveVertex={(vIdx, outTan) => {
            inline.setActiveVertexId(vIdx);
            inline.setActiveOutTangent(outTan ?? null);
          }}
          onStartPenAt={inline.startPenAt}
          onCommitNetwork={inline.commitNetwork}
          onCommitNetworkById={inline.commitNetworkById}
          onDeleteSelection={inline.deleteSelection}
          onHealDeleteSelection={inline.healDeleteSelection}
          onJoinSelection={inline.joinSelection}
          onNudgeSelection={inline.nudgeSelection}
          onPathDragStart={startDragGesture}
          onPathDragEnd={endDragGesture}
          onExitPathEdit={inline.exitPathEdit}
          onCustomOverlayDragStart={startDragGesture}
          onCustomOverlayDragEnd={endDragGesture}
          onCustomOverlayOffsetChange={handleCustomOverlayOffsetChange}
          onCustomOverlayResize={handleCustomOverlayResize}
          prototypeMode={inspectorTab === "prototype"}
          onFlowConnect={handleFlowConnect}
          onFlowEdgeSelect={handleFlowEdgeSelect}
          onSetStartFrame={handleSetStartFrame}
          dragOverFrameId={dragOverFrameId}
          hoverSelectId={hoverSelectId}
          dropSlot={dropSlot}
          editingCanvasTextId={inline.editingCanvasTextId}
          canvasTextDraft={inline.canvasTextDraft}
          setCanvasTextDraft={inline.changeCanvasTextDraft}
          canvasTextInputRef={inline.canvasTextInputRef}
          onCanvasMouseDown={handleCanvasMouseDown}
          onCanvasMouseMove={handleCanvasMouseMove}
          onCanvasMouseLeave={handleCanvasMouseLeave}
          onWheel={handleCanvasWheel}
          onCanvasClick={handleCanvasClick}
          onElementMouseDown={handleElementMouseDown}
          onResizePointerDown={handleResizePointerDown}
          onMultiResizePointerDown={handleMultiResizePointerDown}
          onRotatePointerDown={handleRotatePointerDown}
          onEndpointPointerDown={handleLineEndpointPointerDown}
          onRadiusPointerDown={handleRadiusPointerDown}
          onStartCanvasTextEdit={inline.startCanvasTextEdit}
          onTextSelect={inline.reportCanvasTextSelection}
          onCommitCanvasText={inline.commitCanvasText}
          onCancelCanvasText={inline.cancelCanvasText}
          onUndoCanvasText={inline.undoCanvasText}
          onRedoCanvasText={inline.redoCanvasText}
          onOnPathTextBounds={handleOnPathTextBounds}
          onStartOffsetPointerDown={handleStartOffsetPointerDown}
          onGradientHandlePointerDown={handleGradientHandlePointerDown}
          onGradientStopPointerDown={handleGradientStopPointerDown}
          onGradientStopInsert={handleGradientStopInsert}
          onGradientStopDelete={handleGradientStopDelete}
          onCropMovePointerDown={gestures.handleCropMovePointerDown}
          onCropHandlePointerDown={gestures.handleCropHandlePointerDown}
          onCropRotatePointerDown={gestures.handleCropRotatePointerDown}
          onInsertImage={handleInsertImage}
          onAssetDrop={handleAssetDropJson}
          onImportFiles={documentJson.importDroppedFiles}
          onContextMenu={openCanvasContextMenu}
          commentsOverlayProps={p.commentsOverlayProps}
          editingElementState={editingElementState}
        />

        {contextMenu && (
          <ContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            entries={contextMenuEntries}
            onClose={closeContextMenu}
          />
        )}

        <StylePreviewContext.Provider value={stylePreview}>
          <InspectorPanel
            hidden={!isUiVisible || commentsMode || file.showHistory}
            dragHidden={isCanvasDragging}
            doc={doc}
            setDoc={setDoc}
            docRef={docRef}
            tab={inspectorTab}
            onTabChange={handleInspectorTabChange}
            selectedElements={selectedElements}
            primarySelected={primarySelected || null}
            selectedIds={selectedIds}
            setSelectedIds={setSelectedIds}
            multiBounds={multiBounds}
            is4Corners={is4Corners}
            onToggle4Corners={setIs4Corners}
            showMorphLines={morphLines}
            onToggleMorphLines={setMorphLines}
            onHoverMorphPair={setHoverPairId}
            onAlign={handleAlignment}
            onSelectByColor={selectByColor}
            isScaleToolActive={tool.isScaleTool}
            isFrameToolActive={tool.activeTool === "frame"}
            onCreateFramePreset={handleCreateFramePreset}
            scaleAnchor={tool.scaleTool.anchor}
            onScaleAnchorChange={tool.scaleTool.setAnchor}
            scaleReference={tool.scaleTool.reference}
            onLeaveScaleTool={tool.scaleTool.leave}
            onBooleanAction={handleBooleanAction}
            vectorTool={inline.vectorTool}
            onVectorToolChange={inline.setVectorTool}
            onCommitSnapshot={commitSnapshot}
            onLocateComponent={handleLocateComponent}
            onHint={hint.showHint}
            onDragStart={startDragGesture}
            onDragEnd={endDragGesture}
            canvasContainerRef={canvasContainerRef}
            editingPathElement={editingPathElement}
            selectedVertexIds={inline.selectedVertexIds}
            selectedRegionIdxs={inline.selectedRegionIdxs}
            onSelectOnlyVertex={inline.selectOnlyVertex}
            onCommitNetwork={inline.commitNetwork}
            onJoinSelection={inline.joinSelection}
            onSetMirrorMode={inline.setMirrorMode}
            onExitPathEdit={inline.exitPathEdit}
            activeTextSelection={inline.activeTextSelection}
            editingState={editingElementState}
            onChangeEditingState={setEditingElementState}
            agentDocked={agentDocked}
            agentContext={agentContext}
          />
        </StylePreviewContext.Provider>

        {commentsMode && p.commentsPanelProps && (
          <CommentsRail
            {...p.commentsPanelProps}
            hidden={!isUiVisible}
            onExit={() => p.tool.setActiveTool("select")}
          />
        )}

        <BottomToolbar
          hidden={!isUiVisible || file.showHistory}
          activeTool={tool.activeTool}
          setActiveTool={tool.setActiveTool}
          currentNavTool={tool.currentNavTool}
          setCurrentNavTool={tool.setCurrentNavTool}
          currentShapeTool={tool.currentShapeTool}
          setCurrentShapeTool={tool.setCurrentShapeTool}
          isCanvasPanning={isCanvasPanning}
          setHintMessage={hint.showHint}
          onImageFileSelect={handleInsertImage}
          onImageUrlSelect={handleInsertImageUrlToolbar}
          onVideoFileSelect={handleInsertImage}
          onVideoUrlSelect={handleInsertVideoUrlToolbar}
          onHtmlFileSelect={handleInsertHtmlFile}
          onHtmlUrlSelect={handleInsertHtmlUrlToolbar}
          onSetScaleTool={tool.scaleTool.toggle}
          onOpenPlugin={handleOpenPluginToolbar}
          onExitPathEdit={inline.exitPathEdit}
        />

        <BottomAgentPill
          hidden={!isUiVisible || file.showHistory}
          agentOpen={agentDocked ? agentOpen && inspectorTab === "agent" : agentOpen}
          onToggleAgent={toggleAgentPanel}
          onExitPathEdit={inline.exitPathEdit}
        />

        <GlobalTooltip />

        <ContextualHud
          visible={isUiVisible && inspectorTab !== "prototype" && !commentsMode && !editingPathElement && !isCanvasDragging && !present.active && !file.showHistory}
          doc={doc}
          docRef={docRef}
          primarySelected={primarySelected || null}
          selectedElements={selectedElements}
          selectedIds={selectedIds}
          multiBounds={multiBounds}
          zoom={zoom}
          pan={pan}
          activeTextSelection={inline.activeTextSelection}
          onSelect={setSelectedIds}
          onToggleVisibility={handleLayerToggleVisibility}
          onToggleLock={handleLayerToggleLock}
          onMutate={mutate}
          onCommitSnapshot={commitSnapshot}
          onWriteDoc={(nextDoc, discrete) =>
            discrete === false ? setDoc(() => nextDoc) : commitSnapshot(nextDoc)
          }
          onDragStart={startDragGesture}
          onDragEnd={endDragGesture}
        />

        <BottomControlsPill
          hidden={!isUiVisible || file.showHistory}
          zoom={zoom}
          onZoomIn={handleZoomIn}
          onZoomOut={handleZoomOut}
          onZoomFit={handleZoomFit}
          onZoomActualSize={handleZoomActualSize}
        />

        <PluginPanelsLayer
          isUiVisible={isUiVisible}
          dragHidden={isCanvasDragging}
          commentsMode={commentsMode}
          rightRailVisible={rightRailVisible}
          inspectorCollapsed={inspectorCollapsed}
          onToggleInspector={() => setInspectorCollapsed((v) => !v)}
          agentContext={agentContext}
          pluginContext={pluginContext}
          selectedIds={selectedIds}
        />

        {present.active && (
          <PresentOverlay
            frame={present.frame}
            index={present.index}
            total={present.total}
            canPrev={present.canPrev}
            canNext={present.canNext}
            transition={present.transition}
            page={present.page}
            pages={present.pages}
            overlays={present.overlays}
            overlayTransition={present.overlayTransition}
            instanceVariants={present.instanceVariants}
            variantTransitions={present.variantTransitions}
            docRef={docRef}
            onExit={present.exit}
            onNext={present.keys.next}
            onPrev={present.keys.prev}
            onJumpToFrame={present.jumpToFrame}
            onOpenOverlay={present.openOverlay}
            onSwapOverlay={present.swapOverlay}
            onCloseOverlay={present.closeOverlay}
            onChangeTo={present.changeTo}
            onBack={present.back}
            onSelectPage={present.selectPage}
          />
        )}

      </div>
    </MutateContext.Provider>
  );
}
