import { CANVAS_BADGE_INK, CANVAS_BADGE_RIDGE, CANVAS_BADGE_SURFACE } from "./canvas-colors";
import { CANVAS_CHROME_TEXT } from "./canvas-text";

export interface GradientHudProps {
  x: number;
  y: number;
  text: string;
  zoom: number;
  box?: { width: number; height: number };
}

const FONT_SIZE = 11;
const CHAR_ADVANCE = 6.9;

export function GradientHud({ x, y, text, zoom, box }: GradientHudProps) {
  const padX = 6 / zoom;
  const height = 20 / zoom;
  const width = (text.length * CHAR_ADVANCE) / zoom + padX * 2;
  const gap = 14 / zoom;
  let left = x + gap;
  let top = y + gap * 0.85;
  if (box && left + width > box.width) left = x - gap - width;
  if (box && top + height > box.height) top = y - gap * 0.85 - height;
  return (
    <g data-gradient-readout={text} pointerEvents="none">
      <rect
        x={left}
        y={top}
        width={width}
        height={height}
        rx={4 / zoom}
        fill={CANVAS_BADGE_SURFACE}
        stroke={CANVAS_BADGE_RIDGE}
        strokeWidth={1 / zoom}
      />
      <text
        x={left + width / 2}
        y={top + height / 2}
        textAnchor="middle"
        dominantBaseline="central"
        fontFamily={CANVAS_CHROME_TEXT}
        fontSize={FONT_SIZE / zoom}
        fill={CANVAS_BADGE_INK}
      >
        {text}
      </text>
    </g>
  );
}
