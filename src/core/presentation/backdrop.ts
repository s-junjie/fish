import type { CanvasSpec, DesignDocument, Page, Paint } from "../dsl/types";
import { pageBackgroundOf, pagePresentBackdropOf, pagePresentBackgroundOf } from "../dsl/document-ops";

function solidColor(paint: Paint | undefined): string | null {
  return paint?.type === "solid" ? paint.color : null;
}

function isPage(value: Page | CanvasSpec): value is Page {
  return "children" in value || ("id" in value && "name" in value);
}

export function presentationBackdrop(
  target: Page | CanvasSpec | undefined,
  doc?: DesignDocument
): string | null {
  if (!target) return null;
  if (isPage(target)) {
    return pagePresentBackgroundOf(target, doc)
      ? solidColor(pageBackgroundOf(target, doc))
      : solidColor(pagePresentBackdropOf(target, doc));
  }
  return target.presentBackground ? solidColor(target.background) : solidColor(target.presentBackdrop);
}
