import type { CanvasSpec, Paint } from "../dsl/types";

function solidColor(paint: Paint | undefined): string | null {
  return paint?.type === "solid" ? paint.color : null;
}

export function presentationBackdrop(canvas: CanvasSpec | undefined): string | null {
  if (!canvas) return null;
  return canvas.presentBackground ? solidColor(canvas.background) : solidColor(canvas.presentBackdrop);
}
