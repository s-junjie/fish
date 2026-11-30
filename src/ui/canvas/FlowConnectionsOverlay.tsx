import { Fragment } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import { useRefEffect } from "../hooks/lifecycle";
import { getActivePage } from "../../core/dsl/document-ops";
import type { DesignDocument, DesignElement, InteractionTrigger } from "../../core/dsl/types";
import { transformBoundsToAABB, type Rect } from "../../core/geometry/bounds";
import { elementAABB } from "../../core/geometry/element-bounds";
import { childrenOf } from "../../core/geometry/tree-query";
import { worldMatrixOf } from "../../core/interactions/component-swap";
import {
  collectFlowEdges,
  flowPathData,
  flowPointAt,
  routeFlow,
  type FlowEdge,
  type FlowEdgeAction,
  type FlowRoute
} from "../../core/prototype/flow";
import { overlayFrames, overlayOnlyFrameIds } from "../../core/presentation/frames";
import { hostFrameForElement } from "../../core/prototype/overlay-layout";
import { t } from "../../i18n";
import { CANVAS_COMPONENT, CANVAS_ON_SELECT, CANVAS_SELECT, withAlpha } from "./canvas-colors";
import { CANVAS_CHROME_TEXT } from "./canvas-text";

const EDGE_COLOR: Record<FlowEdgeAction, string> = {
  navigate: CANVAS_SELECT,
  "open-overlay": CANVAS_COMPONENT,
  "swap-overlay": CANVAS_COMPONENT,
  "scroll-to": CANVAS_SELECT,
  back: CANVAS_SELECT
};

const CONNECT_LABEL_WIDTH = 11;
const BADGE_SIZE = 22;

interface FlowTarget {
  id: string;
  box: Rect;
  action: "navigate" | "open-overlay";
}

interface FlowConnectionsOverlayProps {
  doc: DesignDocument;
  zoom: number;
  pan: { x: number; y: number };
  containerRef: { current: HTMLDivElement | null };
  selection: DesignElement[];
  connectSource?: DesignElement | null;
  onConnect?: (targetFrameId: string, action: "navigate" | "open-overlay") => void;
  onSelectEdge?: (sourceId: string, index: number) => void;
}

interface DragState {
  point: { x: number; y: number };
  target: FlowTarget | null;
}

function arrowPoints(route: FlowRoute, zoom: number): string {
  const angle = Math.atan2(route.y2 - route.cy2, route.x2 - route.cx2);
  const length = 10 / zoom;
  const half = 4.8 / zoom;
  const backX = route.x2 - Math.cos(angle) * length;
  const backY = route.y2 - Math.sin(angle) * length;
  const nx = -Math.sin(angle);
  const ny = Math.cos(angle);
  return `${route.x2},${route.y2} ${backX + nx * half},${backY + ny * half} ${backX - nx * half},${backY - ny * half}`;
}

function backBadgeBox(from: Rect, zoom: number): Rect {
  const size = BADGE_SIZE / zoom;
  return {
    x: from.x + from.width + 22 / zoom,
    y: from.y + from.height / 2 - size - 16 / zoom,
    width: size,
    height: size
  };
}

function backGlyphPath(zoom: number): string {
  const u = 1 / zoom;
  return [
    `M ${4 * u} ${3.25 * u} V ${-0.75 * u} H ${-3 * u}`,
    `M ${-1 * u} ${-3.25 * u} L ${-4 * u} ${-0.75 * u} L ${-1 * u} ${1.75 * u}`
  ].join(" ");
}

const TRIGGER_LABEL: Partial<Record<InteractionTrigger, string>> = {
  drag: "Drag",
  hover: "Hover",
  press: "Press",
  delay: "Delay",
  "mouse-enter": "Enter",
  "mouse-leave": "Leave",
  "mouse-down": "Down",
  "mouse-up": "Up"
};

