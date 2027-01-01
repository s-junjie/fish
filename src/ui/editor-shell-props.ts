import { ContainerElement, DesignDocument, DesignElement, InstanceElement, Page, PathElement } from "../core/dsl/types";
import { collectComponents } from "../core/interactions/component-inventory";
import type { ViewportBox } from "../core/geometry/cull";
import type { CommentsOverlayProps } from "./canvas/CommentsOverlay";
import type { CommentsPanelProps } from "./comments/CommentsPanel";
import type { PluginCommentsBridge, PluginTransactionHandle } from "../core/plugins/plugin-contract";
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
import type { MutateSelected } from "./inspector/mutate-channel";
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
  handleInsertEmbedUrl?: ReturnType<typeof useAssetInsertion>["insertEmbedUrl"];
  handleInsertCodeComponent?: ReturnType<typeof useAssetInsertion>["insertCodeComponentAction"];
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
