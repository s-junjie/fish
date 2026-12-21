export const MIN_BACKDROP_SCREEN_PX = 8;

export const MAX_DEVICE_TEXTURE_PX = 7680;

export const MAX_BACKDROP_DEVICE_AREA = 2_000_000;

export const BACKDROP_CHAIN_ATTR = "data-backdrop-chain";

function deviceScale(): number {
  return typeof window !== "undefined" ? Math.max(1, window.devicePixelRatio || 1) : 1;
}

export function paintsBackdrop(worldWidth: number, worldHeight: number, zoom: number): boolean {
  if (Math.min(worldWidth, worldHeight) * zoom < MIN_BACKDROP_SCREEN_PX) return false;
  const dpr = deviceScale();
  const devW = worldWidth * zoom * dpr;
  const devH = worldHeight * zoom * dpr;
  return Math.max(devW, devH) <= MAX_DEVICE_TEXTURE_PX && devW * devH <= MAX_BACKDROP_DEVICE_AREA;
}

export const GESTURE_BACKDROP_SUSPEND_LIMIT = 6;

export function applyBackdropLod(root: ParentNode, zoom: number, gesturing = false): void {
  const nodes = root.querySelectorAll<HTMLElement>(`[${BACKDROP_CHAIN_ATTR}]`);
  const suspendAll = gesturing && nodes.length > GESTURE_BACKDROP_SUSPEND_LIMIT;
  for (const div of nodes) {
    const box = div.parentElement;
    const width = Number(box?.getAttribute("width"));
    const height = Number(box?.getAttribute("height"));
    const authored = div.getAttribute(BACKDROP_CHAIN_ATTR);
    if (!authored || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) continue;
    const paint = !suspendAll && paintsBackdrop(width, height, zoom);
    const painted = div.style.backdropFilter !== "none";
    if (paint === painted) continue;
    const next = paint ? authored : "none";
    div.style.backdropFilter = next;
    div.style.setProperty("-webkit-backdrop-filter", next);
  }
}
