import { useState } from "preact/hooks";
import { SmartSelectionInfo, SmartDotHandle } from "../../core/geometry/smart-selection";
import { CANVAS_CORAL, CANVAS_ON_SELECT } from "./canvas-colors";
import { SpacingBandView } from "./SpacingBandView";
import { t } from "../../i18n";

interface SmartSelectionOverlayProps {
  smartSelection: SmartSelectionInfo | null;
  zoom: number;
  onGapDragStart: (e: any, handleId: string) => void;
  onTidySpacing?: (axis: "x" | "y") => void;
  onDotDragStart?: (e: any, dot: SmartDotHandle) => void;
  gapDragActive?: boolean;
}

export function tidyBadgeReach(count: number): number {
  if (count <= 0) return 0;
  return TIDY_BADGE_GAP + count * TIDY_BADGE_D + (count - 1) * TIDY_BADGE_PITCH;
}

const TIDY_BADGE_D = 20;
const TIDY_BADGE_GAP = 9;
const TIDY_BADGE_PITCH = 5;
const TIDY_MARK_INSET = 4.5;
const TIDY_MARK_RADIUS = 4.5;

export function SmartSelectionOverlay({
  smartSelection,
  zoom,
  onGapDragStart,
  onTidySpacing,
  onDotDragStart,
  gapDragActive
}: SmartSelectionOverlayProps) {
  const [hoveredDotId, setHoveredDotId] = useState<string | null>(null);

  if (!smartSelection) return null;

  const { handles, dots, gapsEven, unevenAxes } = smartSelection;
  if (handles.length === 0 && (!dots || dots.length === 0)) return null;

  const CORAL = CANVAS_CORAL;
  const strokeW = 1 / zoom;

  const pillLength = 11 / zoom;
  const pillThickness = 3.5 / zoom;
  const pillRadius = pillThickness / 2;

  const dotR = 3.5 / zoom;

  const rowChrome = gapsEven;

  const badgeD = TIDY_BADGE_D / zoom;
  const badgeR = TIDY_MARK_RADIUS / zoom;
  const mark = (TIDY_BADGE_D - TIDY_MARK_INSET * 2) / zoom;
  const barW = mark / 5;
  const badgeY = smartSelection.bounds.y + smartSelection.bounds.height - badgeD / 2;
  const badgeX0 = smartSelection.bounds.x + smartSelection.bounds.width + TIDY_BADGE_GAP / zoom;
  const tidyLabel = (axis: "x" | "y") =>
    t(axis === "x" ? "smart.tidySpacingHorizontal" : "smart.tidySpacingVertical");

  return (
    <g className="select-none">
      {!gapDragActive && rowChrome && dots && dots.length > 0 && (
        <g strokeWidth={strokeW * 1.5}>
          {dots.map((d) => {
            const isHovered = hoveredDotId === d.id;

            return (
              <g
                key={d.id}
                data-smart-dot={d.elementId}
                transform={`translate(${d.x}, ${d.y})`}
                style={{ cursor: "move" }}
                onPointerEnter={() => setHoveredDotId(d.id)}
                onPointerLeave={() => {
                  if (hoveredDotId === d.id) {
                    setHoveredDotId(null);
                  }
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  e.preventDefault();
                  setHoveredDotId(d.id);
                  if (onDotDragStart) {
                    onDotDragStart(e, d);
                  }
                }}
              >
                <circle r={dotR * 1.3} fill="transparent" />

                <circle
                  r={dotR}
                  fill={isHovered ? CORAL : CANVAS_ON_SELECT}
                  stroke={isHovered ? CANVAS_ON_SELECT : CORAL}
                  style={{
                    filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.3))",
                    transition: "fill 0.15s ease, stroke 0.15s ease"
                  }}
                />

                {isHovered && (
                  <circle
                    r={dotR * 0.4}
                    fill={CANVAS_ON_SELECT}
                    pointerEvents="none"
                  />
                )}
              </g>
            );
          })}
        </g>
      )}

      {!gapDragActive && rowChrome && handles.length > 0 && (
        <g strokeWidth={strokeW}>
          {handles.map((h) => {
            const isHorizontal = h.axis === "x";
            const cursor = isHorizontal ? "ew-resize" : "ns-resize";

            const w = isHorizontal ? pillThickness : pillLength;
            const hDim = isHorizontal ? pillLength : pillThickness;

            return (
              <g
                key={h.id}
                data-smart-gap={h.id}
                transform={`translate(${h.x}, ${h.y})`}
                style={{ cursor }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  e.preventDefault();
                  onGapDragStart(e, h.id);
                }}
              >
                <rect
                  x={-w / 2 - 4 / zoom}
                  y={-hDim / 2 - 4 / zoom}
                  width={w + 8 / zoom}
                  height={hDim + 8 / zoom}
                  fill="transparent"
                />

                <rect
                  x={-w / 2}
                  y={-hDim / 2}
                  width={w}
                  height={hDim}
                  rx={pillRadius}
                  ry={pillRadius}
                  fill={CORAL}
                  stroke={CANVAS_ON_SELECT}
                  style={{
                    filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.35))"
                  }}
                />
              </g>
            );
          })}
        </g>
      )}

      {}
      {gapDragActive && handles.map((h) => (
        <SpacingBandView
          key={`band_${h.id}`}
          band={{ x: h.box.x, y: h.box.y, width: h.box.width, height: h.box.height, cx: h.x, cy: h.y, label: String(Math.round(h.gap)), tone: "coral" }}
          zoom={zoom}
          kind="gap"
        />
      ))}

      {}
      {onTidySpacing &&
        unevenAxes.map((axis, i) => (
          <g
            key={`tidy_${axis}`}
            data-smart-tidy={axis}
            role="button"
            aria-label={tidyLabel(axis)}
            transform={`translate(${badgeX0 + i * (badgeD + TIDY_BADGE_PITCH / zoom) + badgeD / 2}, ${badgeY})`}
            style={{ cursor: "pointer" }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              e.preventDefault();
              onTidySpacing(axis);
            }}
          >
            <title>{tidyLabel(axis)}</title>
            <rect
              x={-badgeD / 2}
              y={-badgeD / 2}
              width={badgeD}
              height={badgeD}
              rx={badgeR}
              ry={badgeR}
              fill={CORAL}
            />
            {[-1, 0, 1].map((step) =>
              axis === "x" ? (
                <rect
                  key={step}
                  x={(step * mark) / 2 - barW / 2}
                  y={-mark / 2}
                  width={barW}
                  height={mark}
                  fill={CANVAS_ON_SELECT}
                  pointerEvents="none"
                />
              ) : (
                <rect
                  key={step}
                  x={-mark / 2}
                  y={(step * mark) / 2 - barW / 2}
                  width={mark}
                  height={barW}
                  fill={CANVAS_ON_SELECT}
                  pointerEvents="none"
                />
              )
            )}
          </g>
        ))}
    </g>
  );
}
