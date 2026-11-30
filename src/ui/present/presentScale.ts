export type PresentScaleMode =
  | "actual"
  | "responsive"
  | "fit-width"
  | "fit"
  | "fill";

export interface PresentViewport {
  width: number;
  height: number;
}

export interface PresentBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PresentFitResult {
  zoom: number;
  pan: { x: number; y: number };
}

export interface PresentBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function calculatePresentFit(
  bounds: PresentBounds | null,
  viewport: PresentViewport,
  mode: PresentScaleMode
): PresentFitResult | null {
  if (!bounds || bounds.width <= 0 || bounds.height <= 0 || viewport.width <= 0 || viewport.height <= 0) {
    return null;
  }

  const { width: vw, height: vh } = viewport;
  const { x: bx, y: by, width: bw, height: bh } = bounds;

  let zoom = 1;

  switch (mode) {
    case "actual":
      zoom = 1;
      break;

    case "responsive":
      zoom = Math.min(1.0, vw / bw, vh / bh);
      break;

    case "fit-width":
      zoom = vw / bw;
      break;

    case "fit":
      zoom = Math.min(vw / bw, vh / bh);
      break;

    case "fill":
      zoom = Math.max(vw / bw, vh / bh);
      break;
  }

  if (!Number.isFinite(zoom) || zoom <= 0) {
    zoom = 1;
  }

  const panX = (vw - bw * zoom) / 2 - bx * zoom;
  const renderedHeight = bh * zoom;
  const panY = renderedHeight > vh ? -by * zoom : (vh - renderedHeight) / 2 - by * zoom;

  return {
    zoom,
    pan: { x: panX, y: panY }
  };
}

export function presentFrameBox(
  bounds: PresentBounds | null,
  fit: PresentFitResult | null,
  scrollY = 0
): PresentBox | null {
  if (!bounds || !fit) return null;
  return {
    left: fit.pan.x + bounds.x * fit.zoom,
    top: fit.pan.y + bounds.y * fit.zoom - scrollY,
    width: bounds.width * fit.zoom,
    height: bounds.height * fit.zoom
  };
}

export function presentFrameSpan(
  bounds: PresentBounds | null,
  fit: PresentFitResult | null,
  fallback: PresentViewport
): PresentViewport {
  if (!bounds || !fit) return fallback;
  return { width: bounds.width * fit.zoom, height: bounds.height * fit.zoom };
}

export function unionPresentBox(a: PresentBox, b: PresentBox): PresentBox {
  const left = Math.min(a.left, b.left);
  const top = Math.min(a.top, b.top);
  const right = Math.max(a.left + a.width, b.left + b.width);
  const bottom = Math.max(a.top + a.height, b.top + b.height);
  return { left, top, width: right - left, height: bottom - top };
}

export function presentClipInset(box: PresentBox, viewport: PresentViewport): string {
  const top = Math.max(0, box.top);
  const left = Math.max(0, box.left);
  const right = Math.max(0, viewport.width - (box.left + box.width));
  const bottom = Math.max(0, viewport.height - (box.top + box.height));
  return `inset(${top}px ${right}px ${bottom}px ${left}px)`;
}
