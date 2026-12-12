import { ancestorChain } from "../../../core/interactions/component-swap";
import { topImagePaintIndex } from "../../../core/dsl/image-fill";
import { isContainer } from "../../../core/geometry/tree-ops";
import { isVectorEditable } from "../../../core/geometry/path-convert";
import { beginImageCrop, getImageCropTarget, setImageCropTarget } from "../image-crop-edit";
import { isPickerOpen } from "../picker-focus";
import { isBrowserReservedKey, presentKey } from "../../present/presentKeys";
import { isArrowKey, isInputTarget, isMod, swallow } from "./guards";
import type { KeyRule } from "./types";

export const TOGGLE_PRESENT: KeyRule = {
  when: (e, ctx) => isMod(e) && e.key === "Enter" && !isInputTarget(e) && Boolean(ctx.onTogglePresent),
  run: (e, ctx) => {
    swallow(e);
    ctx.onTogglePresent?.();
    return true;
  }
};

export const PRESENTATION: KeyRule = {
  when: (_e, ctx) => Boolean(ctx.presentation),
  run: (e, ctx) => {
    const keys = ctx.presentation;
    if (!keys) return false;
    if (isBrowserReservedKey(e)) return true;
    if (!presentKey(e, keys)) swallow(e);
    return true;
  }
};

export const CROP_EXIT: KeyRule = {
  when: (e) => (e.key === "Escape" || e.key === "Enter") && !isInputTarget(e) && Boolean(getImageCropTarget()),
  run: (e) => {
    swallow(e);
    setImageCropTarget(null);
    return true;
  }
};

export const ESCAPE: KeyRule = {
  when: (e) => e.key === "Escape" && !isInputTarget(e) && !isPickerOpen(),
  run: (e, ctx) => {
    e.preventDefault();
    if (ctx.editingPathId && ctx.onExitPathEdit) {
      ctx.onExitPathEdit(false);
      return true;
    }
    if (ctx.isScaleToolActive && ctx.onLeaveScaleTool) {
      ctx.onLeaveScaleTool();
      ctx.setCurrentNavTool("select");
      return true;
    }
    if (ctx.activeTool !== "select") {
      ctx.setActiveTool("select");
      ctx.setCurrentNavTool("select");
      return true;
    }
    const firstId = Array.from(ctx.selectedIds)[0];
    const chain = firstId ? ancestorChain(ctx.docRef.current, firstId) : [];
    const parent = chain.length > 1 ? chain[chain.length - 2] : null;
    ctx.setSelectedIds(parent ? new Set([parent.id]) : new Set());
    return true;
  }
};

export const ENTER: KeyRule = {
  when: (e) => e.key === "Enter" && !isInputTarget(e) && !isPickerOpen(),
  run: (e, ctx) => {
    if (ctx.isScaleToolActive && ctx.onLeaveScaleTool) {
      e.preventDefault();
      ctx.onLeaveScaleTool();
      return true;
    }
    if (ctx.editingPathId && ctx.onExitPathEdit) {
      e.preventDefault();
      ctx.onExitPathEdit(true);
      return true;
    }
    if (ctx.activeTool === "path") {
      e.preventDefault();
      ctx.setActiveTool("select");
      ctx.setCurrentNavTool("select");
      return true;
    }
    if (ctx.primarySelected && ctx.selectedIds.size === 1 && !isContainer(ctx.primarySelected)) {
      const paintIndex = topImagePaintIndex(ctx.primarySelected);
      if (paintIndex >= 0) {
        e.preventDefault();
        void beginImageCrop({
          docRef: ctx.docRef,
          commitSnapshot: ctx.commitSnapshot,
          target: { elId: ctx.primarySelected.id, paintIndex },
          hint: ctx.setHintMessage
        });
        return true;
      }
    }
    if (
      ctx.primarySelected &&
      ctx.selectedIds.size === 1 &&
      ctx.onStartPathEdit &&
      isVectorEditable(ctx.primarySelected)
    ) {
      e.preventDefault();
      ctx.onStartPathEdit(ctx.primarySelected);
      return true;
    }
    return false;
  }
};

export const DRILL_IN: KeyRule = {
  when: (e) => e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !isPickerOpen(),
  run: (e, ctx) => {
    const el = ctx.primarySelected;
    if (!el || el.locked || ctx.selectedIds.size !== 1) return false;
    if (el.type === "text") {
      swallow(e);
      ctx.startCanvasTextEdit(el);
      return true;
    }
    if (!isContainer(el)) return false;
    const children = el.children || [];
    if (children.length === 0) return false;
    swallow(e);
    ctx.setSelectedIds(new Set(children.map((c) => c.id)));
    return true;
  }
};

export const PATH_EDIT_PASSTHROUGH: KeyRule = {
  when: (e, ctx) =>
    Boolean(ctx.editingPathId) &&
    (isArrowKey(e) || ((e.key === "Backspace" || e.key === "Delete") && ctx.selectedIds.size > 0)),
  run: () => true
};
