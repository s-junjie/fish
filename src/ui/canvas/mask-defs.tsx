import {
  DesignElement,
  Paint,
  PaintStack,
  TextElement,
  PathElement,
  RectElement
} from "../../core/dsl/types";
import { getGradientStops, getShapeLocalPath, isGradientPaint } from "../../core/geometry/gradient-utils";
import { compileVectorNetwork } from "../../core/geometry/vector-network";
import { compileBooleanElement } from "../../core/geometry/boolean-compile";
import { rectToPathData } from "../../core/compile";
import { paintLayerIndex, topPaint } from "../../core/dsl/paint-stack";
import { elementPivot, elementTransformMatrix } from "../../core/geometry/transforms";
import {
  identityMatrix,
  matrixToSvg,
  multiply,
  translation,
  type Matrix2D
} from "../../core/geometry/matrix";
import { resolvedPaintStack, type InstanceBox } from "../../core/interactions/instance-inherit";
import { CANVAS_MASK_KEEP } from "./canvas-colors";
import { resolveStack } from "../../core/font-stack";
import { parseColorAlpha } from "../../core/geometry/color-utils";

const ALPHA_TO_LUMINANCE = "0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 1 0";

const LUMINANCE_INVERT = "-1 0 0 0 1  0 -1 0 0 1  0 0 -1 0 1  0 0 0 1 0";

function isInverted(el: DesignElement): boolean {
  return el.maskInvert === true && (el.maskMode ?? "alpha") === "luminance";
}

export interface MaskCoveragePaint {

  paint: Paint;
  index: number;
}

