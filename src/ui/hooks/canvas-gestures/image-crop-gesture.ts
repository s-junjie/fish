import { DesignDocument, DesignElement, ImageCrop, Paint } from "../../../core/dsl/types";
import { getActivePage } from "../../../core/dsl/document-ops";
import { findElementById } from "../../../core/geometry/tree-ops";
import { worldMatrixOf } from "../../../core/interactions/component-swap";
import { writeNodeEdit } from "../../../core/interactions/instance-overrides";
import { getRotateCursor } from "../../../core/geometry/transforms";
import { invert, transformPoint } from "../../../core/geometry/matrix";
import { elementAABB } from "../../../core/geometry/element-bounds";
import { transformBoundsToAABB } from "../../../core/geometry/bounds";
import {
  CropBox,
  CropCorner,
  CropHandle,
  CropNatural,
  assetNaturalSize,
  canPlaceCrop,
  clampCrop,
  cropHandleToResize,
  cropFromMove,
  cropFromRotate,
  cropPinnedToBox,
  imageCropPlacement
} from "../../../core/geometry/image-crop";
import { createRafCoalescer } from "../../raf";
import { createGeometryGestures, type GeometryGestureContext } from "./geometry-gestures";

const ROTATE_SNAP_DEGREES = 15;

const snapDegrees = (deg: number) => Math.round(deg / ROTATE_SNAP_DEGREES) * ROTATE_SNAP_DEGREES;

export interface CropPinFrame {
  elId: string;
  paintIndex: number;
  crop: ImageCrop;
  natural: CropNatural;
  from: { box: CropBox; origin: { x: number; y: number } };
  rotation: number;
}

interface OpenCropDrag {
  el: DesignElement;
  paintIndex: number;
  box: CropBox;
  natural: CropNatural;
  start: ImageCrop;
  toBoxSpace: (clientX: number, clientY: number) => { x: number; y: number };
}

