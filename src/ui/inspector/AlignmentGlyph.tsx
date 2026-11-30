
export type AlignmentKind = "justify" | "align" | "align-content" | "align-self";

export type AlignmentValue =
  | "start"
  | "center"
  | "end"
  | "space-between"
  | "space-around"
  | "space-evenly"
  | "stretch"
  | "baseline"
  | "auto";

export type AlignmentDirection = "row" | "column";

export type GlyphTone = "hi" | "mid" | "faint";

export interface GlyphShape {
  x: number;
  y: number;
  w: number;
  h: number;
  tone: GlyphTone;
  dashed?: boolean;
}

export interface GlyphGeometry {
  shapes: GlyphShape[];
  guide?: { axis: "x" | "y"; at: number };
}

export const GLYPH_W = 46;
export const GLYPH_H = 28;

const PAD = 3.2;
const INNER_W = GLYPH_W - PAD * 2;
const INNER_H = GLYPH_H - PAD * 2;

const r3 = (n: number) => Math.round(n * 1000) / 1000;

function crossOffset(mode: string, inner: number, size: number): number {
  if (mode === "center") return (inner - size) / 2;
  if (mode === "end") return inner - size;
  return 0;
}

function distribute(value: AlignmentValue, free: number, slots: number) {
  switch (value) {
    case "center":
      return { lead: free / 2, gap: 0 };
    case "end":
      return { lead: free, gap: 0 };
    case "space-between":
      return { lead: 0, gap: slots > 1 ? free / (slots - 1) : 0 };
    case "space-around":
      return { lead: free / (slots * 2), gap: free / slots };
    case "space-evenly":
      return { lead: free / (slots + 1), gap: free / (slots + 1) };
    default:
      return { lead: 0, gap: 0 };
  }
}

const WIDTH_RATIOS = [0.25, 0.29, 0.25];
const HEIGHT_RATIOS = [0.42, 0.68, 0.52];

const BASELINE_RATIO = 0.72;

const MIN_GAP = 1.8;

const rowWidths = () => WIDTH_RATIOS.map((f) => f * INNER_W);

export function alignmentGlyphGeometry(
  kind: AlignmentKind,
  value: AlignmentValue,
  direction: AlignmentDirection = "row"
): GlyphGeometry {
  if (direction === "column") return columnGeometry(kind, value);

  const shapes: GlyphShape[] = [];
  let guide: GlyphGeometry["guide"];

  if (kind === "justify") {
    const lens = [0.26, 0.17, 0.23].map((f) => f * INNER_W);
    const gutters = MIN_GAP * (lens.length - 1);
    const free = Math.max(0, INNER_W - lens.reduce((a, b) => a + b, 0) - gutters);
    const packed = distribute(value, free, lens.length);
    const lead = packed.lead;
    const gap = MIN_GAP + packed.gap;
    const h = INNER_H * 0.6;
    let x = PAD + lead;
    for (const w of lens) {
      shapes.push({ x: r3(x), y: r3(PAD + (INNER_H - h) / 2), w: r3(w), h: r3(h), tone: "mid" });
      x += w + gap;
    }
    return { shapes };
  }

  if (kind === "align" || kind === "align-self") {
    const widths = rowWidths();
    const gap = (INNER_W - widths.reduce((a, b) => a + b, 0)) / (widths.length - 1);
    const baselineY = PAD + INNER_H * 0.76;
    if (kind === "align" && value === "center") guide = { axis: "y", at: r3(PAD + INNER_H / 2) };
    if (value === "baseline") guide = { axis: "y", at: r3(baselineY) };
    let x = PAD;
    widths.forEach((w, i) => {
      const self = kind === "align-self" && i === 1;
      const mode = self || kind === "align" ? value : "start";
      const h = mode === "stretch" ? INNER_H : INNER_H * HEIGHT_RATIOS[i];
      const y =
        mode === "baseline" ? baselineY - h * BASELINE_RATIO : PAD + crossOffset(mode, INNER_H, h);
      shapes.push({
        x: r3(x),
        y: r3(y),
        w: r3(w),
        h: r3(h),
        tone: kind === "align" ? "mid" : self ? "hi" : "faint",
        dashed: self && value === "auto"
      });
      x += w + gap;
    });
    return { shapes, guide };
  }

  const lineH = INNER_H * 0.29;
  const free = Math.max(0, INNER_H - lineH * 2 - MIN_GAP);
  const packed = distribute(value, free, 2);
  const lead = packed.lead;
  const gap = MIN_GAP + packed.gap;
  const gutter = INNER_W * 0.055;
  const w = (INNER_W - gutter * 2) / 3;
  [3, 2].forEach((count, line) => {
    const y = PAD + lead + line * (lineH + gap);
    for (let i = 0; i < count; i += 1) {
      shapes.push({ x: r3(PAD + i * (w + gutter)), y: r3(y), w: r3(w), h: r3(lineH), tone: "mid" });
    }
  });
  return { shapes };
}

