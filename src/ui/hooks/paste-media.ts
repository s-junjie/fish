import { ContainerElement, DesignDocument, DesignElement, HtmlEmbedElement, TextElement } from "../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../core/dsl/document-ops";
import { computeParentOrigin, findElementById, isContainer, mapElements } from "../../core/geometry/tree-ops";
import { newTextInkAt } from "../../core/geometry/ink-on";
import { centerInRect } from "../../core/geometry/viewport";
import type { Rect } from "../../core/geometry/bounds";
import { relayoutDocumentTree } from "../../core/compile";
import { layoutOf } from "../../core/dsl/layout-flat";
import { createId } from "../../core/id";
import { DEFAULT_FONT_FAMILY } from "../../core/font-stack";
import { isRectNearViewport, worldBoxOfContainer } from "../../core/interactions/clipboard";
import { loadImageFromFile, loadImageFromUrl } from "../../core/interactions/image-loader";
import { loadVideoFromFile, loadVideoFromUrl } from "../../core/interactions/video-loader";
import { t } from "../../i18n";

export interface PasteMediaContext {
  docRef: { current: DesignDocument };
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  commitSnapshot: (doc: DesignDocument) => void;
  setHintMessage: (msg: string) => void;
  viewportRect: () => Rect;
  lastPngCopyRef: { current: { width: number; height: number; scale: number; at: number } | null };
}

export function resolveDropTarget(
  elements: DesignElement[],
  selectedIds: Set<string>,
  viewport?: Rect
): ContainerElement | null {
  const containers = Array.from(selectedIds)
    .map((id) => findElementById(elements, id))
    .filter((el): el is ContainerElement => Boolean(el && isContainer(el) && !el.locked));
  if (containers.length !== 1) return null;
  const target = containers[0];
  if (viewport && !isRectNearViewport(worldBoxOfContainer(elements, target), viewport)) return null;
  return target;
}

function pasteDropPoint(
  target: ContainerElement | null,
  size: { width: number; height: number },
  viewport: Rect
): { x: number; y: number } {
  const centred = centerInRect(viewport, size);
  if (!target) return centred;
  if (layoutOf(target)) return { x: 0, y: 0 };
  return {
    x: Math.round((target.width - size.width) / 2),
    y: Math.round((target.height - size.height) / 2)
  };
}

function insertPastedElement(
  elements: DesignElement[],
  target: ContainerElement | null,
  element: DesignElement
): DesignElement[] {
  if (!target) return [...elements, element];
  const next = mapElements(elements, (el) =>
    el.id === target.id && isContainer(el)
      ? { ...el, children: [...(el.children || []), element] }
      : el
  );
  return layoutOf(target) ? relayoutDocumentTree(next) : next;
}

