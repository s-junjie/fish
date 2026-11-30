import { Fragment } from "preact";
import { MeasureResult } from "../../core/geometry/measure-guides";
import { CANVAS_CORAL, CANVAS_ON_SELECT, CANVAS_SELECT } from "./canvas-colors";
import { CANVAS_CHROME_TEXT } from "./canvas-text";

interface MeasurementOverlayProps {
  measurement: MeasureResult | null;
  zoom: number;
}

export function MeasurementOverlay({ measurement, zoom }: MeasurementOverlayProps) {
  if (!measurement) return null;

  const { lines, targetBox, referenceBox } = measurement;
  const strokeW = 1.25 / zoom;
  const strokeColor = CANVAS_CORAL;
  const badgeBg = CANVAS_CORAL;
  const fontSize = 11 / zoom;

  return (
    <g data-measure-overlay="true" className="pointer-events-none select-none" strokeWidth={strokeW}>
      {}
      <rect
        x={referenceBox.x}
        y={referenceBox.y}
        width={referenceBox.width}
        height={referenceBox.height}
        fill="none"
        stroke={CANVAS_SELECT}
      />
      {}
      <rect
        x={targetBox.x}
        y={targetBox.y}
        width={targetBox.width}
        height={targetBox.height}
        fill="none"
        stroke={strokeColor}
        strokeDasharray={`${4 / zoom} ${3 / zoom}`}
      />

      {}
      {lines.map((l, idx) => {
        const text = `${Math.round(l.distance)}`;
        const pillW = Math.max(18 / zoom, (text.length * 7 + 8) / zoom);
        const pillH = 16 / zoom;

        return (
          <Fragment key={`measure_line_${idx}`}>
            {}
            <line
              x1={l.x1}
              y1={l.y1}
              x2={l.x2}
              y2={l.y2}
              stroke={strokeColor}
            />

            {}
            {l.axis === "y" ? (
              <>
                <line
                  x1={l.x1 - 4 / zoom}
                  y1={l.y1}
                  x2={l.x1 + 4 / zoom}
                  y2={l.y1}
                  stroke={strokeColor}
                />
                <line
                  x1={l.x2 - 4 / zoom}
                  y1={l.y2}
                  x2={l.x2 + 4 / zoom}
                  y2={l.y2}
                  stroke={strokeColor}
                />
              </>
            ) : (
              <>
                <line
                  x1={l.x1}
                  y1={l.y1 - 4 / zoom}
                  x2={l.x1}
                  y2={l.y1 + 4 / zoom}
                  stroke={strokeColor}
                />
                <line
                  x1={l.x2}
                  y1={l.y2 - 4 / zoom}
                  x2={l.x2}
                  y2={l.y2 + 4 / zoom}
                  stroke={strokeColor}
                />
              </>
            )}

            {}
            <rect
              x={l.labelX - pillW / 2}
              y={l.labelY - pillH / 2}
              width={pillW}
              height={pillH}
              rx={3 / zoom}
              fill={badgeBg}
            />
            <text
              x={l.labelX}
              y={l.labelY + 3.5 / zoom}
              fill={CANVAS_ON_SELECT}
              fontSize={fontSize}
              fontWeight={600}
              fontFamily={CANVAS_CHROME_TEXT}
              textAnchor="middle"
            >
              {text}
            </text>
          </Fragment>
        );
      })}
    </g>
  );
}
