function onWheel(e: WheelEvent): void {
  if (e.ctrlKey || e.metaKey) e.preventDefault();
}

let installed = false;

export function useBlockBrowserZoom(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener("wheel", onWheel, { passive: false });
}
