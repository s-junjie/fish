import { Fragment } from "preact";
import { useRef, useState } from "preact/hooks";
import { useRefEffect } from "../hooks/lifecycle";
import { getActivePage } from "../../core/dsl/document-ops";
import type { DesignDocument, DesignElement } from "../../core/dsl/types";
import { overlayFrameById } from "../../core/presentation/frames";
import { hostFrameForElement, snapCustomOverlayOffset } from "../../core/prototype/overlay-layout";
import { CANVAS_COMPONENT, CANVAS_ON_SELECT, withAlpha } from "./canvas-colors";
import { CANVAS_CHROME_TEXT } from "./canvas-text";

type OverlayResizeHandle = "tl" | "tr" | "br" | "bl" | "tm" | "mr" | "bm" | "ml";

interface OverlayPositionOverlayProps {
  doc: DesignDocument;
  source: DesignElement;
  zoom: number;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  onUpdateOffset?: (interactionIndex: number, x: number, y: number, commit?: boolean) => void;
  onResizeOverlay?: (
    interactionIndex: number,
    x: number,
    y: number,
    width: number,
    height: number,
    commit?: boolean
  ) => void;
}

interface ActiveSnapGuide {
  guideX: number | null;
  guideY: number | null;
}

export function OverlayPositionOverlay({
  doc,
  source,
  zoom,
  onDragStart,
  onDragEnd,
  onUpdateOffset,
  onResizeOverlay
}: OverlayPositionOverlayProps) {
  const [snapGuide, setSnapGuide] = useState<ActiveSnapGuide | null>(null);
  const [resizingIdx, setResizingIdx] = useState<number | null>(null);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  const overlayHost = useRefEffect<SVGGElement>(() => () => cleanupDragRef.current?.());

  const interactions = source.interactions;
  if (!interactions || interactions.length === 0) return null;

  const pageElements = getActivePage(doc).children ?? [];
  const host = hostFrameForElement(doc, source.id);
  if (!host) return null;

  const items = interactions
    .map((item, idx) => {
      if (item.action !== "open-overlay" || item.overlay?.position !== "custom" || !item.frame) {
        return null;
      }
      const target = overlayFrameById(pageElements, item.frame);
      if (!target) return null;
      const offsetX = typeof item.overlay.x === "number" && Number.isFinite(item.overlay.x) ? item.overlay.x : 0;
      const offsetY = typeof item.overlay.y === "number" && Number.isFinite(item.overlay.y) ? item.overlay.y : 0;
      const ow =
        typeof item.overlay.width === "number" && Number.isFinite(item.overlay.width) && item.overlay.width > 0
          ? item.overlay.width
          : target.bounds.width;
      const oh =
        typeof item.overlay.height === "number" && Number.isFinite(item.overlay.height) && item.overlay.height > 0
          ? item.overlay.height
          : target.bounds.height;
      const aspect = target.bounds.width / Math.max(1, target.bounds.height);
      const name = target.elements[0]?.name || target.id;
      return { idx, target, offsetX, offsetY, ow, oh, aspect, name };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  if (items.length === 0) return null;

  const dash = `${5 / zoom} ${3.5 / zoom}`;
  const pillFontSize = 11 / zoom;
  const pillH = 18 / zoom;
  const pillPadX = 6 / zoom;
  const pillGap = 5 / zoom;

  const startDrag = (
    e: PointerEvent,
    idx: number,
    startOffsetX: number,
    startOffsetY: number,
    ovW: number,
    ovH: number
  ) => {
    if (e.button !== 0 || !onUpdateOffset) return;
    e.stopPropagation();
    e.preventDefault();
    cleanupDragRef.current?.();

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    let lastX = startOffsetX;
    let lastY = startOffsetY;

    onDragStart?.();

    const handleMove = (moveEv: PointerEvent) => {
      let dx = (moveEv.clientX - startClientX) / zoom;
      let dy = (moveEv.clientY - startClientY) / zoom;
      if (moveEv.shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      const rawX = startOffsetX + dx;
      const rawY = startOffsetY + dy;
      if (moveEv.altKey) {
        lastX = Math.round(rawX);
        lastY = Math.round(rawY);
        setSnapGuide(null);
      } else {
        const snapped = snapCustomOverlayOffset(
          rawX,
          rawY,
          host.bounds.width,
          host.bounds.height,
          ovW,
          ovH,
          6 / zoom
        );
        lastX = snapped.x;
        lastY = snapped.y;
        setSnapGuide(
          snapped.guideX !== null || snapped.guideY !== null
            ? { guideX: snapped.guideX, guideY: snapped.guideY }
            : null
        );
      }
      onUpdateOffset(idx, lastX, lastY, false);
    };

    const finish = () => {
      cleanupDragRef.current = null;
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      setSnapGuide(null);
      onUpdateOffset(idx, lastX, lastY, false);
      onDragEnd?.();
    };

    cleanupDragRef.current = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      setSnapGuide(null);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };

  const startResize = (
    e: PointerEvent,
    idx: number,
    handle: OverlayResizeHandle,
    startOffsetX: number,
    startOffsetY: number,
    startW: number,
    startH: number,
    aspect: number
  ) => {
    if (e.button !== 0 || !onResizeOverlay) return;
    e.stopPropagation();
    e.preventDefault();
    cleanupDragRef.current?.();

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const hasLeft = handle === "tl" || handle === "ml" || handle === "bl";
    const hasRight = handle === "tr" || handle === "mr" || handle === "br";
    const hasTop = handle === "tl" || handle === "tm" || handle === "tr";
    const hasBottom = handle === "bl" || handle === "bm" || handle === "br";
    const hasHoriz = hasLeft || hasRight;
    const hasVert = hasTop || hasBottom;

    let lastX = startOffsetX;
    let lastY = startOffsetY;
    let lastW = startW;
    let lastH = startH;

    setResizingIdx(idx);
    onDragStart?.();

    const handleMove = (moveEv: PointerEvent) => {
      const dx = (moveEv.clientX - startClientX) / zoom;
      const dy = (moveEv.clientY - startClientY) / zoom;

      let nextW: number;
      let nextH: number;

      if (hasHoriz && hasVert) {
        const rawW = hasLeft ? startW - dx : startW + dx;
        const rawH = hasTop ? startH - dy : startH + dy;
        if (Math.abs(rawW - startW) >= Math.abs((rawH - startH) * aspect)) {
          nextW = Math.max(1, Math.round(rawW));
          nextH = Math.max(1, Math.round(nextW / aspect));
        } else {
          nextH = Math.max(1, Math.round(rawH));
          nextW = Math.max(1, Math.round(nextH * aspect));
        }
      } else if (hasHoriz) {
        const rawW = hasLeft ? startW - dx : startW + dx;
        nextW = Math.max(1, Math.round(rawW));
        nextH = Math.max(1, Math.round(nextW / aspect));
      } else {
        const rawH = hasTop ? startH - dy : startH + dy;
        nextH = Math.max(1, Math.round(rawH));
        nextW = Math.max(1, Math.round(nextH * aspect));
      }

      lastW = nextW;
      lastH = nextH;
      lastX = hasLeft ? Math.round(startOffsetX + startW - nextW) : startOffsetX;
      lastY = hasTop ? Math.round(startOffsetY + startH - nextH) : startOffsetY;

      onResizeOverlay(idx, lastX, lastY, lastW, lastH, false);
    };

    const finish = () => {
      cleanupDragRef.current = null;
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      setSnapGuide(null);
      setResizingIdx(null);
      onResizeOverlay(idx, lastX, lastY, lastW, lastH, false);
      onDragEnd?.();
    };

    cleanupDragRef.current = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      setSnapGuide(null);
      setResizingIdx(null);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };

  const handleSize = 8 / zoom;
  const handleHalf = handleSize / 2;

  return (
    <g
      ref={overlayHost}
      data-overlay="true"
      data-custom-overlay-layer="true"
      strokeWidth={1.5 / zoom}
      className="select-none"
    >
      {snapGuide?.guideX !== null && snapGuide?.guideX !== undefined && (
        <line
          x1={host.bounds.x + snapGuide.guideX}
          y1={host.bounds.y}
          x2={host.bounds.x + snapGuide.guideX}
          y2={host.bounds.y + host.bounds.height}
          stroke={CANVAS_COMPONENT}
          strokeDasharray={dash}
          pointerEvents="none"
          opacity={0.75}
        />
      )}
      {snapGuide?.guideY !== null && snapGuide?.guideY !== undefined && (
        <line
          x1={host.bounds.x}
          y1={host.bounds.y + snapGuide.guideY}
          x2={host.bounds.x + host.bounds.width}
          y2={host.bounds.y + snapGuide.guideY}
          stroke={CANVAS_COMPONENT}
          strokeDasharray={dash}
          pointerEvents="none"
          opacity={0.75}
        />
      )}
      {items.map(({ idx, target, offsetX, offsetY, ow, oh, aspect, name }) => {
        const ox = host.bounds.x + offsetX;
        const oy = host.bounds.y + offsetY;
        const canResize = Boolean(onResizeOverlay);
        const label =
          resizingIdx === idx
            ? `${name} · ${Math.round(ow)} × ${Math.round(oh)}`
            : `${name} · ${Math.round(offsetX)}, ${Math.round(offsetY)}`;
        const pillW = Math.max(44 / zoom, (label.length * 6.4) / zoom + pillPadX * 2);
        const handles: { type: OverlayResizeHandle; hx: number; hy: number; cursor: string }[] = canResize
          ? [
              { type: "tl", hx: ox, hy: oy, cursor: "nwse-resize" },
              { type: "tr", hx: ox + ow, hy: oy, cursor: "nesw-resize" },
              { type: "br", hx: ox + ow, hy: oy + oh, cursor: "nwse-resize" },
              { type: "bl", hx: ox, hy: oy + oh, cursor: "nesw-resize" },
              { type: "tm", hx: ox + ow / 2, hy: oy, cursor: "ns-resize" },
              { type: "mr", hx: ox + ow, hy: oy + oh / 2, cursor: "ew-resize" },
              { type: "bm", hx: ox + ow / 2, hy: oy + oh, cursor: "ns-resize" },
              { type: "ml", hx: ox, hy: oy + oh / 2, cursor: "ew-resize" }
            ]
          : [];

        return (
          <Fragment key={`${source.id}_ov_${target.id}_${idx}`}>
            <rect
              data-custom-overlay-ghost={idx}
              x={ox}
              y={oy}
              width={ow}
              height={oh}
              fill={withAlpha(CANVAS_COMPONENT, 0.12)}
              stroke={CANVAS_COMPONENT}
              strokeDasharray={dash}
              style={{ cursor: onUpdateOffset ? "move" : "default" }}
              className="pointer-events-auto"
              onMouseDown={(e: MouseEvent) => e.stopPropagation()}
              onClick={(e: MouseEvent) => e.stopPropagation()}
              onPointerDown={(e: PointerEvent) => startDrag(e, idx, offsetX, offsetY, ow, oh)}
            />
            {handles.map(({ type, hx, hy, cursor }) => (
              <rect
                key={`ov_resize_${type}`}
                data-custom-overlay-resize-handle={type}
                x={hx - handleHalf}
                y={hy - handleHalf}
                width={handleSize}
                height={handleSize}
                fill={CANVAS_ON_SELECT}
                stroke={CANVAS_COMPONENT}
                rx={1 / zoom}
                ry={1 / zoom}
                style={{ cursor }}
                className="pointer-events-auto"
                onMouseDown={(e: MouseEvent) => e.stopPropagation()}
                onClick={(e: MouseEvent) => e.stopPropagation()}
                onPointerDown={(e: PointerEvent) => startResize(e, idx, type, offsetX, offsetY, ow, oh, aspect)}
              />
            ))}
            <rect
              x={ox}
              y={oy - pillH - pillGap}
              width={pillW}
              height={pillH}
              rx={4 / zoom}
              fill={CANVAS_COMPONENT}
              pointerEvents="none"
            />
            <text
              x={ox + pillPadX}
              y={oy - pillGap - pillH / 2}
              dominantBaseline="central"
              fill={CANVAS_ON_SELECT}
              fontSize={pillFontSize}
              fontFamily={CANVAS_CHROME_TEXT}
              fontWeight={500}
              pointerEvents="none"
            >
              {label}
            </text>
          </Fragment>
        );
      })}
    </g>
  );
}
