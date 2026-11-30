import { createPortal } from "preact/compat";

const MAX_DEPTH = 3;
const CARD_STEP = 5;

interface LayerDragGhostProps {
  depth: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export function LayerDragGhost({ depth, x, y, width, height }: LayerDragGhostProps) {
  if (depth <= 0) return null;

  return createPortal(
    <div data-layer-drag-stack="true" data-layer-drag-stack-depth={depth} className="fixed z-50 pointer-events-none" style={{ left: x, top: y }}>
      {}
      {Array.from({ length: depth }, (_, i) => depth - i).map((step) => (
        <div
          key={step}
          data-layer-drag-card="true"
          className="absolute left-0 top-0 bg-raised border border-rule-strong rounded-ctl"
          style={{
            width,
            height,
            transform: `translate(${step * CARD_STEP}px, ${step * CARD_STEP}px)`
          }}
        />
      ))}
    </div>,
    document.body
  );
}

export function stackDepthFor(rowCount: number): number {
  return Math.min(Math.max(rowCount - 1, 0), MAX_DEPTH);
}
