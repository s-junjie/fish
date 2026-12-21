import { isInputTarget, isMod, isPlain, isUnchorded, letterOf, swallow } from "./guards";
import type { KeyRule } from "./types";

export const TOGGLE_UI: KeyRule = {
  when: (e) =>
    !isInputTarget(e) &&
    ((e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) ||
      (isMod(e) && (e.key === "." || e.code === "Period"))),
  run: (e, ctx) => {
    swallow(e);
    ctx.onToggleUiVisible?.();
    return true;
  }
};

export const TOGGLE_BOTH_PANELS: KeyRule = {
  when: (e, ctx) =>
    !ctx.presentation && isMod(e) && !e.altKey && !e.shiftKey && e.code === "Backslash",
  run: (e, ctx) => {
    swallow(e);
    ctx.onToggleBothPanels?.();
    return true;
  }
};

export const TOGGLE_LEFT_PANEL: KeyRule = {
  when: (e, ctx) =>
    !ctx.presentation && isMod(e) && !e.altKey && !e.shiftKey && letterOf(e) === "l",
  run: (e, ctx) => {
    swallow(e);
    ctx.onToggleLeftPanel?.();
    return true;
  }
};

export const TOGGLE_RIGHT_PANEL: KeyRule = {
  when: (e, ctx) =>
    !ctx.presentation && isMod(e) && !e.altKey && !e.shiftKey && letterOf(e) === "i",
  run: (e, ctx) => {
    swallow(e);
    ctx.onToggleRightPanel?.();
    return true;
  }
};

export const TOGGLE_QUICK_PROPERTIES: KeyRule = {
  when: (e, ctx) =>
    !isInputTarget(e) && !ctx.presentation && isUnchorded(e) && letterOf(e) === "e",
  run: (e, ctx) => {
    swallow(e);
    ctx.onToggleQuickProperties?.();
    return true;
  }
};

export const FIND_LAYERS: KeyRule = {
  when: (e, ctx) =>
    !ctx.presentation &&
    isMod(e) &&
    !e.altKey &&
    !e.shiftKey &&
    letterOf(e) === "f",
  run: (e, ctx) => {
    swallow(e);
    ctx.onOpenLayerSearch?.();
    return true;
  }
};

export const TOGGLE_AGENT: KeyRule = {
  when: (e, ctx) =>
    !isInputTarget(e) &&
    !ctx.presentation &&
    !ctx.editingPathId &&
    isMod(e) &&
    !e.altKey &&
    !e.shiftKey &&
    letterOf(e) === "j",
  run: (e, ctx) => {
    swallow(e);
    ctx.onToggleAgent?.();
    return true;
  }
};

export const QUICK_AGENT_PROMPT: KeyRule = {
  when: (e, ctx) =>
    !isInputTarget(e) &&
    !ctx.presentation &&
    !ctx.editingPathId &&
    isMod(e) &&
    !e.altKey &&
    !e.shiftKey &&
    letterOf(e) === "k",
  run: (e, ctx) => {
    swallow(e);
    ctx.onQuickAgentPrompt?.();
    return true;
  }
};

export const ZOOM_IN: KeyRule = {
  when: (e) => isPlain(e) && (e.code === "Equal" || e.code === "NumpadAdd"),
  run: (e, ctx) => {
    swallow(e);
    ctx.zoom().onZoomIn?.();
    return true;
  }
};

export const ZOOM_OUT: KeyRule = {
  when: (e) => isPlain(e) && (e.code === "Minus" || e.code === "NumpadSubtract"),
  run: (e, ctx) => {
    swallow(e);
    ctx.zoom().onZoomOut?.();
    return true;
  }
};

export const ZOOM_ACTUAL_MOD0: KeyRule = {
  when: (e) => isMod(e) && !e.altKey && !e.shiftKey && (e.code === "Digit0" || e.code === "Numpad0"),
  run: (e, ctx) => {
    swallow(e);
    ctx.zoom().onZoomToActualSize?.();
    return true;
  }
};

export const ZOOM_ACTUAL_SHIFT0: KeyRule = {
  when: (e) => e.shiftKey && !isMod(e) && !e.altKey && (e.code === "Digit0" || e.code === "Numpad0"),
  run: (e, ctx) => {
    swallow(e);
    ctx.zoom().onZoomToActualSize?.();
    return true;
  }
};

export const SPACE_PAN: KeyRule = {
  when: (e, ctx) => e.code === "Space" && !ctx.isSpacePressed,
  run: (e, ctx) => {
    e.preventDefault();
    ctx.setIsSpacePressed(true);
    return true;
  }
};
