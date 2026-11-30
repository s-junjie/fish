let navigating = false;

export function setCanvasNavigation(active: boolean): void {
  navigating = active;
}

export function isCanvasNavigation(): boolean {
  return navigating;
}
