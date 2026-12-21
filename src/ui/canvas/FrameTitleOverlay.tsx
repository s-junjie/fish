import { useRef, useState } from "preact/hooks";
import { useRefEffect } from "../hooks/lifecycle";
import { getActivePage } from "../../core/dsl/document-ops";
import { DesignElement } from "../../core/dsl/types";
import { isSlideHost } from "../../core/dsl/slide";
import { measureText } from "../../core/geometry/text-measure";
import { isSectionElement } from "../../core/geometry/tree-query";
import type { Rect } from "../../core/geometry/bounds";
import { overlayFrames } from "../../core/presentation/frames";
import { t } from "../../i18n";
import { ComponentMark, VariantSetMark } from "../ComponentMark";
import {
  CANVAS_COMPONENT,
  CANVAS_GUIDE,
  CANVAS_ON_SELECT,
  CANVAS_SECTION_INK,
  CANVAS_SECTION_LABEL,
  CANVAS_SECTION_LABEL_RING,
  CANVAS_SELECT
} from "./canvas-colors";
import { CANVAS_CHROME_TEXT } from "./canvas-text";
import { SECTION_LABEL_PAD, titleLabelWidth } from "./frame-titles";
import type { NodeRenderContext } from "./NodeRenderContext";

const TAG_FONT_SIZE = 10;
const TAG_HEIGHT = 16;
const TAG_RADIUS = 3;
const TAG_RIGHT = -6;
const TAG_TOP = -18;
const TAG_PAD_LEFT = 5;
const TAG_PAD_RIGHT = 6;
const TAG_ICON_WIDTH = 6;
const TAG_ICON_GAP = 4;
const SKIP_ICON_SIZE = 16;
const SKIP_ICON_GAP = 5;

interface StartDropTarget {
  id: string;
  box: Rect;
}

interface StartDragState {
  sourceId: string;
  dx: number;
  dy: number;
  target: StartDropTarget | null;
}

interface ScreenTarget extends StartDropTarget {
  rect: DOMRect;
}

function startTagWidth(label: string): number {
  const textWidth = measureText(
    label,
    {
      fontFamily: CANVAS_CHROME_TEXT,
      fontSize: TAG_FONT_SIZE,
      fontWeight: 500,
      lineHeight: TAG_FONT_SIZE,
      letterSpacing: 0
    },
    Infinity
  ).width;
  return TAG_PAD_LEFT + TAG_ICON_WIDTH + TAG_ICON_GAP + textWidth + TAG_PAD_RIGHT;
}

function FlowStartTag({
  id,
  label,
  drag,
  onMouseDown
}: {
  id: string;
  label: string;
  drag: StartDragState | null;
  onMouseDown: (e: MouseEvent) => void;
}) {
  const width = startTagWidth(label);
  const x = TAG_RIGHT - width + (drag?.dx ?? 0);
  const y = TAG_TOP + (drag?.dy ?? 0);
  return (
    <g
      data-frame-start-tag={id}
      transform={`translate(${x}, ${y})`}
      className="select-none cursor-grab"
      pointerEvents={drag ? "none" : "auto"}
      role="button"
      aria-label={t("prototype.startFrame")}
      onMouseDown={onMouseDown}
    >
      <rect width={width} height={TAG_HEIGHT} rx={TAG_RADIUS} fill={CANVAS_SELECT} />
      <path
        d={`M ${TAG_PAD_LEFT + 0.5} 4 L ${TAG_PAD_LEFT + 0.5} 12 L ${TAG_PAD_LEFT + TAG_ICON_WIDTH} 8 Z`}
        fill={CANVAS_ON_SELECT}
        pointerEvents="none"
      />
      <text
        x={TAG_PAD_LEFT + TAG_ICON_WIDTH + TAG_ICON_GAP}
        y={11.5}
        fontSize={TAG_FONT_SIZE}
        fontWeight={500}
        fill={CANVAS_ON_SELECT}
        fontFamily={CANVAS_CHROME_TEXT}
        pointerEvents="none"
      >
        {label}
      </text>
    </g>
  );
}