function FlowEdgeShape({
  edge,
  zoom,
  dash,
  hovered,
  onHover,
  onSelect
}: {
  edge: FlowEdge;
  zoom: number;
  dash: string;
  hovered: boolean;
  onHover: (hovered: boolean) => void;
  onSelect?: () => void;
}) {
  const target = edge.to ?? backBadgeBox(edge.from, zoom);
  const badge = edge.action === "back" ? target : null;
  const route = routeFlow(edge.from, target);
  const color = EDGE_COLOR[edge.action];
  const dashed = edge.action !== "navigate";
  const label = badge ? "" : (TRIGGER_LABEL[edge.trigger] ?? "");
  const labelPoint = label ? flowPointAt(route, 0.5) : null;
  const labelH = 15 / zoom;
  const labelW = label ? Math.max(labelH, (label.length * 6.2 + 12) / zoom) : 0;

  return (
    <Fragment>
      <path
        d={flowPathData(route)}
        fill="none"
        stroke={color}
        strokeWidth={hovered ? 2.5 / zoom : undefined}
        strokeDasharray={dashed ? dash : undefined}
        strokeLinecap="round"
        opacity={hovered ? 1 : 0.9}
      />
      {badge ? (
        <g
          transform={`translate(${badge.x + badge.width / 2}, ${badge.y + badge.height / 2})`}
          pointerEvents="auto"
          onMouseDown={(e: MouseEvent) => e.stopPropagation()}
          onClick={(e: MouseEvent) => {
            e.stopPropagation();
            onSelect?.();
          }}
          onPointerEnter={() => onHover(true)}
          onPointerLeave={() => onHover(false)}
        >
          <rect
            x={-badge.width / 2}
            y={-badge.height / 2}
            width={badge.width}
            height={badge.height}
            rx={5 / zoom}
            fill={color}
            opacity={hovered ? 1 : 0.95}
          />
          <path
            d={backGlyphPath(zoom)}
            fill="none"
            stroke={CANVAS_ON_SELECT}
            strokeWidth={1.6 / zoom}
            strokeLinecap="round"
            strokeLinejoin="round"
            pointerEvents="none"
          />
        </g>
      ) : (
        <polygon points={arrowPoints(route, zoom)} fill={color} opacity={0.95} />
      )}
      <circle cx={route.x1} cy={route.y1} r={2.5 / zoom} fill={color} />
      {labelPoint && (
        <g transform={`translate(${labelPoint.x}, ${labelPoint.y})`} pointerEvents="none">
          <rect
            x={-labelW / 2}
            y={-labelH / 2}
            width={labelW}
            height={labelH}
            rx={labelH / 2}
            fill={color}
          />
          <text
            textAnchor="middle"
            dominantBaseline="central"
            fill={CANVAS_ON_SELECT}
            fontSize={9.5 / zoom}
            fontFamily={CANVAS_CHROME_TEXT}
            fontWeight={600}
          >
            {label.toUpperCase()}
          </text>
        </g>
      )}
    </Fragment>
  );
}

