import { useCallback, useMemo, useRef, useState } from "preact/hooks";
import { getActivePage } from "../../core/dsl/document-ops";
import { DesignDocument } from "../../core/dsl/types";
import { ToolType } from "../../core/tools";
import { DEFAULT_SCALE_ANCHOR, ScaleAnchor, selectionWorldBounds } from "../../core/interactions/scale-ops";

export interface ScaleTool {
  active: boolean;
  anchor: ScaleAnchor;
  setAnchor: (anchor: ScaleAnchor) => void;
  reference: { width: number; height: number } | null;
  toggle: () => void;
  leave: () => void;
  ownsSizeBlock: boolean;
}

export function useScaleTool(
  docRef: { current: DesignDocument },
  selectedIds: Set<string>,
  activeTool: ToolType,
  setActiveTool: (tool: ToolType) => void
): ScaleTool {
  const [anchor, setAnchor] = useState<ScaleAnchor>(DEFAULT_SCALE_ANCHOR);
  const [reference, setReference] = useState<{ width: number; height: number } | null>(null);
  const active = activeTool === "scale";
  const activeRef = useRef(active);
  activeRef.current = active;
  const capturedKey = useRef("");
  const activeEdge = useRef(false);

  const setTool = useCallback(
    (tool: ToolType) => {
      if (tool !== "scale") {
        capturedKey.current = "";
        setReference(null);
      }
      setActiveTool(tool);
    },
    [setActiveTool]
  );

  const leave = useCallback(() => {
    setTool("select");
  }, [setTool]);

  const toggle = useCallback(() => {
    setTool(activeRef.current ? "select" : "scale");
  }, [setTool]);

  const selectionKey = useMemo(() => [...selectedIds].sort().join("|"), [selectedIds]);
  if (active && !activeEdge.current) {
    activeEdge.current = true;
    capturedKey.current = "";
    setReference(null);
  }
  if (!active && activeEdge.current) activeEdge.current = false;
  if (active && selectionKey && capturedKey.current !== selectionKey) {
    const bounds = selectionWorldBounds(getActivePage(docRef.current).children, selectedIds);
    if (bounds) {
      capturedKey.current = selectionKey;
      setReference({ width: bounds.width, height: bounds.height });
    }
  }

  return {
    active,
    anchor,
    setAnchor,
    reference,
    toggle,
    leave,
    ownsSizeBlock: active
  };
}
