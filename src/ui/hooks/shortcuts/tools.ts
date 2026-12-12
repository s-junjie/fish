import { isUnchorded, letterOf, swallow } from "./guards";
import type { KeyRule } from "./types";


const PATH_EDIT_OWNED = new Set(["h", "l", "r", "o", "t", "f", "k"]);

export const PATH_EDIT_LETTERS: KeyRule = {
  when: (e, ctx) => Boolean(ctx.editingPathId) && isUnchorded(e),
  run: (e, ctx) => {
    const k = letterOf(e);
    if (k === "v") {
      swallow(e);
      ctx.onSetVectorTool?.("move");
      return true;
    }
    if (k === "p") {
      swallow(e);
      ctx.onSetVectorTool?.("pen");
      return true;
    }
    if (k === "b") {
      swallow(e);
      ctx.onSetVectorTool?.("bucket");
      return true;
    }
    if (PATH_EDIT_OWNED.has(k)) {
      swallow(e);
      return true;
    }
    return false;
  }
};

export const TOOL_LETTERS: KeyRule = {
  when: (e) => isUnchorded(e),
  run: (e, ctx) => {
    switch (letterOf(e)) {
      case "k":
        if (!ctx.onSetScaleTool) return false;
        swallow(e);
        ctx.onSetScaleTool();
        return true;
      case "v":
        ctx.setActiveTool("select");
        ctx.setCurrentNavTool("select");
        return true;
      case "h":
        ctx.setActiveTool("hand");
        ctx.setCurrentNavTool("hand");
        return true;
      case "r":
        ctx.setActiveTool("rect");
        ctx.setCurrentShapeTool("rect");
        return true;
      case "o":
        ctx.setActiveTool("ellipse");
        ctx.setCurrentShapeTool("ellipse");
        return true;
      case "l":
        ctx.setActiveTool("line");
        ctx.setCurrentShapeTool("line");
        return true;
      case "p":
        ctx.setActiveTool("path");
        ctx.setCurrentShapeTool("path");
        return true;
      case "t":
        ctx.setActiveTool("text");
        return true;
      case "f":
        ctx.setActiveTool("frame");
        return true;
      case "s":
        ctx.setActiveTool("section");
        return true;
      case "c":
        ctx.setActiveTool(ctx.activeTool === "comment" ? "select" : "comment");
        return true;
      case "z": {
        const zoom = ctx.zoom();
        swallow(e);
        (ctx.selectedIds.size > 0 ? zoom.onZoomToSelection : zoom.onZoomToFit)?.();
        return true;
      }
      default:
        return false;
    }
  }
};
