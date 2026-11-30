import { useCallback, useState } from "preact/hooks";
import { DesignDocument } from "../../core/dsl/types";
import { NavToolType, ShapeToolType, ToolType } from "../../core/tools";
import { useScaleTool } from "./useScaleTool";
import type { ScaleTool } from "./useScaleTool";

export interface ToolState {
  activeTool: ToolType;
  setActiveTool: (tool: ToolType) => void;
  currentNavTool: NavToolType;
  setCurrentNavTool: (tool: NavToolType) => void;
  currentShapeTool: ShapeToolType;
  setCurrentShapeTool: (tool: ShapeToolType) => void;
  scaleTool: ScaleTool;
  isScaleTool: boolean;
}

export function useToolState(
  docRef: { current: DesignDocument },
  selectedIds: Set<string>,
  onToolChange?: (tool: ToolType) => void
): ToolState {
  const [activeTool, setActiveToolState] = useState<ToolType>("select");
  const setActiveTool = useCallback(
    (tool: ToolType) => {
      onToolChange?.(tool);
      setActiveToolState(tool);
    },
    [onToolChange]
  );
  const [currentNavTool, setCurrentNavTool] = useState<NavToolType>("select");
  const [currentShapeTool, setCurrentShapeTool] = useState<ShapeToolType>("rect");
  const scaleTool = useScaleTool(docRef, selectedIds, activeTool, setActiveTool);

  return {
    activeTool,
    setActiveTool,
    currentNavTool,
    setCurrentNavTool,
    currentShapeTool,
    setCurrentShapeTool,
    scaleTool,
    isScaleTool: scaleTool.active
  };
}
