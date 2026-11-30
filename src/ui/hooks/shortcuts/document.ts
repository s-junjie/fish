import { isContainer } from "../../../core/geometry/tree-ops";
import { runEditorCommand } from "../../commands/editor-commands";
import { hasDraftUndo, runDraftUndo } from "../draft-undo";
import { refuseDerivedEdit } from "../selection-guards";
import { altCode, isInputTarget, isMod, letterOf, swallow } from "./guards";
import type { KeyRule } from "./types";


export const RENAME: KeyRule = {
  when: (e) => ((isMod(e) && letterOf(e) === "r") || e.key === "F2") && !isInputTarget(e),
  run: (e, ctx) => {
    swallow(e);
    if (refuseDerivedEdit(ctx.docRef.current, ctx.selectedIds, ctx.setHintMessage)) return true;
    const el = ctx.primarySelected;
    if (el) ctx.startRenaming(el.id, el.name || el.type);
    return true;
  }
};

export const GROUP: KeyRule = {
  when: (e) => isMod(e) && letterOf(e) === "g" && !isInputTarget(e),
  run: (e, ctx) => {
    swallow(e);
    if (refuseDerivedEdit(ctx.docRef.current, ctx.selectedIds, ctx.setHintMessage)) return true;
    if (e.shiftKey) {
      if (ctx.primarySelected && isContainer(ctx.primarySelected)) runEditorCommand("ungroup");
    } else if (e.altKey) {
      runEditorCommand("groupAsFrame");
    } else {
      runEditorCommand("group");
    }
    return true;
  }
};

export const TOGGLE_LOCK: KeyRule = {
  when: (e) => isMod(e) && e.shiftKey && letterOf(e) === "l" && !isInputTarget(e),
  run: (e) => {
    swallow(e);
    runEditorCommand("toggleLockSelection");
    return true;
  }
};

export const CREATE_COMPONENT: KeyRule = {
  when: (e) => isMod(e) && e.altKey && altCode(e, "k") && !isInputTarget(e),
  run: (e) => {
    swallow(e);
    runEditorCommand("createComponent");
    return true;
  }
};

export const DETACH_INSTANCE: KeyRule = {
  when: (e) => isMod(e) && e.altKey && altCode(e, "b") && !isInputTarget(e),
  run: (e) => {
    swallow(e);
    runEditorCommand("detachInstance");
    return true;
  }
};

export const DRAFT_UNDO_REDO: KeyRule = {
  when: (e) => isMod(e) && !e.altKey && (letterOf(e) === "z" || letterOf(e) === "y") && hasDraftUndo(),
  run: (e) => {
    swallow(e);
    runDraftUndo(letterOf(e) === "y" || e.shiftKey);
    return true;
  }
};

export const UNDO_REDO: KeyRule = {
  when: (e) => isMod(e) && letterOf(e) === "z",
  run: (e, ctx) => {
    e.preventDefault();
    if (e.shiftKey) ctx.handleRedo();
    else ctx.handleUndo();
    return true;
  }
};

export const REDO: KeyRule = {
  when: (e) => isMod(e) && letterOf(e) === "y",
  run: (e, ctx) => {
    e.preventDefault();
    ctx.handleRedo();
    return true;
  }
};

export const SAVE: KeyRule = {
  when: (e) => isMod(e) && letterOf(e) === "s",
  run: (e, ctx) => {
    if (!ctx.triggerSave) return true;
    e.preventDefault();
    if (e.shiftKey && ctx.triggerSaveAs) ctx.triggerSaveAs();
    else ctx.triggerSave();
    return true;
  }
};

export const FLATTEN: KeyRule = {
  when: (e) => isMod(e) && !e.altKey && !e.shiftKey && letterOf(e) === "e",
  run: (e) => {
    e.preventDefault();
    runEditorCommand("flatten");
    return true;
  }
};

export const OUTLINE_TEXT: KeyRule = {
  when: (e) => isMod(e) && e.shiftKey && !e.altKey && letterOf(e) === "o",
  run: (e) => {
    e.preventDefault();
    runEditorCommand("outlineText");
    return true;
  }
};