function alphaFraction(color: string): number {
  const v = color.trim();
  if (/^#[0-9a-fA-F]{8}$/.test(v)) return parseInt(v.slice(7, 9), 16) / 255;
  if (/^#[0-9a-fA-F]{4}$/.test(v)) return parseInt(v[4] + v[4], 16) / 255;
  return parseColorAlpha(color).alphaPct / 100;
}

function coverageGrey(color: string, scale: number): string {
  const level = Math.round(Math.min(1, Math.max(0, alphaFraction(color) * scale)) * 255);
  const hex = level.toString(16).padStart(2, "0").toUpperCase();
  return `#${hex}${hex}${hex}`;
}

export function maskCoveragePaint(
  el: DesignElement,
  fills: PaintStack | undefined,
  box: InstanceBox | null = null
): MaskCoveragePaint | null {

  if (el.type === "text" || (el.maskMode ?? "alpha") === "luminance") return null;

  if (maskLayerBlur(el, box) > 0) return null;
  const active = (fills ?? []).filter((f) => f && f.enabled !== false);
  if (active.length !== 1) return null;
  const fill = active[0];
  if (!isGradientPaint(fill)) return null;

  if (fill.blendMode === "plus-lighter" || fill.blendMode === "color-burn") return null;

  const scale = typeof fill.opacity === "number" ? fill.opacity : 1;
  const stops = getGradientStops(fill).map((s) => ({
    color: coverageGrey(s.color, scale),
    offset: s.offset
  }));
  return {
    index: paintLayerIndex(fills, fill, 0),
    paint: {
      ...fill,
      from: coverageGrey((fill as { from?: string }).from ?? "#FFFFFF", scale),
      to: coverageGrey((fill as { to?: string }).to ?? "#FFFFFF", scale),
      stops
    } as Paint
  };
}

export interface MaskDefOptions {

  box: InstanceBox | null;

  fills: PaintStack;
}

interface MaskShape {
  d: string;
  m: Matrix2D;
  clipRule?: "evenodd" | "nonzero";
}

function matOf(el: DesignElement): Matrix2D {
  const pivot = elementPivot(el);
  return multiply(elementTransformMatrix(el, pivot.x, pivot.y), translation(el.x, el.y));
}

function instanceBoxPath(el: DesignElement, box: InstanceBox | null): string | null {
  if (el.type !== "instance" || !box) return null;
  return rectToPathData({
    width: box.width,
    height: box.height,
    borderRadius: box.borderRadius,
    cornerSmoothing: box.cornerSmoothing,
    borderRadiusY: box.borderRadiusY
  } as RectElement);
}

function ownGeometry(el: DesignElement, box: InstanceBox | null): MaskShape[] | null {
  if (el.type === "boolean") {
    const compiled = compileBooleanElement(el);
    return compiled.d ? [{ d: compiled.d, m: identityMatrix(), clipRule: "evenodd" }] : null;
  }
  if (!box && el.type === "path" && (el as PathElement).network) {
    const compiled = compileVectorNetwork((el as PathElement).network!);
    if (compiled.fillRegions.length > 0) {
      return compiled.fillRegions.map((r) => ({ d: r.d, m: identityMatrix(), clipRule: r.fillRule }));
    }
    return compiled.outlineD
      ? [{ d: compiled.outlineD, m: identityMatrix(), clipRule: (el as PathElement).fillRule }]
      : null;
  }
  const d = instanceBoxPath(el, box) ?? getShapeLocalPath(el);
  if (!d) return null;
  return [{ d, m: identityMatrix(), clipRule: el.type === "path" ? (el as PathElement).fillRule : undefined }];
}

function contentsGeometry(el: DesignElement, box: InstanceBox | null): MaskShape[] | null {
  const children = (el as { children?: DesignElement[] }).children;
  if (!children?.length) return null;
  const out: MaskShape[] = [];
  for (const child of children) {

    if (child.visible === false) continue;
    const sub = shapeGeometry(child, null);
    if (!sub) return null;
    const m = matOf(child);
    for (const s of sub) out.push({ ...s, m: multiply(m, s.m) });
  }
  return out.length > 0 ? out : null;
}

function shapeGeometry(el: DesignElement, box: InstanceBox | null): MaskShape[] | null {
  if (el.type === "text") {

    const outline = (el as TextElement).outline;
    return outline?.d ? [{ d: outline.d, m: identityMatrix(), clipRule: outline.fillRule }] : null;
  }
  if (el.type === "html" || el.type === "video") return null;
  if (el.type !== "boolean" && (el as { children?: DesignElement[] }).children?.length) {
    const inner = contentsGeometry(el, null);
    if (inner) return inner;
  }
  return ownGeometry(el, box);
}

function maskGeometry(el: DesignElement, fills: PaintStack, box: InstanceBox | null): MaskShape[] | null {
  const active = fills.filter((f) => f && f.enabled !== false);
  return active.length > 0 ? ownGeometry(el, box) : shapeGeometry(el, box);
}

export function maskLayerBlur(el: DesignElement, box: InstanceBox | null = null): number {
  const effects = (box ? box.effects : el.effects) || [];
  let maxBlur = 0;
  for (const ef of effects) {
    if (ef.enabled === false) continue;
    if (ef.type === "layer-blur" && typeof ef.blur === "number" && ef.blur > maxBlur) {
      maxBlur = ef.blur;
    }
  }
  return maxBlur;
}

export function maskIsClip(el: DesignElement, box: InstanceBox | null = null): boolean {
  return clipShapes(el, box) !== null;
}

function clipShapes(el: DesignElement, box: InstanceBox | null): MaskShape[] | null {

  if (isInverted(el)) return null;
  if (typeof el.opacity === "number" && el.opacity <= 0) return [];
  if (typeof el.opacity === "number" && el.opacity < 1) return null;
  if (maskLayerBlur(el, box) > 0) return null;
  const fills = resolvedPaintStack(el, box);
  const active = fills.filter((f) => f && f.enabled !== false);
  if (active.length > 0 && active.every((f) => typeof f.opacity === "number" && f.opacity <= 0)) {
    return [];
  }

  if (!active.every((f) => f.type === "solid" && (f.opacity ?? 1) === 1)) return null;

  if (el.maskMode === "luminance" && !active.every((f) => f.type === "solid" && String(f.color).toUpperCase() === CANVAS_MASK_KEEP)) {
    return null;
  }
  const geo = maskGeometry(el, fills, box);
  if (!geo) return null;
  const m = matOf(el);
  return geo.map((s) => ({ ...s, m: multiply(m, s.m) }));
}

export function maskClipDef(el: DesignElement, box: InstanceBox | null = null, defsPrefix = ""): preact.VNode | null {
  const shapes = clipShapes(el, box);
  if (!shapes) return null;
  return (
    <clipPath id={`${defsPrefix}clip_mask_${el.id}`} clipPathUnits="userSpaceOnUse">
      {shapes.map((s, i) => (
        <path key={i} d={s.d} transform={matrixToSvg(s.m)} clipRule={s.clipRule} />
      ))}
    </clipPath>
  );
}

function maskRegion(
  el: DesignElement,
  box: InstanceBox | null = null
): { x: number; y: number; width: number; height: number } {
  const blur = maskLayerBlur(el, box);
  const w = Math.max(64, box ? box.width : el.width || 64);
  const h = Math.max(64, box ? box.height : el.height || 64);
  const rotPad = el.rotation ? Math.ceil(Math.hypot(w, h) * 0.5) : 0;

  const shearPad = Math.ceil(
    Math.abs(h * Math.tan(((el.skewX || 0) * Math.PI) / 180)) +
      Math.abs(w * Math.tan(((el.skewY || 0) * Math.PI) / 180))
  );

  const pad = Math.ceil(blur * 2) + rotPad + shearPad + 16;
  const minX = Math.floor(Math.min(0, el.x) - pad);
  const minY = Math.floor(Math.min(0, el.y) - pad);
  const maxX = Math.ceil(Math.max(w, el.x + w) + pad);
  const maxY = Math.ceil(Math.max(h, el.y + h) + pad);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function maskLayerDef(
  el: DesignElement,
  opts: MaskDefOptions,
  defsPrefix = ""
): preact.VNode {
  const opacity = typeof el.opacity === "number" ? el.opacity : 1;
  const inverted = isInverted(el);
  const blur = maskLayerBlur(el, opts.box);
  const region = maskRegion(el, opts.box);
  const coverage = maskCoveragePaint(el, opts.fills, opts.box);

  const filtered = !coverage && (inverted || el.maskMode !== "luminance" || blur > 0);

  return (
    <mask
      id={`${defsPrefix}mask_layer_${el.id}`}
      maskUnits="userSpaceOnUse"
      x={region.x}
      y={region.y}
      width={region.width}
      height={region.height}
    >
      <g opacity={opacity < 1 ? opacity : undefined} filter={filtered ? `url(#${defsPrefix}maskalpha_${el.id})` : undefined}>
        <g transform={matrixToSvg(matOf(el))}>
          {maskContent(el, opts, coverage, defsPrefix)}
        </g>
      </g>
    </mask>
  );
}

function maskContent(
  el: DesignElement,
  opts: MaskDefOptions,
  coverage: MaskCoveragePaint | null = null,
  defsPrefix = ""
): preact.VNode {
  const { box, fills } = opts;
  const active = fills.filter((f) => f && f.enabled !== false);

  const shapeLocalD = instanceBoxPath(el, box) ?? getShapeLocalPath(el);

  const layerIndex = (f: Paint, fallback: number): number => paintLayerIndex(fills, f, fallback);

  if (el.type === "text") {

    const style = (el as TextElement).style;
    const top = topPaint(active);
    const fill =
      (top && top.type === "solid"
        ? top.color
        : top && (isGradientPaint(top))
          ? `url(#${defsPrefix}grad_fill_${el.id}_${layerIndex(top, 0)})`
          : undefined) ||
      CANVAS_MASK_KEEP;
    return (
      <text
        x={0}
        y={style?.fontSize || 24}
        fontSize={style?.fontSize || 24}
        fontFamily={resolveStack(style?.fontFamily)}
        fontWeight={style?.fontWeight || 400}
        fill={fill}
        fillOpacity={typeof top?.opacity === "number" ? top.opacity : 1}
      >
        {(el as TextElement).content}
      </text>
    );
  }

  if (active.length === 0) {

    const geo = shapeGeometry(el, box);
    return geo ? (
      <>
        {geo.map((s, i) => (
          <path key={i} d={s.d} fill={CANVAS_MASK_KEEP} transform={matrixToSvg(s.m)} clipRule={s.clipRule} fillRule={s.clipRule} />
        ))}
      </>
    ) : (
      <path d={shapeLocalD} fill={CANVAS_MASK_KEEP} />
    );
  }

  return (
    <>
      {active.map((f, idx) => {
        let fillVal = "none";
        const folded = coverage && coverage.index === layerIndex(f, idx);
        if (f.type === "solid") {
          fillVal = f.color;
        } else if (isGradientPaint(f)) {
          fillVal = folded
            ? `url(#${defsPrefix}grad_mask_${el.id}_${coverage.index})`
            : `url(#${defsPrefix}grad_fill_${el.id}_${layerIndex(f, idx)})`;
        } else if (f.type === "image") {
          fillVal = `url(#${defsPrefix}pat_${el.id}_${layerIndex(f, idx)})`;
        } else if (f.type === "pattern") {
          fillVal = `url(#${defsPrefix}pat_${el.id}_${layerIndex(f, idx)})`;
        }
        return (
          <path
            key={idx}
            d={shapeLocalD}
            fill={fillVal}
            fillOpacity={folded ? 1 : typeof f.opacity === "number" ? f.opacity : 1}
            fillRule={el.type === "boolean" ? "evenodd" : el.type === "path" ? (el as PathElement).fillRule : undefined}
          />
        );
      })}
    </>
  );
}

export function maskAlphaFilterDef(
  el: DesignElement,
  box: InstanceBox | null = null,
  fills?: PaintStack,
  defsPrefix = ""
): preact.VNode | null {

  if (fills && maskCoveragePaint(el, fills, box)) return null;
  const blur = maskLayerBlur(el, box);

  const matrix =
    el.maskMode === "luminance" ? (isInverted(el) ? LUMINANCE_INVERT : null) : ALPHA_TO_LUMINANCE;
  if (!matrix && blur <= 0) return null;
  const region = maskRegion(el, box);
  const filterProps = {
    id: `${defsPrefix}maskalpha_${el.id}`,
    filterUnits: "userSpaceOnUse" as const,
    x: region.x,
    y: region.y,
    width: region.width,
    height: region.height,
    colorInterpolationFilters: "sRGB" as const
  };

  if (!matrix) return <filter {...filterProps}><feGaussianBlur stdDeviation={blur / 2} /></filter>;

  return (
    <filter {...filterProps}>
      {blur > 0 ? (
        <>
          <feColorMatrix type="matrix" values={matrix} result="mask_alpha" />
          <feGaussianBlur in="mask_alpha" stdDeviation={blur / 2} />
        </>
      ) : (
        <feColorMatrix type="matrix" values={matrix} />
      )}
    </filter>
  );
}

export function maskBackdropClip(
  maskEl: DesignElement,
  box: InstanceBox | null = null
): { x: number; y: number; width: number; height: number; clipD: string; transform?: string } | null {

  if (isInverted(maskEl)) return null;
  const w = Math.max(1, box ? box.width : maskEl.width);
  const h = Math.max(1, box ? box.height : maskEl.height);
  const clipD = instanceBoxPath(maskEl, box) ?? getShapeLocalPath(maskEl);
  if (!clipD) return null;
  const pivot = elementPivot(maskEl, w, h);
  const transform = maskEl.rotation ? `rotate(${maskEl.rotation} ${pivot.x} ${pivot.y})` : undefined;
  return { x: maskEl.x, y: maskEl.y, width: w, height: h, clipD, transform };
}
