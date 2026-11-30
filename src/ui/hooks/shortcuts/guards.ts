
export const isMod = (e: KeyboardEvent) => e.metaKey || e.ctrlKey;

export const isPlain = (e: KeyboardEvent) =>
  !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;

export const isUnchorded = (e: KeyboardEvent) => !e.metaKey && !e.ctrlKey && !e.altKey;

export const letterOf = (e: KeyboardEvent) => e.key.toLowerCase();

export const altCode = (e: KeyboardEvent, letter: string) =>
  e.code === `Key${letter.toUpperCase()}`;

const ARROWS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

export const isArrowKey = (e: KeyboardEvent) => ARROWS.has(e.key);

export const isInputTarget = (e: KeyboardEvent) => {
  const target = e.target as HTMLElement | null;
  if (!target) return false;
  return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || Boolean(target.isContentEditable);
};

export const swallow = (e: KeyboardEvent) => {
  e.preventDefault();
  e.stopPropagation();
};
