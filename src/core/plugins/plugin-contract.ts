import type { ComponentChildren } from "preact";
import type { DesignDocument, DesignElement } from "../dsl/types";
import type { FishCommentsDocument } from "../comments/types";
import type { CheckReport } from "../check-report-core";
import type { ExportOptions } from "../export";
import type { Button } from "../../ui/Button";
import type { SegmentedControl } from "../../ui/SegmentedControl";
import type { ColorField } from "../../ui/ColorField";

export interface PluginHandoffPlacement {
  x?: number;
  y?: number;
  positionSize?: boolean;
  focus?: boolean;
  viewport?: { x: number; y: number; width: number; height: number };
  containerId?: string | null;
  layoutWidth?: number;
  layoutHeight?: number;
  skipTokens?: boolean;
}

export interface PluginHandoff {
  id: number;
  kind: "file" | "text" | "prompt";
  file?: File;
  text?: string;
  source?: "figma" | "html";
  placement?: PluginHandoffPlacement;
  prompt?: string;
  threadId?: string;
  targetIds?: string[];
  autoSend?: boolean;
}

export interface PluginTransactionHandle {
  preview: (doc: DesignDocument) => void;
  commit: (doc: DesignDocument) => void;
  cancel: () => void;
}

export interface PluginCommentsBridge {
  getDocument: () => FishCommentsDocument;
  reply: (threadId: string, content: string, asAi?: boolean) => void;
  resolve: (threadId: string, replyContent?: string, asAi?: boolean) => void;
  replace?: (doc: FishCommentsDocument) => void;
}

export interface PluginMcpGrant {
  endpoint: string;
  token: string;
  sessionId?: string;
}

export interface PluginMcpBootstrap {
  getGrant: () => PluginMcpGrant | null;
  subscribeGrant: (cb: (grant: PluginMcpGrant | null) => void) => () => void;
}

export interface PluginMcpStatus {
  phase: "off" | "connecting" | "connected" | "error";
  mode: "off" | "hosted" | "local";
  endpoint?: string;
  error?: string;
  activeTool?: string | null;
  agentName?: string | null;
}

export interface TextInkMetrics {
  canvas: { x: number; y: number; width: number; height: number };
  offset: { left: number; top: number; right: number; bottom: number };
}

export type AgentScope =
  | { kind: "subtree"; pageId: string; elementId: string }
  | {
      kind: "new_slot";
      pageId: string;
      anchorId?: string;
      bounds: { x: number; y: number; width: number; height: number };
    }
  | { kind: "global" };

export interface AgentPresenceItem {
  workerId: string;
  sessionId: string;
  label: string;
  pageId: string;
  targetElementId?: string;
  point?: { x: number; y: number };
  status: "running" | "waiting";
  colorIndex?: number;
}

export interface PluginHeaderControls {
  onNewChat?: () => void;
  onOpenSettings?: () => void;
  settingsOpen?: boolean;
  badge?: ComponentChildren;
  sidebarOpen?: boolean;
  onToggleSidebar?: () => void;
  title?: string;
}

export interface PluginHostContext {
  ui: {
    Button: typeof Button;
    SegmentedControl: typeof SegmentedControl;
    ColorField?: typeof ColorField;
    checkerboardStyle: Record<string, string>;
    injectStyles: (css: string) => void;
  };
  docRef: { current: DesignDocument };
  primarySelected: DesignElement | null;
  selectedIds?: ReadonlySet<string>;
  commitSnapshot: (doc: DesignDocument) => void;
  undo?: () => void;
  redo?: () => void;
  beginTransaction?: () => PluginTransactionHandle;
  setPreviewDoc?: (doc: DesignDocument | null) => void;
  setRunPreview?: (runId: string, doc: DesignDocument | null) => void;
  commitScopedOps?: (apply: (latestDoc: DesignDocument) => DesignDocument | null) => DesignDocument;
  reportAgentPresence?: (items: readonly AgentPresenceItem[]) => void;
  onSelectAgentPresence?: (cb: (sessionId: string, workerId: string) => void) => () => void;
  requestWindowWidth?: (wide: boolean) => void;
  select: (ids: Set<string>) => void;
  focusElements: (elements: DesignElement[]) => void;
  notify: (msg: string) => void;
  locale: string;
  dropTopLeft: (size: { width: number; height: number }) => { x: number; y: number };
  handoff?: PluginHandoff | null;
  consumeHandoff?: (id: number) => void;
  checkLive?: (options?: { strict?: boolean; geometry?: boolean; ink?: boolean; strictAssets?: boolean }) => Promise<CheckReport>;
  measureTextInk?: (elementId: string) => Promise<TextInkMetrics | null>;
  exportCanvasPng?: (options?: ExportOptions & { doc?: DesignDocument }) => Promise<string | null>;
  exportCanvasSvg?: (options?: ExportOptions & { doc?: DesignDocument }) => Promise<string | null>;
  mcpBootstrap?: PluginMcpBootstrap;
  reportMcpStatus?: (status: PluginMcpStatus) => void;
  saveToBridge?: () => Promise<{ ok: boolean; error?: string }>;
  isCanvasDragging?: () => boolean;
  getViewport?: () => { x: number; y: number; width: number; height: number; zoom: number } | null;
  comments?: PluginCommentsBridge;
  setHeaderControls?: (controls: PluginHeaderControls | null) => void;
}

export type PluginResizeMode = "none" | "vertical" | "horizontal" | "both";

export interface PluginAttribution {
  name: string;
  url: string;
}

