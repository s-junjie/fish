import { Fragment } from "preact";
import type { VectorNetwork, VectorPt } from "../../../core/dsl/types";
import type { VectorEditTool } from "../../../core/tools";
import { networkSegmentsToLoopPathData, round2, segmentCubic } from "../../../core/geometry/vector-network";
import {
  CANVAS_COMPONENT,
  CANVAS_CORAL,
  CANVAS_ON_SELECT,
  CANVAS_PREVIEW,
  CANVAS_SELECT,
  withAlpha
} from "../canvas-colors";
import type { BucketHoverTarget } from "./VectorBucketController";
import type { SnapGuide } from "./vector-snap";

export interface VectorOverlayChromeProps {
  network: VectorNetwork;
  zoom: number;
  vectorTool: VectorEditTool;
  activeVertexId: number | null;
  activeOutTangent: VectorPt | null;
  selectedVertexIds: Set<number>;
  selectedSegmentIds: Set<number>;
  selectedRegionIdxs?: Set<number>;
  hoveredVertexId: number | null;
  hoveredSegHit: { segIdx: number; point: VectorPt } | null;
  snapVertexId: number | null;
  snapGuides?: SnapGuide[];
  bucketHover?: BucketHoverTarget | null;
  rubberBandTarget: VectorPt | null;
  altPressed: boolean;
  isDragging: boolean;
  onVertexPointerDown: (e: any, vIdx: number) => void;
  onSegmentPointerDown: (e: any, segIdx: number) => void;
  onRegionPointerDown?: (e: any, regionIdx: number) => void;
  onHandlePointerDown: (e: any, segIdx: number, end: "start" | "end") => void;
}

function segPathD(net: VectorNetwork, segIdx: number): string {
  const c = segmentCubic(net, segIdx, false);
  if (!c) return "";
  const m = `M ${round2(c.p0.x)} ${round2(c.p0.y)}`;
  if (c.isLine) return `${m} L ${round2(c.p1.x)} ${round2(c.p1.y)}`;
  return `${m} C ${round2(c.c1.x)} ${round2(c.c1.y)} ${round2(c.c2.x)} ${round2(c.c2.y)} ${round2(c.p1.x)} ${round2(c.p1.y)}`;
}

