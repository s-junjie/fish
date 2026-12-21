import { updateActivePageElements } from "../../../core/dsl/document-ops";
import { mapElements } from "../../../core/geometry/tree-ops";
import type { ArrowDirection } from "../../../core/interactions/alignment";
import { nudgeElements, reorderInAutoLayout, reorderZIndex } from "../../../core/interactions/alignment";
import { runEditorCommand } from "../../commands/editor-commands";
import { getImageCropTarget } from "../image-crop-edit";
import { consumeGradientStopDelete } from "../gradient-edit";
import { editableSelection, refuseDerivedEdit } from "../selection-guards";
import { altCode, isInputTarget, isMod, isPlain, isArrowKey, letterOf, swallow } from "./guards";
import type { KeyRule } from "./types";


const DIGIT = /^(?:Digit|Numpad)([0-9])$/;

export const OPACITY_DIGIT: KeyRule = {
  when: (e, ctx) => isPlain(e) && DIGIT.test(e.code) && ctx.selectedIds.size > 0,
  run: (e, ctx) => {
    if (refuseDerivedEdit(ctx.docRef.current, ctx.selectedIds, ctx.setHintMessage)) return true;
    const ids = editableSelection(ctx.activeEls(), ctx.selectedIds);
    if (ids.size === 0) return false;
    swallow(e);
    const digit = Number(DIGIT.exec(e.code)?.[1] ?? "0");
    const opacity = digit === 0 ? 1 : digit / 10;
    const next = mapElements(ctx.activeEls(), (el) => (ids.has(el.id) ? { ...el, opacity } : el));
    ctx.commitSnapshot(updateActivePageElements(ctx.docRef.current, next));
    return true;
  }
};

export const SELECT_ALL: KeyRule = {
  when: (e, ctx) =>
    isMod(e) && !e.altKey && !e.shiftKey && letterOf(e) === "a" && !ctx.editingPathId && !getImageCropTarget(),
  run: (e) => {
    swallow(e);
    runEditorCommand("selectAll");
    return true;
  }
};

export const STYLE_CLIPBOARD: KeyRule = {
  when: (e) => isMod(e) && e.altKey && (altCode(e, "c") || altCode(e, "v")) && !isInputTarget(e),
  run: (e) => {
    swallow(e);
    runEditorCommand(altCode(e, "c") ? "copyStyle" : "pasteStyle");
    return true;
  }
};

export const COPY_AS_PNG: KeyRule = {
  when: (e) => isMod(e) && e.shiftKey && letterOf(e) === "c" && !isInputTarget(e),
  run: (e) => {
    swallow(e);
    runEditorCommand("copyAsPng", { scale: 2 });
    return true;
  }
};

function hasSelectedDomText(): boolean {
  if (typeof window === "undefined" || typeof window.getSelection !== "function") return false;
  const sel = window.getSelection();
  return Boolean(sel && !sel.isCollapsed && sel.toString().length > 0);
}

export const CLIPBOARD: KeyRule = {
  when: (e) => {
    const k = letterOf(e);
    if (!isMod(e) || (k !== "c" && k !== "x" && k !== "d")) return false;
    if (k === "c" && hasSelectedDomText()) return false;
    return true;
  },
  run: (e) => {
    swallow(e);
    const k = letterOf(e);
    runEditorCommand(k === "c" ? "copy" : k === "x" ? "cut" : "duplicate");
    return true;
  }
};

const NUDGE_VECTOR: Record<ArrowDirection, [number, number]> = {
  left: [-1, 0],
  right: [1, 0],
  up: [0, -1],
  down: [0, 1]
};

const DIRECTION_OF: Record<string, ArrowDirection> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down"
};

export const ARROW_NUDGE: KeyRule = {
  when: (e, ctx) => isArrowKey(e) && ctx.selectedIds.size > 0,
  run: (e, ctx) => {
    e.preventDefault();
    if (refuseDerivedEdit(ctx.docRef.current, ctx.selectedIds, ctx.setHintMessage)) return true;
    const els = ctx.activeEls();
    const ids = editableSelection(els, ctx.selectedIds);
    if (ids.size === 0) return true;
    const dir = DIRECTION_OF[e.key];
    const stackMove = reorderInAutoLayout(els, ids, dir);
    if (stackMove) {
      if (stackMove.moved) ctx.commitSnapshot(updateActivePageElements(ctx.docRef.current, stackMove.elements));
      return true;
    }
    const [dx, dy] = NUDGE_VECTOR[dir];
    ctx.commitSnapshot(updateActivePageElements(ctx.docRef.current, nudgeElements(els, ids, dx, dy, e.shiftKey)));
    return true;
  }
};

export const Z_ORDER: KeyRule = {
  when: (e, ctx) => !e.altKey && ctx.selectedIds.size > 0 && (e.code === "BracketRight" || e.code === "BracketLeft"),
  run: (e, ctx) => {
    e.preventDefault();
    if (refuseDerivedEdit(ctx.docRef.current, ctx.selectedIds, ctx.setHintMessage)) return true;
    const els = ctx.activeEls();
    const ids = editableSelection(els, ctx.selectedIds);
    if (ids.size === 0) return true;
    const forward = e.code === "BracketRight";
    const action = isMod(e) ? (forward ? "forward" : "backward") : forward ? "front" : "back";
    const next = reorderZIndex(els, ids, action);
    if (next !== els) ctx.commitSnapshot(updateActivePageElements(ctx.docRef.current, next));
    return true;
  }
};

export const DELETE: KeyRule = {
  when: (e, ctx) => (e.key === "Backspace" || e.key === "Delete") && ctx.selectedIds.size > 0,
  run: (e) => {
    e.preventDefault();
    if (consumeGradientStopDelete()) return true;
    runEditorCommand("delete");
    return true;
  }
};
