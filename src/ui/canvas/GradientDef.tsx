import { Fragment } from "preact";
import type { Paint } from "../../core/dsl/types";
import {
  calcLinearGradientCoords,
  calcRadialGradientCoords,
  getGradientStops,
  isGradientPaint
} from "../../core/geometry/gradient-utils";
import {
  angularSectors,
  diamondQuadrants,
  gradientTile
} from "../../core/geometry/gradient-decomposition";
import { parseBlendFlood, parseColorAlpha } from "../../core/geometry/color-utils";

interface GradientDefProps {
  id: string;
  paint: Paint;
  width: number;
  height: number;
  pad?: number;
  viewScale?: number;
  userSpace?: boolean;
}

export function GradientDef({ id, paint, width, height, pad = 0, viewScale = 1, userSpace = false }: GradientDefProps) {
  if (!isGradientPaint(paint)) return null;
  const w = Math.max(1, width);
  const h = Math.max(1, height);

  const stopsFor = (stops: Array<{ color: string; offset: number }>) => {
    const isBlendEncoded = paint.blendMode === "plus-lighter" || paint.blendMode === "color-burn";
    const parsed = stops.map((st) => {
      if (isBlendEncoded) {
        const { floodColor, floodOpacity } = parseBlendFlood(st.color, paint.blendMode);
        return { offset: st.offset, hex6: floodColor, opacity: floodOpacity };
      }
      const { hex6, alphaPct } = parseColorAlpha(st.color);
      return { offset: st.offset, hex6, opacity: alphaPct / 100 };
    });
    const fallbackHex = parsed.find((p) => p.opacity > 0)?.hex6;
    return parsed.map((p, i) => (
      <stop
        key={i}
        offset={`${Math.round(p.offset * 10000) / 100}%`}
        stopColor={p.opacity === 0 && fallbackHex ? fallbackHex : p.hex6}
        stopOpacity={p.opacity}
      />
    ));
  };

  if (paint.type === "linear-gradient") {
    const coords = calcLinearGradientCoords(paint, { width: w, height: h });
    if (userSpace) {
      const px = (pctStr: string, size: number) => Math.round((parseFloat(pctStr) / 100) * size * 100) / 100;
      return (
        <linearGradient
          id={id}
          gradientUnits="userSpaceOnUse"
          x1={px(coords.x1, w)}
          y1={px(coords.y1, h)}
          x2={px(coords.x2, w)}
          y2={px(coords.y2, h)}
        >
          {stopsFor(getGradientStops(paint))}
        </linearGradient>
      );
    }
    return (
      <linearGradient id={id} {...coords}>
        {stopsFor(getGradientStops(paint))}
      </linearGradient>
    );
  }

  if (paint.type === "radial-gradient") {
    if (userSpace) {
      const radial = paint as Extract<Paint, { type: "radial-gradient" }>;
      const num = (n: number): number => Math.round(n * 10000) / 10000;
      const rx = radial.rx ?? radial.radius ?? 0.75;
      const ry = radial.ry ?? radial.radius ?? 0.75;
      const angle = radial.angle ?? 0;
      const cx = num((radial.center?.x ?? 0.5) * w);
      const cy = num((radial.center?.y ?? 0.5) * h);
      return (
        <radialGradient
          id={id}
          gradientUnits="userSpaceOnUse"
          cx={cx}
          cy={cy}
          r={0.5}
          gradientTransform={`translate(${cx} ${cy}) rotate(${angle}) scale(${num(rx * 2 * w)} ${num(ry * 2 * h)}) translate(${-cx} ${-cy})`}
        >
          {stopsFor(getGradientStops(paint))}
        </radialGradient>
      );
    }
    return (
      <radialGradient id={id} {...calcRadialGradientCoords(paint)}>
        {stopsFor(getGradientStops(paint))}
      </radialGradient>
    );
  }

  const tile = gradientTile(w, h, pad);

  if (paint.type === "diamond-gradient") {
    const { cx, cy, rotation, quadrants } = diamondQuadrants(paint, w, h, pad);
    if (quadrants.length === 0) return null;
    return (
      <pattern
        id={id}
        patternUnits="userSpaceOnUse"
        patternContentUnits="userSpaceOnUse"
        x={tile.x}
        y={tile.y}
        width={tile.width}
        height={tile.height}
      >
        {}
        <g transform={rotation ? `rotate(${rotation} ${cx} ${cy})` : undefined}>
          {quadrants.map((q, i) => (
            <Fragment key={i}>
              <linearGradient
                id={`${id}_q${i}`}
                gradientUnits="userSpaceOnUse"
                x1={q.x1}
                y1={q.y1}
                x2={q.x2}
                y2={q.y2}
              >
                {stopsFor(q.stops)}
              </linearGradient>
              <rect
                x={q.rect.x}
                y={q.rect.y}
                width={q.rect.width}
                height={q.rect.height}
                fill={`url(#${id}_q${i})`}
              />
            </Fragment>
          ))}
        </g>
      </pattern>
    );
  }

  const sectors = angularSectors(paint, w, h, pad, viewScale);
  if (sectors.length === 0) return null;
  return (
    <pattern
      id={id}
      patternUnits="userSpaceOnUse"
      patternContentUnits="userSpaceOnUse"
      x={tile.x}
      y={tile.y}
      width={tile.width}
      height={tile.height}
    >
      {sectors.map((s, i) => (
        <Fragment key={i}>
          <linearGradient
            id={`${id}_w${i}`}
            gradientUnits="userSpaceOnUse"
            x1={s.x1}
            y1={s.y1}
            x2={s.x2}
            y2={s.y2}
          >
            {stopsFor(s.stops)}
          </linearGradient>
          <path d={s.d} fill={`url(#${id}_w${i})`} />
        </Fragment>
      ))}
    </pattern>
  );
}