export function FlowConnectionsOverlay({
  doc,
  zoom,
  pan,
  containerRef,
  selection,
  connectSource = null,
  onConnect,
  onSelectEdge
}: FlowConnectionsOverlayProps) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const [nubHovered, setNubHovered] = useState(false);
  const [hoveredEdgeKey, setHoveredEdgeKey] = useState<string | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  const connectionsHost = useRefEffect<SVGGElement>(() => () => cleanupRef.current?.());

  const selectedIds = useMemo(() => {
    if (selection.length === 0) return null;
    const ids = new Set<string>();
    const walk = (el: DesignElement) => {
      ids.add(el.id);
      for (const child of childrenOf(el)) walk(child);
    };
    for (const el of selection) walk(el);
    return ids;
  }, [selection]);

  const edges = useMemo(() => collectFlowEdges(doc, selectedIds), [doc, selectedIds]);

  const targets = useMemo<FlowTarget[]>(() => {
    const page = getActivePage(doc);
    const roots = page.children ?? [];
    const overlayOnly = overlayOnlyFrameIds(roots, page.startFrameId, doc);
    return overlayFrames(roots).map((frame) => ({
      id: frame.id,
      box: frame.bounds,
      action: overlayOnly.has(frame.id) ? "open-overlay" : "navigate"
    }));
  }, [doc]);

  const hostId = useMemo(
    () => (connectSource ? hostFrameForElement(doc, connectSource.id)?.id ?? null : null),
    [doc, connectSource]
  );

  const sourceBox = useMemo(
    () =>
      connectSource
        ? transformBoundsToAABB(elementAABB(connectSource), worldMatrixOf(doc, connectSource))
        : null,
    [doc, connectSource]
  );

  const dash = `${5 / zoom} ${3.5 / zoom}`;
  const nubX = sourceBox ? sourceBox.x + sourceBox.width + CONNECT_LABEL_WIDTH / zoom : 0;
  const nubY = sourceBox ? sourceBox.y + sourceBox.height / 2 : 0;

  const toWorldPoint = (e: PointerEvent) => {
    const container = containerRef.current;
    if (!container) return { x: 0, y: 0 };
    const rect = container.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left - pan.x) / zoom,
      y: (e.clientY - rect.top - pan.y) / zoom
    };
  };

  const hitTarget = (point: { x: number; y: number }): FlowTarget | null => {
    for (let i = targets.length - 1; i >= 0; i -= 1) {
      const target = targets[i];
      if (target.id === hostId) continue;
      const { box } = target;
      if (
        point.x >= box.x &&
        point.x <= box.x + box.width &&
        point.y >= box.y &&
        point.y <= box.y + box.height
      ) {
        return target;
      }
    }
    return null;
  };

  const startConnect = (e: PointerEvent) => {
    if (e.button !== 0 || !onConnect) return;
    e.stopPropagation();
    e.preventDefault();
    cleanupRef.current?.();

    const point = toWorldPoint(e);
    setDrag({ point, target: hitTarget(point) });

    const swallowNextClick = () => {
      const swallow = (ev: MouseEvent) => {
        ev.stopPropagation();
        ev.preventDefault();
        window.removeEventListener("click", swallow, true);
      };
      window.addEventListener("click", swallow, true);
      window.setTimeout(() => window.removeEventListener("click", swallow, true), 300);
    };

    const teardown = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
      cleanupRef.current = null;
    };

    const onMove = (ev: PointerEvent) => {
      const next = toWorldPoint(ev);
      setDrag({ point: next, target: hitTarget(next) });
    };

    const onUp = (ev: PointerEvent) => {
      const target = hitTarget(toWorldPoint(ev));
      teardown();
      setDrag(null);
      swallowNextClick();
      if (target) onConnect(target.id, target.action);
    };

    const onCancel = () => {
      teardown();
      setDrag(null);
      swallowNextClick();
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

  const preview = drag
    ? {
        color: drag.target ? EDGE_COLOR[drag.target.action] : CANVAS_SELECT,
        route: routeFlow(
          { x: nubX, y: nubY, width: 0, height: 0 },
          { x: drag.point.x, y: drag.point.y, width: 0, height: 0 }
        )
      }
    : null;

  return (
    <g
      ref={connectionsHost}
      data-flow-connections="true"
      className="select-none"
      pointerEvents="none"
      strokeWidth={1.5 / zoom}
    >
      {edges.map((edge) => (
        <FlowEdgeShape
          key={edge.key}
          edge={edge}
          zoom={zoom}
          dash={dash}
          hovered={hoveredEdgeKey === edge.key}
          onHover={(on) => setHoveredEdgeKey(on ? edge.key : hoveredEdgeKey === edge.key ? null : hoveredEdgeKey)}
          onSelect={onSelectEdge ? () => onSelectEdge(edge.sourceId, edge.index) : undefined}
        />
      ))}
      {edges.length > 0 && (
        <g strokeWidth={11 / zoom} fill="none" stroke="transparent" pointerEvents="stroke">
          {edges.map((edge) => {
            const target = edge.to ?? backBadgeBox(edge.from, zoom);
            const route = routeFlow(edge.from, target);
            return (
              <path
                key={`hit_${edge.key}`}
                data-flow-edge-hit={edge.key}
                d={flowPathData(route)}
                onMouseDown={(e: MouseEvent) => e.stopPropagation()}
                onClick={(e: MouseEvent) => {
                  e.stopPropagation();
                  onSelectEdge?.(edge.sourceId, edge.index);
                }}
                onPointerEnter={() => setHoveredEdgeKey(edge.key)}
                onPointerLeave={() => setHoveredEdgeKey((prev) => (prev === edge.key ? null : prev))}
              />
            );
          })}
        </g>
      )}

      {drag && preview && (
        <Fragment>
          {drag.target && (
            <rect
              x={drag.target.box.x}
              y={drag.target.box.y}
              width={drag.target.box.width}
              height={drag.target.box.height}
              rx={2 / zoom}
              fill={withAlpha(preview.color, 0.1)}
              stroke={preview.color}
              strokeWidth={2 / zoom}
              strokeDasharray={dash}
            />
          )}
          <path
            d={flowPathData(preview.route)}
            fill="none"
            stroke={preview.color}
            strokeDasharray={dash}
            strokeLinecap="round"
          />
          <polygon points={arrowPoints(preview.route, zoom)} fill={preview.color} />
        </Fragment>
      )}

      {sourceBox && connectSource && onConnect && (
        <g
          data-flow-connect={connectSource.id}
          transform={`translate(${nubX}, ${nubY})`}
          onMouseDown={(e: MouseEvent) => e.stopPropagation()}
          onClick={(e: MouseEvent) => e.stopPropagation()}
          onPointerDown={startConnect}
        >
          <title>{t("prototype.connect")}</title>
          <circle
            r={12 / zoom}
            fill="transparent"
            pointerEvents="auto"
            onPointerEnter={() => setNubHovered(true)}
            onPointerLeave={() => setNubHovered(false)}
          />
          <g transform={nubHovered ? "scale(1.28)" : undefined} pointerEvents="none">
            <circle
              r={5.5 / zoom}
              fill={CANVAS_SELECT}
              stroke={CANVAS_ON_SELECT}
              strokeWidth={1 / zoom}
            />
            <path
              d={`M ${-2.5 / zoom} 0 H ${2.5 / zoom} M 0 ${-2.5 / zoom} V ${2.5 / zoom}`}
              stroke={CANVAS_ON_SELECT}
              strokeLinecap="round"
            />
          </g>
        </g>
      )}
    </g>
  );
}
