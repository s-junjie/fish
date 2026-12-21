import { DesignElement, TextElement, DesignDocument } from "../../core/dsl/types";
import type { TextEditRange } from "../../core/interactions/text-spans";
import { OnPathGuide } from "../../core/geometry/on-path";
import { ViewportBox } from "../../core/geometry/cull";
import { Rect } from "../../core/geometry/bounds";
import { ReferenceRegistry } from "./reference-registry";

export interface NodeRenderContext {
  onPathGuides?: ReadonlyMap<string, OnPathGuide>;
  selectedIds: Set<string>;
  selectionChangedIds?: ReadonlySet<string>;
  setSelectedIds: (ids: Set<string>) => void;
  docRef: { current: DesignDocument };
  theme?: string;
  numberMode?: string;
  registry?: ReferenceRegistry;
  zoom: number;
  rasterScale: number;
  tiltGesture?: boolean;
  activeTool: string;
  viewportBox?: ViewportBox | null;

  worldBounds: Map<string, Rect>;
  dragOverFrameId: string | null;
  editingCanvasTextId: string | null;
  interactiveMediaId?: string | null;
  forwardEmbedZoom?: boolean;
  canvasTextDraft: string;
  defsPrefix?: string;
  uriRevision?: number;

  setCanvasTextDraft: (s: string, edit?: TextEditRange) => void;
  canvasTextInputRef: { current: HTMLTextAreaElement | null };
  onTextSelect?: (range: { start: number; end: number } | null) => void;
  onElementMouseDown: (e: any, el: DesignElement) => void;

  onSetStartFrame?: (id: string) => void;
  onStartCanvasTextEdit: (el: TextElement) => void;
  onCommitCanvasText: () => void;
  onCancelCanvasText: () => void;

  onUndoCanvasText?: () => string | null;
  onRedoCanvasText?: () => string | null;
  onOnPathTextBounds?: (id: string, box: { x: number; y: number; width: number; height: number }) => void;
  editingPathId?: string | null;
  booleanPreview?: boolean;
  applyRuntimeStates?: (els: DesignElement[]) => DesignElement[];

  frameTitles?: boolean;
  presentMode?: boolean;
  startFrameTag?: boolean;
  skipFrameTag?: boolean;
}

export interface SvgNodeProps {
  el: DesignElement;
  isSelected: boolean;
  isDragOver: boolean;
  isEditingText: boolean;
  isEditingPath: boolean;
  isMaskStencil: boolean;
  ctx: NodeRenderContext;
}
