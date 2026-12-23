import { useState } from "preact/hooks";
import type { DesignDocument, DesignElement, Paint, PaintStyle } from "../../core/dsl/types";
import { findMasterComponent } from "../../core/interactions/component-inventory";
import { activeInstanceFills, resolveInstanceBox } from "../../core/interactions/instance-inherit";
import {
  isShaderPreviewPlaying,
  subscribeShaderPreview
} from "../../core/engine/canvas2d-shader";
import { t } from "../../i18n";
import { useRefEffect } from "../hooks/lifecycle";
import { CANVAS_ON_SELECT } from "./canvas-colors";

export interface ElementShaderState {
  hasShader: boolean;
  hasSpeed: boolean;
}

const EXCLUDED_TYPES = new Set(["line", "arrow", "video", "html", "componentSet"]);

export function resolveElementShaderState(
  doc: DesignDocument,
  el: DesignElement
): ElementShaderState {
  if (EXCLUDED_TYPES.has(el.type)) {
    return { hasShader: false, hasSpeed: false };
  }

  let activeFills: Paint[];
  if (el.type === "instance") {
    const master = findMasterComponent(doc, el.componentId);
    if (!master) return { hasShader: false, hasSpeed: false };
    const box = resolveInstanceBox(el, master);
    activeFills = activeInstanceFills(box);
  } else {
    if (el.fillEnabled === false) {
      activeFills = [];
    } else {
      activeFills = (el.fills ?? []).filter((f) => f && f.enabled !== false);
      if (
        el.fillStyleId &&
        (activeFills.length === 0 ||
          (activeFills.length === 1 &&
            activeFills[0].type === "solid" &&
            activeFills[0].color === "#000000"))
      ) {
        const bound = doc.styles?.find((s) => s.id === el.fillStyleId) as PaintStyle | undefined;
        if (bound && bound.styleType === "paint" && bound.paints && bound.paints.length > 0) {
          const boundSolid =
            bound.paints.length === 1 && bound.paints[0].type === "solid"
              ? bound.paints[0].color
              : null;
          if (boundSolid !== "#000000") {
            activeFills = bound.paints.filter((f) => f && f.enabled !== false);
          }
        }
      }
    }
  }

  let hasShader = false;
  let hasSpeed = false;
  for (const fill of activeFills) {
    if (fill.type !== "shader") continue;
    hasShader = true;
    if ((fill.speed ?? 0) > 0) hasSpeed = true;
  }
  for (const stroke of el.strokes ?? []) {
    if (!stroke || stroke.enabled === false || stroke.paint?.type !== "shader") continue;
    hasShader = true;
    if ((stroke.paint.speed ?? 0) > 0) hasSpeed = true;
  }
  return { hasShader, hasSpeed };
}

export interface ShaderPlayBadgeProps {
  elId: string;
  x: number;
  y: number;
  width: number;
  zoom: number;
  accentColor: string;
  hasSpeed: boolean;
  onToggle: () => void;
}

export function ShaderPlayBadge({
  elId,
  x,
  y,
  width,
  zoom,
  accentColor,
  hasSpeed,
  onToggle
}: ShaderPlayBadgeProps) {
  const [previewPlaying, setPreviewPlaying] = useState(() => isShaderPreviewPlaying());
  const hostRef = useRefEffect<SVGGElement>(() =>
    subscribeShaderPreview(() => setPreviewPlaying(isShaderPreviewPlaying()))
  );

  const isPlaying = previewPlaying && hasSpeed;
  const size = 22 / zoom;
  const half = size / 2;
  const cx = x + width - half;
  const cy = y - 19 / zoom;
  const r = 5 / zoom;
  const label = t(isPlaying ? "shader.pause" : "shader.play");

  return (
    <g
      ref={hostRef}
      data-canvas-shader-toggle={elId}
      data-playing={isPlaying ? "1" : "0"}
      role="button"
      aria-label={label}
      transform={`translate(${cx}, ${cy})`}
      style={{ cursor: "pointer" }}
      onMouseDown={(e) => {
        e.stopPropagation();
        e.preventDefault();
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.preventDefault();
        onToggle();
      }}
    >
      <title>{label}</title>
      <rect x={-half} y={-half} width={size} height={size} rx={r} ry={r} fill={accentColor} />
      {isPlaying ? (
        <path
          d={`M ${-3 / zoom} ${-4.2 / zoom} V ${4.2 / zoom} M ${3 / zoom} ${-4.2 / zoom} V ${4.2 / zoom}`}
          fill="none"
          stroke={CANVAS_ON_SELECT}
          strokeWidth={1.8 / zoom}
          strokeLinecap="round"
          pointerEvents="none"
        />
      ) : (
        <path
          d={`M ${-3.5 / zoom} ${-4.5 / zoom} L ${4.8 / zoom} 0 L ${-3.5 / zoom} ${4.5 / zoom} Z`}
          fill="none"
          stroke={CANVAS_ON_SELECT}
          strokeWidth={1.6 / zoom}
          strokeLinejoin="round"
          pointerEvents="none"
        />
      )}
    </g>
  );
}