export function createImageCropGesture(
  ctx: GeometryGestureContext & { framePinRef: { current: CropPinFrame | null } }
) {
  const {
    docRef,
    setDoc,
    pan,
    zoom,
    canvasContainerRef,
    startDragGesture,
    endDragGesture,
    framePinRef
  } = ctx;

  const applyCrop = (
    prev: DesignDocument,
    elId: string,
    paintIndex: number,
    next: ImageCrop
  ): DesignDocument =>
    writeNodeEdit(prev, elId, (item) => {
      const fills = item.fills;
      if (!fills || !fills[paintIndex]) return item;
      return {
        ...item,
        fills: fills.map((p, i) =>
          i === paintIndex && p.type === "image" ? { ...p, fit: "crop", crop: next } : p
        )
      };
    }) ?? prev;

  const sameCrop = (a: ImageCrop, b: ImageCrop): boolean =>
    a.x === b.x && a.y === b.y && a.scale === b.scale && (a.rotation ?? 0) === (b.rotation ?? 0);

  const pinCropIn = (doc: DesignDocument, pin: CropPinFrame): DesignDocument => {
    const el = findElementById(getActivePage(doc).children, pin.elId);
    if (!el) return doc;
    const paint = (el.fills ?? [])[pin.paintIndex] as Paint | undefined;
    if (!paint || paint.type !== "image") return doc;
    const worldBox = transformBoundsToAABB(elementAABB(el), worldMatrixOf(doc, el))!;
    const next = cropPinnedToBox({
      crop: pin.crop,
      natural: pin.natural,
      from: pin.from,
      to: {
        box: { width: el.width, height: el.height },
        origin: { x: worldBox.x, y: worldBox.y }
      },
      rotation: pin.rotation
    });
    if (paint.crop && sameCrop(paint.crop, next)) return doc;
    return applyCrop(doc, pin.elId, pin.paintIndex, next);
  };

  const resize = createGeometryGestures({
    ...ctx,
    snapEnabled: false,
    setDoc: (updater) =>
      ctx.setDoc((prev) => {
        const next = updater(prev);
        const pin = framePinRef.current;
        return pin ? pinCropIn(next, pin) : next;
      })
  });

  const openDrag = (e: PointerEvent, el: DesignElement, paintIndex: number): OpenCropDrag | null => {
    if (e.button !== 0) return null;
    if (el.locked) return null;
    e.stopPropagation();
    e.preventDefault();
    const container = canvasContainerRef.current;
    if (!container) return null;

    const paint = (el.fills ?? [])[paintIndex] as Paint | undefined;
    if (!paint || paint.type !== "image" || paint.fit !== "crop" || !paint.crop) return null;
    const natural = assetNaturalSize((docRef.current.assets ?? []).find((a) => a.id === paint.assetId));
    const box: CropBox = { width: el.width, height: el.height };
    if (!natural || !canPlaceCrop(box, natural)) return null;

    const toLocal = invert(worldMatrixOf(docRef.current, el));
    if (!toLocal) return null;
    const rect = container.getBoundingClientRect();

    return {
      el,
      paintIndex,
      box,
      natural,
      start: paint.crop,
      toBoxSpace: (clientX, clientY) => {
        const worldPx = (clientX - rect.left - pan.x) / zoom;
        const worldPy = (clientY - rect.top - pan.y) / zoom;
        const local = transformPoint(toLocal, { x: worldPx, y: worldPy });
        return { x: local.x - el.x, y: local.y - el.y };
      }
    };
  };

  const runDrag = (
    open: OpenCropDrag,
    frame: (pointer: { x: number; y: number }, open: OpenCropDrag, shiftKey: boolean) => ImageCrop | null,
    onDone?: () => void
  ) => {
    const { el, paintIndex, start } = open;
    startDragGesture();
    let cancelled = false;

    const coalescer = createRafCoalescer<{ x: number; y: number; shiftKey: boolean }>((p) => {
      if (cancelled) return;
      const next = frame(open.toBoxSpace(p.x, p.y), open, p.shiftKey);
      if (!next) return;
      setDoc((prev) => applyCrop(prev, el.id, paintIndex, next));
    });

    const finish = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("keydown", onKeyDown);
      endDragGesture();
      onDone?.();
    };

    const onPointerMove = (moveEvt: PointerEvent) => {
      coalescer.push({ x: moveEvt.clientX, y: moveEvt.clientY, shiftKey: moveEvt.shiftKey });
    };

    const onKeyDown = (keyEvt: KeyboardEvent) => {
      if (keyEvt.isComposing || (keyEvt as any).keyCode === 229) return;
      if (keyEvt.key !== "Escape") return;
      cancelled = true;
      coalescer.flush();
      setDoc((prev) => applyCrop(prev, el.id, paintIndex, start));
      finish();
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("keydown", onKeyDown);
  };

  const handleCropMovePointerDown = (e: PointerEvent, el: DesignElement, paintIndex: number) => {
    const open = openDrag(e, el, paintIndex);
    if (!open) return;
    const from = open.toBoxSpace(e.clientX, e.clientY);
    runDrag(open, (pointer) => cropFromMove(open.start, open.box, pointer.x - from.x, pointer.y - from.y));
  };

  const handleCropHandlePointerDown = (
    e: PointerEvent,
    el: DesignElement,
    paintIndex: number,
    handle: CropHandle
  ) => {
    const open = openDrag(e, el, paintIndex);
    if (!open) return;
    const worldBox = transformBoundsToAABB(elementAABB(el), worldMatrixOf(docRef.current, el))!;
    framePinRef.current = {
      elId: el.id,
      paintIndex,
      crop: open.start,
      natural: open.natural,
      from: { box: open.box, origin: { x: worldBox.x, y: worldBox.y } },
      rotation: el.rotation || 0
    };
    resize.handleResizePointerDown(e, cropHandleToResize(handle), el);
    window.addEventListener(
      "pointerup",
      () => {
        framePinRef.current = null;
      },
      { once: true }
    );
  };

  const handleCropRotatePointerDown = (
    e: PointerEvent,
    el: DesignElement,
    paintIndex: number,
    _corner: CropCorner,
    baseAngle: number
  ) => {
    const open = openDrag(e, el, paintIndex);
    if (!open) return;
    const placement = imageCropPlacement(open.box, open.natural, open.start);
    if (!placement) return;
    const center = { x: placement.centerX, y: placement.centerY };
    const from = open.toBoxSpace(e.clientX, e.clientY);

    const bodyCursor = document.body.style.cursor;
    const cursorAt = (rotation: number) => getRotateCursor(rotation + baseAngle);
    document.body.style.cursor = cursorAt(open.start.rotation ?? 0);

    runDrag(
      open,
      (pointer, _open, shiftKey) => {
        const next = cropFromRotate(open.start, center, from, pointer);
        const turned = shiftKey ? clampCrop({ ...next, rotation: snapDegrees(next.rotation ?? 0) }) : next;
        document.body.style.cursor = cursorAt(turned.rotation ?? 0);
        return turned;
      },
      () => {
        document.body.style.cursor = bodyCursor;
      }
    );
  };

  return { handleCropMovePointerDown, handleCropHandlePointerDown, handleCropRotatePointerDown };
}
