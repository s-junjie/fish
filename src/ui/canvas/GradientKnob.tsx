import { useState } from "preact/hooks";
import { CANVAS_ON_SELECT, CANVAS_SELECT } from "./canvas-colors";
import type { GradientHandle } from "../hooks/canvas-gestures/gradient-gesture";

export interface GradientKnobProps {
  handle: GradientHandle;
  cx: number;
  cy: number;
  radius: number;
  shape: "circle" | "square";
  fill: string;
  hitRadius: number;
  strokeWidth: number;
  cursor: string;
  onPointerDown: (e: PointerEvent) => void;
  title?: string;
  label?: string;
}

const HOVER_SCALE = 1.2;
const ACTIVE_SCALE = 1.3;

export function GradientKnob({
  handle,
  cx,
  cy,
  radius,
  shape,
  fill,
  hitRadius,
  strokeWidth,
  cursor,
  onPointerDown,
  title,
  label
}: GradientKnobProps) {
  const [hovered, setHovered] = useState(false);
  const [active, setActive] = useState(false);

  const scale = active ? ACTIVE_SCALE : hovered ? HOVER_SCALE : 1;
  const r = radius * scale;
  const halo = hovered || active;

  return (
    <g
      data-gradient-handle={handle}
      data-gradient-hover={hovered ? "true" : undefined}
      data-gradient-active={active ? "true" : undefined}
      style={{ cursor: active ? "grabbing" : cursor }}
      aria-label={label ?? title}
      onPointerOver={() => setHovered(true)}
      onPointerOut={() => setHovered(false)}
      onPointerDown={(e: PointerEvent) => {
        if (e.button !== 0) return;
        setActive(true);
        const release = () => {
          window.removeEventListener("pointerup", release);
          window.removeEventListener("pointercancel", release);
          setActive(false);
        };
        window.addEventListener("pointerup", release);
        window.addEventListener("pointercancel", release);
        onPointerDown(e);
      }}
    >
      {title ? <title>{title}</title> : null}
      <circle cx={cx} cy={cy} r={hitRadius} fill="transparent" />
      {halo ? (
        <circle
          cx={cx}
          cy={cy}
          r={r + strokeWidth * 2}
          fill="none"
          stroke={CANVAS_ON_SELECT}
          opacity={0.85}
          pointerEvents="none"
        />
      ) : null}
      {shape === "circle" ? (
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill={fill}
          stroke={CANVAS_SELECT}
          pointerEvents="none"
        />
      ) : (
        <rect
          x={cx - r}
          y={cy - r}
          width={r * 2}
          height={r * 2}
          rx={1}
          fill={fill}
          stroke={CANVAS_SELECT}
          pointerEvents="none"
        />
      )}
    </g>
  );
}
