import { useCallback } from "preact/hooks";
import type { Rect } from "../../core/geometry/bounds";
import { DesignDocument, FrameElement } from "../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../core/dsl/document-ops";
import type { ToolType } from "../../core/tools";
import { type FramePreset, placeFrameOutsideSiblings } from "../../core/frame-presets";
import { createId } from "../../core/id";
import { t } from "../../i18n";

const PRESET_FRAME_FILL = "#FFFFFF";

export interface FramePresetViewport {
  dropTopLeft: (size: { width: number; height: number }) => { x: number; y: number };
  visibleWorldRect: () => Rect;
  focusOn: (bounds: Rect) => void;
}

interface FramePresetCreateOptions {
  docRef: { current: DesignDocument };
  commitSnapshot: (doc: DesignDocument) => void;
  select: (ids: Set<string>) => void;
  setActiveTool: (tool: ToolType) => void;
  viewportRef: { current: FramePresetViewport };
}

export function useFramePresetCreate({
  docRef,
  commitSnapshot,
  select,
  setActiveTool,
  viewportRef
}: FramePresetCreateOptions) {
  return useCallback(
    (preset: FramePreset) => {
      const viewport = viewportRef.current;
      const size = { width: preset.width, height: preset.height };
      const cur = docRef.current;
      const siblings = getActivePage(cur).children;
      const at = placeFrameOutsideSiblings(viewport.dropTopLeft(size), size, siblings);

      const frame: FrameElement = {
        id: createId("frame"),
        type: "frame",
        name: t(preset.nameKey),
        x: at.x,
        y: at.y,
        width: size.width,
        height: size.height,
        children: [],
        fills: [{ type: "solid", color: PRESET_FRAME_FILL }],
        overflow: "hidden"
      };

      commitSnapshot(updateActivePageElements(cur, [...siblings, frame]));
      select(new Set([frame.id]));
      setActiveTool("select");

      const visible = viewport.visibleWorldRect();
      const contained =
        at.x >= visible.x &&
        at.y >= visible.y &&
        at.x + size.width <= visible.x + visible.width &&
        at.y + size.height <= visible.y + visible.height;
      if (!contained) viewport.focusOn({ x: at.x, y: at.y, width: size.width, height: size.height });
    },
    [docRef, commitSnapshot, select, setActiveTool, viewportRef]
  );
}
