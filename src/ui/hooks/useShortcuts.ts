import { useRef } from "preact/hooks";
import { useHostLifecycle } from "./lifecycle";
import { getActivePage } from "../../core/dsl/document-ops";
import { useEditorCommands } from "./useEditorCommands";
import { handleShortcut } from "./shortcuts/dispatch";
import { isArrowKey } from "./shortcuts/guards";
import type { ShortcutContext, UseShortcutsOptions, ZoomCommands } from "./shortcuts/types";

export type { UseShortcutsOptions };

const noop = () => {};

const PANEL_SLIDER = '[data-color-panel] [role="slider"]';

export function useShortcuts(options: UseShortcutsOptions) {
  const {
    selectedIds,
    setSelectedIds,
    primarySelected,
    docRef,
    commitSnapshot,
    canvasContainerRef,
    handleUndo,
    handleRedo,
    triggerSave,
    triggerSaveAs,
    startRenaming,
    startCanvasTextEdit,
    onSetScaleTool,
    onSetVectorTool,
    isScaleToolActive = false,
    onLeaveScaleTool,
    isSpacePressed,
    setIsSpacePressed,
    setHintMessage = noop,
    onPngCopyProgress,
    setActiveTool,
    activeTool,
    setCurrentNavTool,
    setCurrentShapeTool,
    editingPathId,
    onStartPathEdit,
    onExitPathEdit,
    visibleWorldRect,
    onZoomToFit,
    onZoomToActualSize,
    onZoomIn,
    onZoomOut,
    onZoomToSelection,
    onToggleUiVisible,
    onToggleLeftPanel,
    onToggleRightPanel,
    onToggleBothPanels,
    onToggleQuickProperties,
    onOpenLayerSearch,
    onToggleAgent,
    onQuickAgentPrompt,
    onImportFigmaExport,
    onImportHtmlClip,
    presentation = null,
    onTogglePresent
  } = options;

  useEditorCommands({
    selectedIds,
    setSelectedIds,
    primarySelected,
    docRef,
    commitSnapshot,
    setHintMessage,
    onPngCopyProgress,
    visibleWorldRect,
    canvasContainerRef,
    onImportFigmaExport,
    onImportHtmlClip
  });

  const zoomRef = useRef<ZoomCommands>({ onZoomIn, onZoomOut, onZoomToActualSize, onZoomToFit, onZoomToSelection });
  zoomRef.current = { onZoomIn, onZoomOut, onZoomToActualSize, onZoomToFit, onZoomToSelection };

  const shortcutCtx: ShortcutContext = {
      selectedIds,
      setSelectedIds,
      primarySelected,
      docRef,
      commitSnapshot,
      handleUndo,
      handleRedo,
      triggerSave,
      triggerSaveAs,
      startRenaming,
      startCanvasTextEdit,
      onSetScaleTool,
      onSetVectorTool,
      isScaleToolActive,
      onLeaveScaleTool,
      isSpacePressed,
      setIsSpacePressed,
      setHintMessage,
      setActiveTool,
      activeTool,
      setCurrentNavTool,
      setCurrentShapeTool,
      editingPathId,
      onStartPathEdit,
      onExitPathEdit,
      onToggleUiVisible,
      onToggleLeftPanel,
      onToggleRightPanel,
      onToggleBothPanels,
      onToggleQuickProperties,
      onOpenLayerSearch,
      onToggleAgent,
      onQuickAgentPrompt,
      presentation,
      onTogglePresent,
      activeEls: () => getActivePage(docRef.current).children,
      zoom: () => zoomRef.current
  };
  const shortcutCtxRef = useRef(shortcutCtx);
  shortcutCtxRef.current = shortcutCtx;

  useHostLifecycle(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isArrowKey(e) && (e.target as HTMLElement | null)?.closest?.(PANEL_SLIDER)) return;
      handleShortcut(e, shortcutCtxRef.current);
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setIsSpacePressed(false);
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    window.addEventListener("keyup", handleKeyUp);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
      window.removeEventListener("keyup", handleKeyUp);
    };
  });
}
