export interface PresentationKeys {
  next: () => void;
  prev: () => void;
  first: () => void;
  last: () => void;
  exit: () => void;
  toggleFullscreen?: () => void;
}

export function presentKey(e: KeyboardEvent, keys: PresentationKeys): boolean {
  const go = (fn: () => void) => {
    e.preventDefault();
    e.stopPropagation();
    fn();
    return true;
  };

  switch (e.key) {
    case "Escape":
      return go(keys.exit);
    case "ArrowRight":
    case "ArrowDown":
    case "PageDown":
      return go(keys.next);
    case "ArrowLeft":
    case "ArrowUp":
    case "PageUp":
      return go(keys.prev);
    case "Home":
      return go(keys.first);
    case "End":
      return go(keys.last);
    case "r":
    case "R":
      return go(keys.first);
    case "f":
    case "F":
      if (!e.metaKey && !e.ctrlKey && keys.toggleFullscreen) return go(keys.toggleFullscreen);
      break;
    default:
      break;
  }
  if (e.code === "Space") return go(keys.next);
  return false;
}

export function isBrowserReservedKey(e: KeyboardEvent): boolean {
  if (e.key === "F5" || e.key === "F11" || e.key === "F12") return true;
  if (!e.metaKey && !e.ctrlKey) return false;
  return ["KeyW", "KeyT", "KeyQ", "KeyM", "KeyN"].includes(e.code);
}