export function VectorOverlayChrome({
  network,
  zoom,
  vectorTool,
  activeVertexId,
  activeOutTangent,
  selectedVertexIds,
  selectedSegmentIds,
  selectedRegionIdxs,
  hoveredVertexId,
  hoveredSegHit,
  snapVertexId,
  snapGuides,
  bucketHover,
  rubberBandTarget,
  altPressed,
  isDragging,
  onVertexPointerDown,
  onSegmentPointerDown,
  onRegionPointerDown,
  onHandlePointerDown
}: VectorOverlayChromeProps) {
  const strokeW = 1 / zoom;
  const anchorR = 3.5 / zoom;
  const controlR = 3 / zoom;
  const hitR = 8 / zoom;

  const visibleHandles = new Set<number>(selectedVertexIds);
  if (hoveredVertexId !== null) visibleHandles.add(hoveredVertexId);
  if (activeVertexId !== null) visibleHandles.add(activeVertexId);

  let rubberD = "";
  if (
    vectorTool === "pen" &&
    activeVertexId !== null &&
    rubberBandTarget &&
    !isDragging &&
    network.vertices[activeVertexId]
  ) {
    const startPt = network.vertices[activeVertexId];
    const target = snapVertexId !== null && network.vertices[snapVertexId] ? network.vertices[snapVertexId] : rubberBandTarget;
    if (activeOutTangent && (activeOutTangent.x !== 0 || activeOutTangent.y !== 0)) {
      const c1x = round2(startPt.x + activeOutTangent.x);
      const c1y = round2(startPt.y + activeOutTangent.y);
      rubberD = `M ${round2(startPt.x)} ${round2(startPt.y)} C ${c1x} ${c1y} ${round2(target.x)} ${round2(target.y)} ${round2(target.x)} ${round2(target.y)}`;
    } else {
      rubberD = `M ${round2(startPt.x)} ${round2(startPt.y)} L ${round2(target.x)} ${round2(target.y)}`;
    }
  }

  return (
    <g strokeWidth={strokeW}>
      {vectorTool === "move" &&
        network.regions?.map((region, rIdx) => {
          const d = networkSegmentsToLoopPathData(network, region.loops);
          if (!d) return null;
          const isRegSelected = selectedRegionIdxs?.has(rIdx) ?? false;
          return (
            <path
              key={`reg_${rIdx}`}
              data-region-index={rIdx}
              d={d}
              fillRule={region.windingRule ?? "nonzero"}
              fill={isRegSelected ? withAlpha(CANVAS_SELECT, 0.14) : "transparent"}
              stroke={isRegSelected ? CANVAS_SELECT : "none"}
              strokeWidth={isRegSelected ? strokeW * 1.4 : 0}
              pointerEvents="fill"
              onPointerDown={(e) => onRegionPointerDown?.(e, rIdx)}
            />
          );
        })}

      {vectorTool === "bucket" && bucketHover && (
        <path
          key="bucket_hover"
          data-bucket-hover={bucketHover.filled ? "filled" : "empty"}
          d={bucketHover.d}
          fillRule="evenodd"
          fill={withAlpha(bucketHover.filled ? CANVAS_CORAL : CANVAS_SELECT, 0.22)}
          stroke={bucketHover.filled ? CANVAS_CORAL : CANVAS_SELECT}
          strokeWidth={strokeW * 1.5}
          pointerEvents="none"
        />
      )}

      {network.segments.map((_, segIdx) => {
        const d = segPathD(network, segIdx);
        if (!d) return null;
        const isSegSelected = selectedSegmentIds.has(segIdx);
        const isDoomed = altPressed && vectorTool === "pen" && hoveredSegHit?.segIdx === segIdx && snapVertexId === null;
        const isBendHovered = vectorTool === "bend" && hoveredSegHit?.segIdx === segIdx && hoveredVertexId === null;
        return (
          <Fragment key={`seg_${segIdx}`}>
            <path
              d={d}
              fill="none"
              stroke={isDoomed ? CANVAS_CORAL : isBendHovered || isSegSelected ? CANVAS_COMPONENT : CANVAS_SELECT}
              strokeWidth={isBendHovered || isSegSelected ? strokeW * 2.2 : strokeW * 1.4}
              pointerEvents="none"
            />
            <path
              d={d}
              data-segment-index={segIdx}
              fill="none"
              stroke="transparent"
              strokeWidth={10 / zoom}
              pointerEvents="stroke"
              onPointerDown={(e) => onSegmentPointerDown(e, segIdx)}
            />
          </Fragment>
        );
      })}

      {rubberD && (
        <path
          d={rubberD}
          fill="none"
          stroke={CANVAS_PREVIEW}
          strokeDasharray={`${3 / zoom} ${3 / zoom}`}
          pointerEvents="none"
        />
      )}

      {vectorTool === "pen" && !altPressed && snapVertexId === null && hoveredSegHit && (
        <Fragment key="insert_preview">
          <circle
            cx={hoveredSegHit.point.x}
            cy={hoveredSegHit.point.y}
            r={5 / zoom}
            fill={CANVAS_ON_SELECT}
            stroke={CANVAS_SELECT}
            pointerEvents="none"
          />
          <line
            x1={hoveredSegHit.point.x - 2.5 / zoom}
            y1={hoveredSegHit.point.y}
            x2={hoveredSegHit.point.x + 2.5 / zoom}
            y2={hoveredSegHit.point.y}
            stroke={CANVAS_SELECT}
            pointerEvents="none"
          />
          <line
            x1={hoveredSegHit.point.x}
            y1={hoveredSegHit.point.y - 2.5 / zoom}
            x2={hoveredSegHit.point.x}
            y2={hoveredSegHit.point.y + 2.5 / zoom}
            stroke={CANVAS_SELECT}
            pointerEvents="none"
          />
        </Fragment>
      )}

      {vectorTool === "bend" && hoveredVertexId === null && hoveredSegHit && (
        <circle
          key="bend_preview"
          cx={hoveredSegHit.point.x}
          cy={hoveredSegHit.point.y}
          r={4 / zoom}
          fill={CANVAS_ON_SELECT}
          stroke={CANVAS_COMPONENT}
          pointerEvents="none"
        />
      )}

      {snapGuides?.map((g, idx) => (
        <line
          key={`snap_guide_${idx}`}
          data-snap-guide={g.axis}
          x1={g.axis === "x" ? g.pos : g.from}
          y1={g.axis === "y" ? g.pos : g.from}
          x2={g.axis === "x" ? g.pos : g.to}
          y2={g.axis === "y" ? g.pos : g.to}
          stroke={CANVAS_CORAL}
          strokeDasharray={`${3 / zoom} ${2 / zoom}`}
          pointerEvents="none"
        />
      ))}

      {network.segments.map((seg, segIdx) => {
        const vs = network.vertices[seg.start];
        const ve = network.vertices[seg.end];
        if (!vs || !ve) return null;
        const showStart = !!seg.tangentStart && visibleHandles.has(seg.start);
        const showEnd = !!seg.tangentEnd && visibleHandles.has(seg.end);
        if (!showStart && !showEnd) return null;
        return (
          <Fragment key={`handles_${segIdx}`}>
            {showStart && (
              <>
                <line
                  x1={vs.x}
                  y1={vs.y}
                  x2={vs.x + seg.tangentStart!.x}
                  y2={vs.y + seg.tangentStart!.y}
                  stroke={CANVAS_SELECT}
                  pointerEvents="none"
                />
                <circle
                  cx={vs.x + seg.tangentStart!.x}
                  cy={vs.y + seg.tangentStart!.y}
                  r={hitR}
                  fill="transparent"
                  data-control-index={`${segIdx}:start`}
                  onPointerDown={(e) => onHandlePointerDown(e, segIdx, "start")}
                />
                <circle
                  cx={vs.x + seg.tangentStart!.x}
                  cy={vs.y + seg.tangentStart!.y}
                  r={controlR}
                  fill={CANVAS_ON_SELECT}
                  stroke={CANVAS_SELECT}
                  pointerEvents="none"
                />
              </>
            )}
            {showEnd && (
              <>
                <line
                  x1={ve.x}
                  y1={ve.y}
                  x2={ve.x + seg.tangentEnd!.x}
                  y2={ve.y + seg.tangentEnd!.y}
                  stroke={CANVAS_SELECT}
                  pointerEvents="none"
                />
                <circle
                  cx={ve.x + seg.tangentEnd!.x}
                  cy={ve.y + seg.tangentEnd!.y}
                  r={hitR}
                  fill="transparent"
                  data-control-index={`${segIdx}:end`}
                  onPointerDown={(e) => onHandlePointerDown(e, segIdx, "end")}
                />
                <circle
                  cx={ve.x + seg.tangentEnd!.x}
                  cy={ve.y + seg.tangentEnd!.y}
                  r={controlR}
                  fill={CANVAS_ON_SELECT}
                  stroke={CANVAS_SELECT}
                  pointerEvents="none"
                />
              </>
            )}
          </Fragment>
        );
      })}

      {activeVertexId !== null &&
        activeOutTangent &&
        (activeOutTangent.x !== 0 || activeOutTangent.y !== 0) &&
        network.vertices[activeVertexId] && (
          <Fragment key="active_out_tan">
            <line
              x1={network.vertices[activeVertexId].x}
              y1={network.vertices[activeVertexId].y}
              x2={network.vertices[activeVertexId].x + activeOutTangent.x}
              y2={network.vertices[activeVertexId].y + activeOutTangent.y}
              stroke={CANVAS_COMPONENT}
              pointerEvents="none"
            />
            <circle
              cx={network.vertices[activeVertexId].x + activeOutTangent.x}
              cy={network.vertices[activeVertexId].y + activeOutTangent.y}
              r={controlR}
              fill={CANVAS_ON_SELECT}
              stroke={CANVAS_COMPONENT}
              pointerEvents="none"
            />
          </Fragment>
        )}

      {network.vertices.map((v, idx) => {
        const isSelected = selectedVertexIds.has(idx);
        const isActive = activeVertexId === idx;
        const isSnap = snapVertexId === idx;
        const isDoomed = altPressed && vectorTool === "pen" && hoveredVertexId === idx;
        return (
          <Fragment key={`v_${idx}`}>
            {isSnap && (
              <circle
                cx={v.x}
                cy={v.y}
                r={7 / zoom}
                fill={withAlpha(CANVAS_SELECT, 0.18)}
                stroke={CANVAS_SELECT}
                pointerEvents="none"
              />
            )}
            <circle
              cx={v.x}
              cy={v.y}
              r={hitR}
              fill="transparent"
              data-anchor-index={idx}
              onPointerDown={(e) => onVertexPointerDown(e, idx)}
            />
            <circle
              cx={v.x}
              cy={v.y}
              r={isActive ? anchorR * 1.25 : anchorR}
              fill={isDoomed ? CANVAS_CORAL : isSelected ? CANVAS_SELECT : CANVAS_ON_SELECT}
              stroke={isDoomed ? CANVAS_ON_SELECT : isActive ? CANVAS_COMPONENT : isSelected ? CANVAS_ON_SELECT : CANVAS_SELECT}
              pointerEvents="none"
            />
          </Fragment>
        );
      })}
    </g>
  );
}