function columnGeometry(kind: AlignmentKind, value: AlignmentValue): GlyphGeometry {
  const shapes: GlyphShape[] = [];
  let guide: GlyphGeometry["guide"];

  if (kind === "justify") {
    const lens = [0.18, 0.12, 0.16].map((f) => f * INNER_H);
    const gutters = MIN_GAP * (lens.length - 1);
    const free = Math.max(0, INNER_H - lens.reduce((a, b) => a + b, 0) - gutters);
    const packed = distribute(value, free, lens.length);
    const gap = MIN_GAP + packed.gap;
    const w = INNER_W * 0.6;
    let y = PAD + packed.lead;
    for (const h of lens) {
      shapes.push({
        x: r3(PAD + (INNER_W - w) / 2),
        y: r3(y),
        w: r3(w),
        h: r3(h),
        tone: "mid"
      });
      y += h + gap;
    }
    return { shapes };
  }

  if (kind === "align" || kind === "align-self") {
    const widths = HEIGHT_RATIOS.map((f) => f * INNER_W);
    const mainSize = (INNER_H - MIN_GAP * (widths.length - 1)) / widths.length;
    if (kind === "align" && value === "center") guide = { axis: "x", at: r3(PAD + INNER_W / 2) };
    let y = PAD;
    widths.forEach((w, i) => {
      const self = kind === "align-self" && i === 1;
      const mode = self || kind === "align" ? value : "start";
      shapes.push({
        x: r3(PAD + crossOffset(mode, INNER_W, w)),
        y: r3(y),
        w: r3(w),
        h: r3(mainSize),
        tone: kind === "align" ? "mid" : self ? "hi" : "faint",
        dashed: self && value === "auto"
      });
      y += mainSize + MIN_GAP;
    });
    return { shapes, guide };
  }

  const colW = INNER_W * 0.29;
  const free = Math.max(0, INNER_W - colW * 2 - MIN_GAP);
  const packed = distribute(value, free, 2);
  const gap = MIN_GAP + packed.gap;
  const gutter = INNER_H * 0.055;
  const h = (INNER_H - gutter * 2) / 3;
  [3, 2].forEach((count, line) => {
    const x = PAD + packed.lead + line * (colW + gap);
    for (let i = 0; i < count; i += 1) {
      shapes.push({ x: r3(x), y: r3(PAD + i * (h + gutter)), w: r3(colW), h: r3(h), tone: "mid" });
    }
  });
  return { shapes };
}

const TONE_FILL: Record<GlyphTone, string> = {
  hi: "fill-ink group-hover:fill-brand-ink",
  mid: "fill-ink-dim group-hover:fill-brand-ink",
  faint: "fill-ink-muted group-hover:fill-brand-ink"
};

const TONE_STROKE: Record<GlyphTone, string> = {
  hi: "stroke-ink group-hover:stroke-brand-ink",
  mid: "stroke-ink-dim group-hover:stroke-brand-ink",
  faint: "stroke-ink-muted group-hover:stroke-brand-ink"
};

export function AlignmentGlyph(props: {
  kind: AlignmentKind;
  value: AlignmentValue;
  direction?: AlignmentDirection;
  width?: number;
  height?: number;
  className?: string;
}) {
  const { kind, value, direction = "row", width = GLYPH_W, height = GLYPH_H, className = "" } = props;
  const { shapes, guide } = alignmentGlyphGeometry(kind, value, direction);
  const roomy = width >= 32;
  const guideLine = guide
    ? guide.axis === "x"
      ? { x1: guide.at, y1: PAD, x2: guide.at, y2: GLYPH_H - PAD }
      : { x1: PAD, y1: guide.at, x2: GLYPH_W - PAD, y2: guide.at }
    : undefined;
  return (
    <svg
      viewBox={`0 0 ${GLYPH_W} ${GLYPH_H}`}
      width={width}
      height={height}
      aria-hidden="true"
      className={`flex-none ${className}`.trim()}
      style={{ display: "block" }}
    >
      {}
      <rect
        x={0.5}
        y={0.5}
        width={GLYPH_W - 1}
        height={GLYPH_H - 1}
        rx={2.5}
        strokeWidth={0.8}
        className="fill-none stroke-rule-strong group-hover:stroke-brand-ink"
      />
      {guideLine && roomy && (
        <line
          {...guideLine}
          strokeWidth={0.8}
          strokeDasharray="2.5 2"
          className="stroke-ink-muted group-hover:stroke-brand-ink"
        />
      )}
      {shapes.map((s, i) => (
        <rect
          key={i}
          x={s.x}
          y={s.y}
          width={s.w}
          height={s.h}
          rx={roomy ? 1.2 : 0.8}
          strokeWidth={0.8}
          strokeDasharray={s.dashed ? "2 1.6" : undefined}
          className={`${s.dashed ? "fill-none" : TONE_FILL[s.tone]} ${TONE_STROKE[s.tone]}`}
        />
      ))}
    </svg>
  );
}