function SkippedTag({
  id,
  x,
  ink,
  onMouseDown
}: {
  id: string;
  x: number;
  ink: string;
  onMouseDown: (e: MouseEvent) => void;
}) {
  const label = t("slide.skipped");
  return (
    <g
      data-frame-skip-tag={id}
      transform={`translate(${x}, ${TAG_TOP})`}
      className="select-none cursor-default"
      pointerEvents="auto"
      role="img"
      aria-label={label}
      onMouseDown={onMouseDown}
    >
      <title>{label}</title>
      <rect width={SKIP_ICON_SIZE} height={TAG_HEIGHT} fill="none" pointerEvents="all" />
      <g
        fill="none"
        stroke={ink}
        strokeWidth={1.2}
        strokeLinecap="round"
        strokeLinejoin="round"
        pointerEvents="none"
      >
        <path d="M2 8c1.6-2.6 3.6-4 6-4s4.4 1.4 6 4c-1.6 2.6-3.6 4-6 4s-4.4-1.4-6-4Z" />
        <path d="M3.2 12.2 12.8 3.8" />
      </g>
    </g>
  );
}

const LABEL_HEIGHT = 20;
const LABEL_RADIUS = 5;
const LABEL_GAP = 6;
const LABEL_BASELINE = LABEL_HEIGHT - 6;

