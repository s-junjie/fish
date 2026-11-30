import { cornerRadiiXYOf } from "../../core/geometry/shape-path";
import { ResolvedStrokeWeights, StrokeDashAttrs } from "../../core/geometry/stroke-utils";

export interface SideStrokeBox {
  width: number;
  height: number;
  radii?: [number, number, number, number];
  radiiY?: [number, number, number, number];
}

type Align = "inside" | "center" | "outside";

export function renderNonUniformStroke(
  weights: ResolvedStrokeWeights,
  box: SideStrokeBox,
  strokeColor: string,
  strokeAlign: Align,
  strokeAttrs: StrokeDashAttrs,
  strokeOpacity: number,
  clipId?: string,
  maskId?: string,
  key?: any
) {
  const { top, right, bottom, left } = weights;
  if (top === 0 && right === 0 && bottom === 0 && left === 0) return null;

  const w = box.width;
  const h = box.height;
  const [[tlX, trX, brX, blX], [tlY, trY, brY, blY]] = cornerRadiiXYOf(box.radii, box.radiiY, w, h);

  const offset = (weight: number): number => (strokeAlign === "inside" ? weight / 2 : strokeAlign === "outside" ? -weight / 2 : 0);

  const offTop = offset(top);
  const offRight = offset(right);
  const offBottom = offset(bottom);
  const offLeft = offset(left);

  const arcs = (rx: number, ry: number, a: number, b: number): boolean => rx > 0 && ry > 0 && a > 0 && b > 0;

  const tlArc = arcs(tlX, tlY, top, left);
  const trArc = arcs(trX, trY, top, right);
  const brArc = arcs(brX, brY, bottom, right);
  const blArc = arcs(blX, blY, bottom, left);

  const pieces: any[] = [];

  const line = (k: string, x1: number, y1: number, x2: number, y2: number, weight: number) => {
    if (x1 === x2 && y1 === y2) return;
    pieces.push(
      <line
        key={k}
        x1={round2(x1)}
        y1={round2(y1)}
        x2={round2(x2)}
        y2={round2(y2)}
        stroke={strokeColor}
        strokeWidth={weight}
        {...strokeAttrs}
      />
    );
  };

  const arc = (
    k: string,
    rx: number,
    ry: number,
    sweep: 0 | 1,
    from: [number, number],
    to: [number, number],
    weight: number
  ) => {
    const arx = Math.max(0, rx);
    const ary = Math.max(0, ry);
    pieces.push(
      <path
        key={k}
        d={`M ${round2(from[0])} ${round2(from[1])} A ${round2(arx)} ${round2(ary)} 0 0 ${sweep} ${round2(to[0])} ${round2(to[1])}`}
        fill="none"
        stroke={strokeColor}
        strokeWidth={weight}
        {...strokeAttrs}
      />
    );
  };

  if (top > 0) line("t", tlArc ? tlX : 0, offTop, trArc ? w - trX : w, offTop, top);
  if (bottom > 0) line("b", blArc ? blX : 0, h - offBottom, brArc ? w - brX : w, h - offBottom, bottom);
  if (left > 0) line("l", offLeft, tlArc ? tlY : 0, offLeft, blArc ? h - blY : h, left);
  if (right > 0) line("r", w - offRight, trArc ? trY : 0, w - offRight, brArc ? h - brY : h, right);

  const offTL = offset(Math.max(top, left));
  const offTR = offset(Math.max(top, right));
  const offBR = offset(Math.max(bottom, right));
  const offBL = offset(Math.max(bottom, left));

  if (tlArc) arc("c_tl", tlX - offTL, tlY - offTL, 0, [tlX, offTL], [offTL, tlY], Math.max(top, left));
  if (trArc) arc("c_tr", trX - offTR, trY - offTR, 1, [w - trX, offTR], [w - offTR, trY], Math.max(top, right));
  if (brArc) arc("c_br", brX - offBR, brY - offBR, 1, [w - offBR, h - brY], [w - brX, h - offBR], Math.max(bottom, right));
  if (blArc) arc("c_bl", blX - offBL, blY - offBL, 0, [offBL, h - blY], [blX, h - offBL], Math.max(bottom, left));

  if (pieces.length === 0) return null;

  if (strokeAlign === "inside") {
    return (
      <g key={key} clipPath={clipId ? `url(#${clipId})` : undefined} opacity={strokeOpacity}>
        {pieces}
      </g>
    );
  }
  if (strokeAlign === "outside") {
    return (
      <g key={key} mask={maskId ? `url(#${maskId})` : undefined} opacity={strokeOpacity}>
        {pieces}
      </g>
    );
  }
  return (
    <g key={key} opacity={strokeOpacity}>
      {pieces}
    </g>
  );
}

const round2 = (n: number): number => Math.round(n * 100) / 100;