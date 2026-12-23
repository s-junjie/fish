import { CornerRadius, RectElement, EllipseElement, PolygonElement, StarElement } from "../dsl/types";
import { closedOutlineToPathData, OutlinePoint } from "./corner-smoothing";

const roundedRectOutline = (verts: OutlinePoint[], radius: number, smoothing: number): string =>
  closedOutlineToPathData(verts, radius, smoothing);

const round2 = (n: number): number => Math.round(n * 100) / 100;
export function cornerRadiiOf(radius: number | [number, number, number, number] | undefined, w: number, h: number): [number, number, number, number] {
  const raw = Array.isArray(radius) ? radius : [radius, radius, radius, radius];
  const max = Math.min(w, h) / 2;
  return raw.map((r) => Math.min(Math.max(0, r ?? 0), max)) as [number, number, number, number];
}

export function cornerRadiiXYOf(
  radiusX: CornerRadius | undefined,
  radiusY: CornerRadius | undefined,
  w: number,
  h: number
): [[number, number, number, number], [number, number, number, number]] {
  if (radiusY === undefined) {
    const r = cornerRadiiOf(radiusX, w, h);
    return [r, r];
  }
  const toFour = (r: CornerRadius | undefined): [number, number, number, number] =>
    Array.isArray(r) ? [r[0] ?? 0, r[1] ?? 0, r[2] ?? 0, r[3] ?? 0] : [r ?? 0, r ?? 0, r ?? 0, r ?? 0];
  const rx = toFour(radiusX).map((v) => Math.max(0, v)) as [number, number, number, number];
  const ry = toFour(radiusY).map((v) => Math.max(0, v)) as [number, number, number, number];
  for (let i = 0; i < 4; i++) {
    if (rx[i] === 0 || ry[i] === 0) {
      rx[i] = 0;
      ry[i] = 0;
    }
  }
  const f = Math.min(
    1,
    rx[0] + rx[1] > 0 ? w / (rx[0] + rx[1]) : 1,
    rx[3] + rx[2] > 0 ? w / (rx[3] + rx[2]) : 1,
    ry[0] + ry[3] > 0 ? h / (ry[0] + ry[3]) : 1,
    ry[1] + ry[2] > 0 ? h / (ry[1] + ry[2]) : 1
  );
  return [
    rx.map((v) => v * f) as [number, number, number, number],
    ry.map((v) => v * f) as [number, number, number, number]
  ];
}

export function formatCssCornerRadius(
  radiusX: CornerRadius | undefined,
  radiusY: CornerRadius | undefined,
  w: number,
  h: number
): string {
  const [[tlX, trX, brX, blX], [tlY, trY, brY, blY]] = cornerRadiiXYOf(radiusX, radiusY, w, h);
  if (tlX === tlY && trX === trY && brX === brY && blX === blY) {
    return `${tlX}px ${trX}px ${brX}px ${blX}px`;
  }
  return `${tlX}px ${trX}px ${brX}px ${blX}px / ${tlY}px ${trY}px ${brY}px ${blY}px`;
}

function ellipticalRectPath(w: number, h: number, rx: [number, number, number, number], ry: [number, number, number, number]): string {
  const [tlX, trX, brX, blX] = rx;
  const [tlY, trY, brY, blY] = ry;
  if (tlX === 0 && trX === 0 && brX === 0 && blX === 0) {
    return `M 0 0 H ${round2(w)} V ${round2(h)} H 0 Z`;
  }
  return (
    `M ${round2(tlX)} 0 ` +
    `H ${round2(w - trX)} ` +
    (trX > 0 && trY > 0 ? `A ${round2(trX)} ${round2(trY)} 0 0 1 ${round2(w)} ${round2(trY)} ` : "") +
    `V ${round2(h - brY)} ` +
    (brX > 0 && brY > 0 ? `A ${round2(brX)} ${round2(brY)} 0 0 1 ${round2(w - brX)} ${round2(h)} ` : "") +
    `H ${round2(blX)} ` +
    (blX > 0 && blY > 0 ? `A ${round2(blX)} ${round2(blY)} 0 0 1 0 ${round2(h - blY)} ` : "") +
    `V ${round2(tlY)} ` +
    (tlX > 0 && tlY > 0 ? `A ${round2(tlX)} ${round2(tlY)} 0 0 1 ${round2(tlX)} 0 ` : "") +
    `Z`
  );
}