export function FrameTitleOverlay({
  items,
  titles,
  ctx
}: {
  items: readonly DesignElement[];
  titles: ReadonlyMap<string, string>;
  ctx: NodeRenderContext;
}) {
  const startFrameId = getActivePage(ctx.docRef.current).startFrameId;
  const [startDrag, setStartDrag] = useState<StartDragState | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const titlesHostRef = useRef<SVGGElement | null>(null);

  const titlesHost = useRefEffect<SVGGElement>((el) => {
    titlesHostRef.current = el;
    return () => {
      if (titlesHostRef.current === el) titlesHostRef.current = null;
      cleanupRef.current?.();
    };
  });

  const beginStartDrag = (e: MouseEvent, el: DesignElement) => {
    if (e.button !== 0 || !ctx.onSetStartFrame) return;
    e.stopPropagation();
    e.preventDefault();
    cleanupRef.current?.();

    const titlesNode = titlesHostRef.current;
    const stageNode = titlesNode?.closest?.("[data-stage-transform]") as SVGGElement | null;
    const ctm = typeof stageNode?.getScreenCTM === "function" ? stageNode.getScreenCTM() : null;

    const targets: ScreenTarget[] = overlayFrames(getActivePage(ctx.docRef.current).children)
      .map((frame) => {
        const node = document.querySelector(`[data-element-id="${CSS.escape(frame.id)}"]`);
        if (node) {
          return { id: frame.id, box: frame.bounds, rect: node.getBoundingClientRect() };
        }
        if (ctm) {
          const b = frame.bounds;
          const left = ctm.a * b.x + ctm.e;
          const top = ctm.d * b.y + ctm.f;
          const width = b.width * ctm.a;
          const height = b.height * ctm.d;
          const rect =
            typeof DOMRect !== "undefined"
              ? new DOMRect(left, top, width, height)
              : ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}) } as DOMRect);
          return { id: frame.id, box: b, rect };
        }
        return null;
      })
      .filter((target): target is ScreenTarget => target !== null);

    const hitTarget = (x: number, y: number): ScreenTarget | null => {
      for (let i = targets.length - 1; i >= 0; i -= 1) {
        const { rect } = targets[i];
        if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
          return targets[i];
        }
      }
      return null;
    };

    const startX = e.clientX;
    const startY = e.clientY;
    const targetAtStart = hitTarget(startX, startY);
    setStartDrag({
      sourceId: el.id,
      dx: 0,
      dy: 0,
      target: targetAtStart ? { id: targetAtStart.id, box: targetAtStart.box } : null
    });

    const teardown = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
      cleanupRef.current = null;
    };

    const onMove = (ev: PointerEvent) => {
      const target = hitTarget(ev.clientX, ev.clientY);
      setStartDrag({
        sourceId: el.id,
        dx: ev.clientX - startX,
        dy: ev.clientY - startY,
        target: target ? { id: target.id, box: target.box } : null
      });
    };

    const onUp = (ev: PointerEvent) => {
      const target = hitTarget(ev.clientX, ev.clientY);
      teardown();
      setStartDrag(null);
      if (target) ctx.onSetStartFrame?.(target.id);
    };

    const onCancel = () => {
      teardown();
      setStartDrag(null);
    };

    const onKey = (ev: KeyboardEvent) => {
      if (ev.isComposing || (ev as any).keyCode === 229) return;
      if (ev.key === "Escape") onCancel();
    };

    cleanupRef.current = teardown;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
  };

  return (
    <g ref={titlesHost}>
      {items.map((el) => {
        const titleText = titles.get(el.id);
        if (titleText === undefined) return null;
        const drag = startDrag?.sourceId === el.id ? startDrag : null;
        const section = isSectionElement(el);
        const selected = ctx.selectedIds.has(el.id);
        const label = el.type === "instance" ? `◇ ${titleText}` : titleText;
        const startTagged = ctx.startFrameTag === true && startFrameId === el.id;
        const startLabel = startTagged ? t("prototype.startBadge") : "";
        const skipped = ctx.skipFrameTag === true && (isSlideHost(el) || section) && (el as { slide?: { skip?: boolean } }).slide?.skip === true;
        return (
          <g
            key={`title_${el.id}`}
            data-chrome-counter="true"
            data-locked={el.locked ? "true" : undefined}
            style={{ "--tx": `${el.x}px`, "--ty": `${el.y}px` }}
          >
            {el.type === "component" && (
              <ComponentMark size={11} className="text-component" x={0} y={-15} />
            )}
            {el.type === "componentSet" && (
              <VariantSetMark size={11} className="text-component" x={0} y={-15} />
            )}
            {section && (
              <rect
                data-section-label="true"
                x={0}
                y={-(LABEL_HEIGHT + LABEL_GAP)}
                width={titleLabelWidth(label) + SECTION_LABEL_PAD * 2}
                height={LABEL_HEIGHT}
                rx={LABEL_RADIUS}
                fill={selected ? CANVAS_SELECT : CANVAS_SECTION_LABEL}
                stroke={selected ? undefined : CANVAS_SECTION_LABEL_RING}
                strokeWidth={1}
                className="pointer-events-auto cursor-default"
                onMouseDown={(e) => ctx.onElementMouseDown(e, el)}
                onDblClick={(e) => e.stopPropagation()}
              />
            )}
            <text
              data-frame-title={el.type === "componentSet" ? undefined : "true"}
              data-section-title={section ? "true" : undefined}
              data-component-set-title={el.type === "componentSet" ? "true" : undefined}
              data-component-set={el.type === "componentSet" ? el.id : undefined}
              x={section ? SECTION_LABEL_PAD : el.type === "component" || el.type === "componentSet" ? 14 : 0}
              y={section ? -(LABEL_GAP + LABEL_HEIGHT) + LABEL_BASELINE : -6}
              fontSize={11}
              fill={section ? (selected ? CANVAS_ON_SELECT : CANVAS_SECTION_INK) : titleColor(el, ctx)}
              fontFamily={CANVAS_CHROME_TEXT}
              fontWeight={400}
              className="select-none pointer-events-auto cursor-default"
              onMouseDown={(e) => ctx.onElementMouseDown(e, el)}
              onDblClick={(e) => e.stopPropagation()}
            >
              {label}
            </text>
            {startTagged && (
              <FlowStartTag
                id={el.id}
                label={startLabel}
                drag={drag}
                onMouseDown={(e) => beginStartDrag(e, el)}
              />
            )}
            {skipped && (
              <SkippedTag
                id={el.id}
                x={TAG_RIGHT - SKIP_ICON_SIZE - (startTagged ? startTagWidth(startLabel) + SKIP_ICON_GAP : 0)}
                ink={titleColor(el, ctx)}
                onMouseDown={(e) => ctx.onElementMouseDown(e, el)}
              />
            )}
          </g>
        );
      })}
      {startDrag?.target && (
        <rect
          data-overlay="true"
          data-flow-start-drop-target={startDrag.target.id}
          x={startDrag.target.box.x}
          y={startDrag.target.box.y}
          width={startDrag.target.box.width}
          height={startDrag.target.box.height}
          fill="none"
          stroke={CANVAS_SELECT}
          pointerEvents="none"
        />
      )}
    </g>
  );
}

function titleColor(el: DesignElement, ctx: NodeRenderContext): string {
  if (el.type === "component" || el.type === "instance") return CANVAS_COMPONENT;
  if (el.type === "componentSet") {
    return ctx.dragOverFrameId === el.id ? CANVAS_SELECT : CANVAS_COMPONENT;
  }
  return ctx.selectedIds.has(el.id) ? CANVAS_SELECT : CANVAS_GUIDE;
}