export function createPasteMedia(ctx: PasteMediaContext) {
  const activeEls = () => getActivePage(ctx.docRef.current).children;

  const pasteImageFile = async (file: File) => {
    const activeElements = activeEls();
    const viewport = ctx.viewportRect();
    const target = resolveDropTarget(activeElements, ctx.selectedIds, viewport);
    try {
      let density: number | undefined;
      const hint = ctx.lastPngCopyRef.current;
      if (hint && Date.now() - hint.at < 60000) {
        try {
          const bitmap = await createImageBitmap(file);
          if (bitmap.width === hint.width && bitmap.height === hint.height) {
            density = hint.scale;
          }
          bitmap.close();
        } catch {
        }
      }
      ctx.lastPngCopyRef.current = null;

      const { asset, element: rawElement } = await loadImageFromFile(file, 0, 0, "Pasted Image", density);
      const element: DesignElement = { ...rawElement, ...pasteDropPoint(target, rawElement, viewport) };
      const nextDoc = {
        ...updateActivePageElements(ctx.docRef.current, insertPastedElement(activeElements, target, element)),
        assets: [...(ctx.docRef.current.assets || []), asset]
      };
      ctx.commitSnapshot(nextDoc);
      ctx.setSelectedIds(new Set([element.id]));
    } catch (err) {
      console.error("Failed to load pasted image:", err);
    }
  };

  const pasteVideoFile = async (file: File | Blob) => {
    const activeElements = activeEls();
    const viewport = ctx.viewportRect();
    const target = resolveDropTarget(activeElements, ctx.selectedIds, viewport);
    try {
      const { asset, element: rawElement } = await loadVideoFromFile(file, 0, 0);
      const element: DesignElement = { ...rawElement, ...pasteDropPoint(target, rawElement, viewport) };
      const nextDoc = {
        ...updateActivePageElements(ctx.docRef.current, insertPastedElement(activeElements, target, element)),
        assets: [...(ctx.docRef.current.assets || []), asset]
      };
      ctx.commitSnapshot(nextDoc);
      ctx.setSelectedIds(new Set([element.id]));
    } catch (err) {
      console.error("Failed to load pasted video:", err);
    }
  };

  const pasteImageUrl = async (url: string) => {
    const activeElements = activeEls();
    const viewport = ctx.viewportRect();
    const target = resolveDropTarget(activeElements, ctx.selectedIds, viewport);
    const { asset, element: rawElement } = await loadImageFromUrl(url, 0, 0);
    const element: DesignElement = { ...rawElement, ...pasteDropPoint(target, rawElement, viewport) };
    const nextDoc = {
      ...updateActivePageElements(ctx.docRef.current, insertPastedElement(activeElements, target, element)),
      assets: [...(ctx.docRef.current.assets || []), asset]
    };
    ctx.commitSnapshot(nextDoc);
    ctx.setSelectedIds(new Set([element.id]));
  };

  const pasteVideoUrl = async (url: string) => {
    const activeElements = activeEls();
    const viewport = ctx.viewportRect();
    const target = resolveDropTarget(activeElements, ctx.selectedIds, viewport);
    const { asset, element: rawElement } = await loadVideoFromUrl(url, 0, 0);
    const element: DesignElement = { ...rawElement, ...pasteDropPoint(target, rawElement, viewport) };
    const nextDoc = {
      ...updateActivePageElements(ctx.docRef.current, insertPastedElement(activeElements, target, element)),
      assets: [...(ctx.docRef.current.assets || []), asset]
    };
    ctx.commitSnapshot(nextDoc);
    ctx.setSelectedIds(new Set([element.id]));
  };

  const pasteHtmlEmbed = (rawElement: HtmlEmbedElement) => {
    const activeElements = activeEls();
    const viewport = ctx.viewportRect();
    const target = resolveDropTarget(activeElements, ctx.selectedIds, viewport);
    const element: HtmlEmbedElement = { ...rawElement, ...pasteDropPoint(target, rawElement, viewport) };
    ctx.commitSnapshot(
      updateActivePageElements(ctx.docRef.current, insertPastedElement(activeElements, target, element))
    );
    ctx.setSelectedIds(new Set([element.id]));
    ctx.setHintMessage(t("htmlEmbed.framingNote"));
  };

  const pastePlainText = (text: string) => {
    const activeElements = activeEls();
    const viewport = ctx.viewportRect();
    const target = resolveDropTarget(activeElements, ctx.selectedIds, viewport);

    const box = { width: 240, height: 40 };

    const dropPoint = pasteDropPoint(target, box, viewport);
    const targetOrigin = target ? computeParentOrigin(activeElements, target.id) : { x: 0, y: 0 };
    const anchor = target ? { x: targetOrigin.x + target.x, y: targetOrigin.y + target.y } : { x: 0, y: 0 };
    const ink = newTextInkAt(ctx.docRef.current, {
      x: anchor.x + dropPoint.x + box.width / 2,
      y: anchor.y + dropPoint.y + box.height / 2
    });
    const element: TextElement = {
      id: createId("text"),
      type: "text",
      name: "Pasted Text",
      ...dropPoint,
      ...box,
      content: text,
      style: { fontFamily: DEFAULT_FONT_FAMILY, fontSize: 16, color: ink },
      fills: [{ type: "solid", color: ink }]
    };

    ctx.commitSnapshot(
      updateActivePageElements(ctx.docRef.current, insertPastedElement(activeElements, target, element))
    );
    ctx.setSelectedIds(new Set([element.id]));
  };

  return {
    pasteImageFile,
    pasteVideoFile,
    pasteImageUrl,
    pasteVideoUrl,
    pasteHtmlEmbed,
    pastePlainText
  };
}