export function effectiveCornerSmoothing(
  smoothing: number | undefined,
  radius: number | [number, number, number, number] | undefined,
  w: number,
  h: number
): number {
  const s = Math.min(1, Math.max(0, smoothing ?? 0));
  if (s <= 0 || !(w > 0) || !(h > 0)) return 0;
  const [tl, tr, br, bl] = cornerRadiiOf(radius, w, h);
  const maxR = tl === tr && tr === br && br === bl ? tl : Math.max(tl, tr, br, bl);
  if (!(maxR > 0)) return 0;
  const budget = Math.min(w, h) / 2;
  const maxSmoothing = Math.max(0, budget / maxR - 1);
  return Math.min(s, maxSmoothing);
}

export function rectToPathData(el: RectElement): string {
  const w = el.width;
  const h = el.height;
  if (!(w > 0) || !(h > 0)) return "";
  const borderRadiusY = el.borderRadiusY;
  if (borderRadiusY !== undefined) {
    const [rx, ry] = cornerRadiiXYOf(el.borderRadius, borderRadiusY, w, h);
    return ellipticalRectPath(w, h, rx, ry);
  }
  const [tl, tr, br, bl] = cornerRadiiOf(el.borderRadius, w, h);
  if (tl === 0 && tr === 0 && br === 0 && bl === 0) {
    return `M 0 0 H ${round2(w)} V ${round2(h)} H 0 Z`;
  }

  const smoothing = effectiveCornerSmoothing(el.cornerSmoothing, el.borderRadius, w, h);
  if (smoothing > 0.001) {
    return roundedRectOutline(
      [
        { x: 0, y: 0 },
        { x: w, y: 0 },
        { x: w, y: h },
        { x: 0, y: h }
      ],

      tl === tr && tr === br && br === bl ? tl : Math.max(tl, tr, br, bl),
      smoothing
    );
  }

  return (
    `M ${round2(tl)} 0 ` +
    `H ${round2(w - tr)} A ${round2(tr)} ${round2(tr)} 0 0 1 ${round2(w)} ${round2(tr)} ` +
    `V ${round2(h - br)} A ${round2(br)} ${round2(br)} 0 0 1 ${round2(w - br)} ${round2(h)} ` +
    `H ${round2(bl)} A ${round2(bl)} ${round2(bl)} 0 0 1 0 ${round2(h - bl)} ` +
    `V ${round2(tl)} A ${round2(tl)} ${round2(tl)} 0 0 1 ${round2(tl)} 0 Z`
  );
}

const clampSweep = (v: unknown): number => {
  const n = typeof v === "number" && Number.isFinite(v) ? v : 360;
  return Math.min(360, Math.max(0, n));
};

const clampInnerRadius = (v: unknown): number => {
  const n = typeof v === "number" && Number.isFinite(v) ? v : 0;
  return Math.min(0.99, Math.max(0, n));
};

const clampAngle = (v: unknown): number => {
  const n = typeof v === "number" && Number.isFinite(v) ? v : 0;
  return ((n % 360) + 360) % 360;
};

const clampGap = (v: unknown): number => {
  const n = typeof v === "number" && Number.isFinite(v) ? v : 0;
  return Math.min(180, Math.max(0, n));
};

const ellipseArcPoint = (rx: number, ry: number, scale: number, deg: number) => {
  const t = (deg * Math.PI) / 180;
  return { x: rx + rx * scale * Math.sin(t), y: ry - ry * scale * Math.cos(t) };
};

