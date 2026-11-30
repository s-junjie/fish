import type { DesignDocument, DesignElement, TextElement } from "../../../core/dsl/types";
import type { Rect } from "../../../core/geometry/bounds";
import type { ShapeToolType, ToolType } from "../../../core/tools";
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
  onCyclePenMode?: (wasActive: boolean) => void;
  penActive?: boolean;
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
  onExitPathEdit?: () => void;
  visibleWorldRect?: () => Rect;
  onZoomToFit?: () => void;
  onZoomToActualSize?: () => void;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onZoomToSelection?: () => void;
  onToggleUiVisible?: () => void;
  onOpenLayerSearch?: () => void;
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
  onCyclePenMode?: (wasActive: boolean) => void;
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
  onExitPathEdit?: () => void;
  onToggleUiVisible?: () => void;
  onOpenLayerSearch?: () => void;
  presentation: PresentationKeys | null;
  onTogglePresent?: () => void;
  activeEls: () => DesignElement[];
  zoom: () => ZoomCommands;
  penActive: () => boolean;
}

export interface KeyRule {
  when: (e: KeyboardEvent, ctx: ShortcutContext) => boolean;
  run: (e: KeyboardEvent, ctx: ShortcutContext) => boolean;
}
