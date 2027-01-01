import { useCallback, useMemo, useRef } from "preact/hooks";
import type { DesignDocument, DesignElement } from "../../core/dsl/types";
import { exportCanvasAsDataUrl, exportCanvasAsSvgString, resolveExportDocument, type ExportOptions } from "../../core/export";
import type {
  PluginCommentsBridge,
  PluginHandoff,
  PluginHostContext,
  PluginTransactionHandle
} from "../../core/plugins/plugin-contract";
import { injectPluginStyles } from "../../core/plugins/plugin-styles";
import { getLanguage } from "../../i18n";
import { Button } from "../Button";
import { ColorField } from "../ColorField";
import { measureLiveTextInk, runLiveCheck } from "../hooks/useFishBridge";
import { PAINT_SWATCH_CHECKER } from "../inspector/paint-row-style";
import { SegmentedControl } from "../SegmentedControl";
import { canvasElementDragging } from "../workspace-state";
import { mcpBootstrapBridge, reportMcpLiveStatus, saveDocumentToBridge } from "../../core/plugins/mcp-bootstrap";
import {
  setAgentPresence,
  setAgentWindowWide,
  subscribeSelectAgentPresence
} from "./plugin-runtime";

interface UsePluginContextsParams {
  docRef: { current: DesignDocument };
  canvasContainerRef: { current: HTMLDivElement | null };
  pan: { x: number; y: number };
  zoom: number;
  primarySelected: DesignElement | null;
  selectedIds: Set<string>;
  commitSnapshot: (doc: DesignDocument) => void;
  undo?: () => void;
  redo?: () => void;
  beginTransaction: () => PluginTransactionHandle;
  setPreviewDoc: (doc: DesignDocument | null) => void;
  setRunPreview?: (runId: string, doc: DesignDocument | null) => void;
  commitScopedOps?: (apply: (latestDoc: DesignDocument) => DesignDocument | null) => DesignDocument;
  setSelectedIds: (ids: Set<string>) => void;
  focusElements: (elements: DesignElement[]) => void;
  notify: (msg: string) => void;
  dropTopLeft: (size: { width: number; height: number }) => { x: number; y: number };
  commentsBridge?: PluginCommentsBridge;
  handoff: PluginHandoff | null;
  consumeHandoff: (id: number) => void;
  agentHandoff: PluginHandoff | null;
  consumeAgentHandoff: (id: number) => void;
}

export function usePluginContexts(p: UsePluginContextsParams): {
  pluginContext: PluginHostContext;
  agentContext: PluginHostContext;
} {
  const locale = getLanguage();
  const viewportRef = useRef({ pan: p.pan, zoom: p.zoom });
  viewportRef.current = { pan: p.pan, zoom: p.zoom };
  const getViewport = useCallback(() => {
    const el = p.canvasContainerRef.current;
    const { pan, zoom } = viewportRef.current;
    if (!el || !Number.isFinite(zoom) || zoom <= 0) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: -pan.x / zoom,
      y: -pan.y / zoom,
      width: rect.width / zoom,
      height: rect.height / zoom,
      zoom
    };
  }, [p.canvasContainerRef]);
  const checkLive = useCallback(
    (options?: { strict?: boolean; geometry?: boolean; ink?: boolean; strictAssets?: boolean }) =>
      runLiveCheck(p.docRef.current, options),
    [p.docRef]
  );
  const measureTextInk = useCallback(
    (elementId: string) => measureLiveTextInk(p.docRef.current, elementId),
    [p.docRef]
  );
  const exportCanvas = useCallback(
    (kind: "png" | "svg", options?: ExportOptions & { doc?: DesignDocument }) => {
      const { doc: docOverride, ...exportOpts } = options ?? {};
      const doc = resolveExportDocument(docOverride ?? p.docRef.current, exportOpts.pageId);
      if (!doc) return Promise.resolve(null);
      return (kind === "png" ? exportCanvasAsDataUrl : exportCanvasAsSvgString)(doc, null, exportOpts);
    },
    [p.docRef]
  );
  const exportCanvasPng = useCallback(
    (options?: ExportOptions & { doc?: DesignDocument }) => exportCanvas("png", options),
    [exportCanvas]
  );
  const exportCanvasSvg = useCallback(
    (options?: ExportOptions & { doc?: DesignDocument }) => exportCanvas("svg", options),
    [exportCanvas]
  );

  const sharedContext = useMemo(
    () => ({
      ui: {
        Button,
        SegmentedControl,
        ColorField,
        checkerboardStyle: PAINT_SWATCH_CHECKER,
        injectStyles: injectPluginStyles
      },
      docRef: p.docRef,
      primarySelected: p.primarySelected,
      selectedIds: p.selectedIds,
      commitSnapshot: p.commitSnapshot,
      undo: p.undo,
      redo: p.redo,
      beginTransaction: p.beginTransaction,
      setPreviewDoc: p.setPreviewDoc,
      setRunPreview: p.setRunPreview,
      commitScopedOps: p.commitScopedOps,
      reportAgentPresence: setAgentPresence,
      onSelectAgentPresence: subscribeSelectAgentPresence,
      requestWindowWidth: setAgentWindowWide,
      select: p.setSelectedIds,
      focusElements: p.focusElements,
      notify: p.notify,
      locale,
      dropTopLeft: p.dropTopLeft,
      getViewport,
      checkLive,
      measureTextInk,
      exportCanvasPng,
      exportCanvasSvg,
      mcpBootstrap: mcpBootstrapBridge,
      reportMcpStatus: reportMcpLiveStatus,
      saveToBridge: () => saveDocumentToBridge(p.docRef.current),
      isCanvasDragging: () => canvasElementDragging.peek(),
      comments: p.commentsBridge
    }),
    [
      p.docRef,
      p.primarySelected,
      p.selectedIds,
      p.commitSnapshot,
      p.undo,
      p.redo,
      p.beginTransaction,
      p.setPreviewDoc,
      p.setRunPreview,
      p.commitScopedOps,
      p.setSelectedIds,
      p.focusElements,
      p.notify,
      locale,
      p.dropTopLeft,
      getViewport,
      checkLive,
      measureTextInk,
      exportCanvasPng,
      exportCanvasSvg,
      p.commentsBridge
    ]
  );

  const pluginContext = useMemo(
    () => ({ ...sharedContext, handoff: p.handoff, consumeHandoff: p.consumeHandoff }),
    [sharedContext, p.handoff, p.consumeHandoff]
  );
  const agentContext = useMemo(
    () => ({ ...sharedContext, handoff: p.agentHandoff, consumeHandoff: p.consumeAgentHandoff }),
    [sharedContext, p.agentHandoff, p.consumeAgentHandoff]
  );

  return { pluginContext, agentContext };
}