export function ellipseToPathData(el: EllipseElement): string {
  const rx = el.width / 2;
  const ry = el.height / 2;
  if (!(rx > 0) || !(ry > 0)) return "";

  const gap = clampGap(el.gap);
  const start = clampAngle(el.startAngle) + gap / 2;
  const span = clampSweep(el.sweep) - gap;
  const inner = clampInnerRadius(el.innerRadius);
  if (span <= 0) return "";

  if (span >= 360 && inner <= 0) {
    return `M ${round2(rx)} 0 A ${round2(rx)} ${round2(ry)} 0 1 1 ${round2(rx)} ${round2(ry * 2)} A ${round2(rx)} ${round2(ry)} 0 1 1 ${round2(rx)} 0 Z`;
  }

  const largeArc = span > 180 ? 1 : 0;
  const irx = rx * inner;
  const iry = ry * inner;
  const outerStart = ellipseArcPoint(rx, ry, 1, start);

  if (inner <= 0) {
    const end = ellipseArcPoint(rx, ry, 1, start + span);
    return `M ${round2(outerStart.x)} ${round2(outerStart.y)} A ${round2(rx)} ${round2(ry)} 0 ${largeArc} 1 ${round2(end.x)} ${round2(end.y)} L ${round2(rx)} ${round2(ry)} Z`;
  }

  if (span >= 360) {

    return [
      `M ${round2(rx)} 0`,
      `A ${round2(rx)} ${round2(ry)} 0 1 1 ${round2(rx)} ${round2(ry * 2)}`,
      `A ${round2(rx)} ${round2(ry)} 0 1 1 ${round2(rx)} 0`,
      `M ${round2(rx + irx)} ${round2(ry)}`,
      `A ${round2(irx)} ${round2(iry)} 0 1 0 ${round2(rx - irx)} ${round2(ry)}`,
      `A ${round2(irx)} ${round2(iry)} 0 1 0 ${round2(rx + irx)} ${round2(ry)}`,
      "Z"
    ].join(" ");
  }

  const outerEnd = ellipseArcPoint(rx, ry, 1, start + span);
  const innerEnd = ellipseArcPoint(rx, ry, inner, start + span);
  const innerStart = ellipseArcPoint(rx, ry, inner, start);
  return [
    `M ${round2(outerStart.x)} ${round2(outerStart.y)}`,
    `A ${round2(rx)} ${round2(ry)} 0 ${largeArc} 1 ${round2(outerEnd.x)} ${round2(outerEnd.y)}`,
    `L ${round2(innerEnd.x)} ${round2(innerEnd.y)}`,
    `A ${round2(irx)} ${round2(iry)} 0 ${largeArc} 0 ${round2(innerStart.x)} ${round2(innerStart.y)}`,
    "Z"
  ].join(" ");
}

export function polygonToPathData(el: PolygonElement): string {
  const sides = Math.min(24, Math.max(3, Math.round(el.sides ?? 5)));
  const rx = el.width / 2;
  const ry = el.height / 2;
  if (!(rx > 0) || !(ry > 0)) return "";
  const verts: OutlinePoint[] = [];
  for (let i = 0; i < sides; i++) {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / sides;
    verts.push({ x: rx + rx * Math.cos(angle), y: ry + ry * Math.sin(angle) });
  }
  return closedOutlineToPathData(verts, el.borderRadius ?? 0, el.cornerSmoothing ?? 0);
}

export function resolveInstanceShapePath(
  el: { borderRadius?: RectElement["borderRadius"]; cornerSmoothing?: number },
  box: {
    width: number;
    height: number;
    borderRadius?: RectElement["borderRadius"];
    cornerSmoothing?: number;
    borderRadiusY?: RectElement["borderRadiusY"];
  } | null,
  fallbackWidth = 0,
  fallbackHeight = 0
): string {
  return rectToPathData({
    width: box ? box.width : fallbackWidth,
    height: box ? box.height : fallbackHeight,
    borderRadius: box ? box.borderRadius : el.borderRadius,
    cornerSmoothing: box?.cornerSmoothing ?? el.cornerSmoothing,
    borderRadiusY: box?.borderRadiusY
  } as RectElement);
}

export function starToPathData(el: StarElement): string {
  const points = Math.min(24, Math.max(3, Math.round(el.points ?? 5)));
  const inner = Math.min(0.99, Math.max(0, el.innerRadius ?? 0.382));
  const smoothing = Math.min(1, Math.max(0, el.cornerSmoothing ?? 0));

  const rx = el.width / 2;
  const ry = el.height / 2;
  if (!(rx > 0) || !(ry > 0)) return "";
  const verts: OutlinePoint[] = [];
  for (let i = 0; i < points * 2; i++) {
    const radius = i % 2 === 0 ? 1 : inner;
    const angle = -Math.PI / 2 + (Math.PI * i) / points;
    verts.push({ x: rx + rx * radius * Math.cos(angle), y: ry + ry * radius * Math.sin(angle) });
  }
  return closedOutlineToPathData(verts, el.borderRadius ?? 0, smoothing);
}
