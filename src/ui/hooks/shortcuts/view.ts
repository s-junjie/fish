import { isInputTarget, isMod, isPlain, letterOf, swallow } from "./guards";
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

const SHIFT_DIGIT_TARGETS = {
  Digit0: "onZoomToActualSize",
  Digit1: "onZoomToFit",
  Digit2: "onZoomToSelection"
} as const;

export const ZOOM_SHIFT_DIGITS: KeyRule = {
  when: (e) => {
    if (!e.shiftKey || isMod(e) || e.altKey) return false;
    const digit = /^(?:Digit|Numpad)([012])$/.exec(e.code);
    return digit !== null;
  },
  run: (e, ctx) => {
    const code = e.code.replace(/^Numpad/, "Digit") as keyof typeof SHIFT_DIGIT_TARGETS;
    swallow(e);
    ctx.zoom()[SHIFT_DIGIT_TARGETS[code]]?.();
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

export const SPACE_PAN: KeyRule = {
  when: (e, ctx) => e.code === "Space" && !ctx.isSpacePressed,
  run: (e, ctx) => {
    e.preventDefault();
    ctx.setIsSpacePressed(true);
    return true;
  }
};
