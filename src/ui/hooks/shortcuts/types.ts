import type { DesignDocument, DesignElement, TextElement } from "../../../core/dsl/types";
import type { Rect } from "../../../core/geometry/bounds";
import type { ShapeToolType, ToolType, VectorEditTool } from "../../../core/tools";
import type { PresentationKeys } from "../../present/presentKeys";

export interface ZoomCommands {
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onZoomToActualSize?: () => void;
  onZoomToFit?: () => void;
  onZoomToSelection?: () => void;
}

export interface UseShortcutsOptions {
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  primarySelected: DesignElement | null;
  docRef: { current: DesignDocument };
  commitSnapshot: (newDoc: DesignDocument) => void;
  canvasContainerRef: { current: HTMLDivElement | null };
  handleUndo: () => void;
  handleRedo: () => void;
  triggerSave?: () => void;
  triggerSaveAs?: () => void;
  startRenaming: (id: string, name: string) => void;
  startCanvasTextEdit: (el: TextElement) => void;
  onSetScaleTool?: () => void;
  onSetVectorTool?: (tool: VectorEditTool) => void;
  isScaleToolActive?: boolean;
  onLeaveScaleTool?: () => void;
  isSpacePressed: boolean;
  setIsSpacePressed: (pressed: boolean) => void;
  setHintMessage?: (msg: string) => void;
  onPngCopyProgress?: (busy: boolean) => void;
  setActiveTool: (tool: ToolType) => void;
  activeTool: ToolType;
  setCurrentNavTool: (tool: "select" | "hand") => void;
  setCurrentShapeTool: (tool: ShapeToolType) => void;
  editingPathId?: string | null;
  onStartPathEdit?: (el: DesignElement) => void;
  onExitPathEdit?: (forceExit?: boolean) => void;
  visibleWorldRect?: () => Rect;
  onZoomToFit?: () => void;
  onZoomToActualSize?: () => void;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onZoomToSelection?: () => void;
  onToggleUiVisible?: () => void;
  onToggleLeftPanel?: () => void;
  onToggleRightPanel?: () => void;
  onToggleBothPanels?: () => void;
  onToggleQuickProperties?: () => void;
  onOpenLayerSearch?: () => void;
  onToggleAgent?: () => void;
  onQuickAgentPrompt?: () => void;
  onImportFigmaExport?: (text: string) => Promise<void> | void;
  onImportHtmlClip?: (
    text: string,
    placement?: { viewport?: { x: number; y: number; width: number; height: number } }
  ) => Promise<void> | void;
  presentation?: PresentationKeys | null;
  onTogglePresent?: () => void;
}

export interface ShortcutContext {
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  primarySelected: DesignElement | null;
  docRef: { current: DesignDocument };
  commitSnapshot: (newDoc: DesignDocument) => void;
  handleUndo: () => void;
  handleRedo: () => void;
  triggerSave?: () => void;
  triggerSaveAs?: () => void;
  startRenaming: (id: string, name: string) => void;
  startCanvasTextEdit: (el: TextElement) => void;
  onSetScaleTool?: () => void;
  onSetVectorTool?: (tool: VectorEditTool) => void;
  isScaleToolActive: boolean;
  onLeaveScaleTool?: () => void;
  isSpacePressed: boolean;
  setIsSpacePressed: (pressed: boolean) => void;
  setHintMessage: (msg: string) => void;
  setActiveTool: (tool: ToolType) => void;
  activeTool: ToolType;
  setCurrentNavTool: (tool: "select" | "hand") => void;
  setCurrentShapeTool: (tool: ShapeToolType) => void;
  editingPathId?: string | null;
  onStartPathEdit?: (el: DesignElement) => void;
  onExitPathEdit?: (forceExit?: boolean) => void;
  onToggleUiVisible?: () => void;
  onToggleLeftPanel?: () => void;
  onToggleRightPanel?: () => void;
  onToggleBothPanels?: () => void;
  onToggleQuickProperties?: () => void;
  onOpenLayerSearch?: () => void;
  onToggleAgent?: () => void;
  onQuickAgentPrompt?: () => void;
  presentation: PresentationKeys | null;
  onTogglePresent?: () => void;
  activeEls: () => DesignElement[];
  zoom: () => ZoomCommands;
}

export interface KeyRule {
  when: (e: KeyboardEvent, ctx: ShortcutContext) => boolean;
  run: (e: KeyboardEvent, ctx: ShortcutContext) => boolean;
}
