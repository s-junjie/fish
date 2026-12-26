import type { GradientStop, ImageCrop, ImagePaint, Paint, PaintStack, PatternAlignment, PatternMotif, PatternPaint, PatternTileType, ShaderPaint, ShaderParamValue } from "../types";
import { DEFAULT_SHADER_ID } from "../../shader/presets";
import { canonicalGradientStops, firstStopTokenId, gradientIsFlat } from "../gradient-stops";
import { isColorValue } from "../color-value";
import { clampCrop } from "../../geometry/image-crop";
import { asNumber, clamp, opacityValue, canonicalKey, isPlainObject, FIT_ALIASES, NormalizationRepair } from "./shared";
import { normalizeColorFilter } from "./text-sizing";
import { readBlendMode, reportRefusedBlendMode } from "./blend-mode";
import type { AuthoredNormalizeHooks } from "./authored-hooks";
import { PATTERN_ALIGNMENTS, PATTERN_MOTIFS, PATTERN_TILE_TYPES } from "../schema-enums";

const PATTERN_MOTIF_SET: ReadonlySet<string> = new Set(PATTERN_MOTIFS);

export function normalizePaintOpacity(raw: unknown): number | undefined {
  return opacityValue(raw);
}

function solidFromRamp(color: string, stops: GradientStop[] | undefined): Paint {
  const tokenId = firstStopTokenId(stops);
  return { type: "solid", color, ...(tokenId ? { tokenId } : {}) };
}

function gradientExtras(
  raw: Record<string, unknown>,
  stops: GradientStop[] | undefined
): { stops?: GradientStop[]; fromOffset?: number; toOffset?: number } {
  const fromOffset = asNumber(raw.fromOffset);
  const toOffset = asNumber(raw.toOffset);
  return {
    ...(stops && stops.length > 0 ? { stops } : {}),
    ...(fromOffset !== undefined ? { fromOffset: clamp(fromOffset, 0, 1) } : {}),
    ...(toOffset !== undefined ? { toOffset: clamp(toOffset, 0, 1) } : {})
  };
}

function centerAndAngle(raw: Record<string, unknown>): {
  center?: { x: number; y: number };
  angle?: number;
} {
  const rawCenter = isPlainObject(raw.center) ? raw.center : undefined;
  const cx = rawCenter ? asNumber(rawCenter.x) : undefined;
  const cy = rawCenter ? asNumber(rawCenter.y) : undefined;
  const rawAngle = asNumber(raw.angle);
  return {
    ...(cx !== undefined && cy !== undefined ? { center: { x: clamp(cx, 0, 1), y: clamp(cy, 0, 1) } } : {}),
    ...(rawAngle !== undefined && rawAngle !== 0 ? { angle: ((rawAngle % 360) + 360) % 360 } : {})
  };
}

function ellipseExtras(raw: Record<string, unknown>): {
  center?: { x: number; y: number };
  radius?: number;
  rx?: number;
  ry?: number;
  angle?: number;
} {
  const radius = asNumber(raw.radius);
  let rx = asNumber(raw.rx);
  let ry = asNumber(raw.ry);
  if (rx === undefined && ry === undefined && radius !== undefined) {
    rx = Math.max(0, radius);
    ry = rx;
  }
  if (rx !== undefined && ry === undefined) ry = rx;
  if (ry !== undefined && rx === undefined) rx = ry;
  if (rx !== undefined) rx = Math.max(0, rx);
  if (ry !== undefined) ry = Math.max(0, ry);
  const syncedRadius = rx !== undefined && rx === ry ? rx : undefined;
  const { center, angle } = centerAndAngle(raw);
  return {
    ...(center !== undefined ? { center } : {}),
    ...(syncedRadius !== undefined ? { radius: syncedRadius } : {}),
    ...(rx !== undefined ? { rx } : {}),
    ...(ry !== undefined ? { ry } : {}),
    ...(angle !== undefined ? { angle } : {})
  };
}

function fractionPoint(raw: unknown): { x: number; y: number } | undefined {
  if (!isPlainObject(raw)) return undefined;
  const x = asNumber(raw.x);
  const y = asNumber(raw.y);
  return x !== undefined && y !== undefined ? { x, y } : undefined;
}

export function normalizeImageCrop(
  raw: unknown,
  path?: string,
  repairs?: NormalizationRepair[]
): ImageCrop | undefined {
  if (raw === undefined || raw === null) return undefined;
  const refuse = (message: string) => {
    if (path && repairs) repairs.push({ kind: "image", path: `${path}/crop`, message });
    return undefined;
  };
  if (!isPlainObject(raw)) return refuse("crop must be an object and was dropped");
  const x = asNumber(raw.x);
  const y = asNumber(raw.y);
  if (x === undefined || y === undefined) {
    return refuse("crop has no numeric x/y and was dropped");
  }
  const rawScale = asNumber(raw.scale);
  const scale = rawScale === undefined ? 1 : rawScale;
  if (!(scale > 0)) {
    return refuse(`crop scale ${JSON.stringify(rawScale)} is not a positive number and was dropped`);
  }
  const rotation = asNumber(raw.rotation ?? raw.angle);
  return clampCrop({ x, y, scale, ...(rotation !== undefined ? { rotation } : {}) });
}

export interface PaintBox {
  width: number;
  height: number;
}

export function normalizePaint(
  raw: unknown,
  path?: string,
  repairs?: NormalizationRepair[],
  authoredHooks?: AuthoredNormalizeHooks,
  box?: PaintBox
): Paint | undefined {
  const paint = normalizePaintInner(raw, path, repairs, authoredHooks, box);
  if (!paint || !isPlainObject(raw)) return paint;

  const opacity = normalizePaintOpacity(raw.opacity ?? raw.alpha);
  if (opacity !== undefined) (paint as Paint).opacity = opacity;
  if (typeof raw.enabled === "boolean") (paint as Paint).enabled = raw.enabled;
  const adjustment = normalizeColorFilter(raw.adjust, path ? `${path}/adjust` : undefined, repairs, "paint");

  if (adjustment) {
    if (paint.type === "image") (paint as ImagePaint).adjust = adjustment;
    else if (path && repairs) {
      repairs.push({
        kind: "paint",
        path: `${path}/adjust`,
        message: `adjust is read on an image layer only; it was dropped from this ${paint.type} layer`
      });
    }
  }
  return paint;
}

export function normalizePaintInner(
  raw: unknown,
  path?: string,
  repairs?: NormalizationRepair[],
  authoredHooks?: AuthoredNormalizeHooks,
  box?: PaintBox
): Paint | undefined {

  const readColor = (value: unknown, key: string): string | undefined => {
    if (typeof value !== "string" || !value.trim()) return undefined;
    const trimmed = value.trim();
    if (isColorValue(trimmed)) return trimmed;
    repairs?.push({
      kind: "paint",
      path: path ? `${path}/${key}` : key,
      message: `${JSON.stringify(trimmed)} is not a CSS colour — SVG would paint it black, so it was dropped. Write "#RRGGBB", a colour function, or a $token`
    });
    return undefined;
  };
  const readStops = (paint: Record<string, unknown>) =>
    canonicalGradientStops(paint.stops, path ? `${path}/stops` : undefined, repairs);

  if (typeof raw === "string" && raw.trim()) {
    const trimmed = raw.trim();
    if (authoredHooks && /^(?:repeating-)?(?:linear|radial|conic)-gradient\(/i.test(trimmed)) {
      const w = box && box.width > 0 ? box.width : 100;
      const h = box && box.height > 0 ? box.height : 100;
      const parsed = authoredHooks.paintFromBackgroundImage(trimmed, w, h);
      if (parsed) return parsed;
    }
    const urlMatch = trimmed.match(/^url\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s]+))\s*\)(.*)$/i);
    if (urlMatch) {
      const target = (urlMatch[1] ?? urlMatch[2] ?? urlMatch[3] ?? "").trim();
      const tail = (urlMatch[4] ?? "").toLowerCase();
      const stripped = target.replace(/^(?:#|asset:)/i, "");
      if (
        /^[A-Za-z0-9_-]+$/.test(stripped) &&
        !/\.(?:png|jpe?g|webp|gif|svg|avif|bmp|ico)$/i.test(stripped)
      ) {
        const fit: "cover" | "contain" | "fill" = /\bcontain\b/.test(tail)
          ? "contain"
          : /\bfill\b/.test(tail)
            ? "fill"
            : "cover";
        return { type: "image", assetId: stripped, fit };
      }
      repairs?.push({
        kind: "paint",
        path: path ? `${path}/image` : "image",
        message:
          'background url(...) cannot inline external or file images directly; register it in doc.assets[] (via "fish assets import/search") and use fills: [{ type: "image", assetId: "<id>", fit: "cover" }] (or background: "url(<assetId>)")'
      });
      return undefined;
    }
    const colour = readColor(trimmed, "color");
    return colour ? { type: "solid", color: colour } : undefined;
  }
  if (!isPlainObject(raw)) return undefined;

  const type = typeof raw.type === "string" ? raw.type.toLowerCase() : undefined;
  const blend = readBlendMode(raw);
  if (path && repairs) reportRefusedBlendMode(blend, "paint", `${path}/blendMode`, repairs);
  const withBlend = <T extends Paint>(paint: T): T => (blend.mode ? { ...paint, blendMode: blend.mode } : paint);

  if (type === "linear-gradient" || type === "gradient" || type === "lineargradient") {
    const stops = readStops(raw);
    const from = readColor(raw.from, "from") || readColor(raw.start, "start") || stops?.[0]?.color;
    const to = readColor(raw.to, "to") || readColor(raw.end, "end") || stops?.[stops.length - 1]?.color;

    if (from && to) {

      if (stops ? gradientIsFlat(stops) : from === to) {
        return withBlend(solidFromRamp(from, stops));
      }

      const startPoint = fractionPoint(raw.start);
      const endPoint = fractionPoint(raw.end);
      let endPointPair: { start: { x: number; y: number }; end: { x: number; y: number }; angle: number } | undefined;
      if (startPoint && endPoint) {
        const deg = (Math.atan2(endPoint.x - startPoint.x, -(endPoint.y - startPoint.y)) * 180) / Math.PI;
        endPointPair = {
          start: startPoint,
          end: endPoint,
          angle: Math.round(((deg % 360) + 360) % 360) % 360
        };
      }
      return withBlend({
        type: "linear-gradient",
        from,
        to,
        angle: asNumber(raw.angle) ?? 90,
        ...gradientExtras(raw, stops),
        ...endPointPair
      });
    }

    const fallback = from || to;
    if (fallback) return withBlend({ type: "solid", color: fallback });
    return undefined;
  }

  const normalizeRadialLikeGradient = (
    kind: "radial-gradient" | "angular-gradient" | "diamond-gradient"
  ): Paint | undefined => {
    const stops = readStops(raw);
    const from =
      readColor(raw.from, "from") ||
      readColor(raw.inner, "inner") ||
      (kind === "radial-gradient" ? readColor(raw.center, "center") : undefined) ||
      stops?.[0]?.color;
    const to =
      readColor(raw.to, "to") ||
      readColor(raw.outer, "outer") ||
      (kind === "radial-gradient" ? readColor(raw.edge, "edge") : undefined) ||
      stops?.[stops.length - 1]?.color;
    if (!from && !to) return undefined;
    if (from && to && (stops ? !gradientIsFlat(stops) : from !== to)) {
      const extras = kind === "angular-gradient" ? centerAndAngle(raw) : ellipseExtras(raw);
      return withBlend({
        type: kind,
        from,
        to,
        ...gradientExtras(raw, stops),
        ...extras
      } as Paint);
    }
    return withBlend(solidFromRamp(from ?? (to as string), stops));
  };

  if (type === "radial-gradient" || type === "radialgradient" || type === "radial") {
    return normalizeRadialLikeGradient("radial-gradient");
  }

  if (type === "angular-gradient" || type === "angulargradient" || type === "angular" || type === "conic-gradient" || type === "conic") {
    return normalizeRadialLikeGradient("angular-gradient");
  }

  if (type === "diamond-gradient" || type === "diamondgradient" || type === "diamond") {
    return normalizeRadialLikeGradient("diamond-gradient");
  }

  if (type === "pattern" || type === "pattern-fill" || type === "patternfill") {
    const foreground =
      (typeof raw.foreground === "string" && raw.foreground) ||
      (typeof raw.color === "string" && raw.color) ||
      undefined;
    const background =
      (typeof raw.background === "string" && raw.background) ||
      undefined;
    if (!foreground && !background) return undefined;

    const motifRaw = typeof raw.motif === "string" ? canonicalKey(raw.motif) : "";
    const motif = PATTERN_MOTIF_SET.has(motifRaw) ? (motifRaw as PatternMotif) : undefined;
    if (!motif) {
      repairs?.push({
        kind: "paint",
        path: `${path}/motif`,
        message: `motif "${String(raw.motif ?? "")}" is not one of ${PATTERN_MOTIFS.join(" | ")}`
      });
    }

    const tileTypeRaw = typeof raw.tileType === "string" ? canonicalKey(raw.tileType) : "rectangular";
    const tileType = (PATTERN_TILE_TYPES as readonly string[]).includes(tileTypeRaw)
      ? (tileTypeRaw as PatternTileType)
      : "rectangular";

    const rawAlignment = typeof raw.alignment === "string" ? canonicalKey(raw.alignment) : "start";
    const alignment = (PATTERN_ALIGNMENTS as readonly string[]).includes(rawAlignment)
      ? (rawAlignment as PatternAlignment)
      : "start";

    const tileRaw = isPlainObject(raw.tile) ? raw.tile : isPlainObject(raw.cell) ? raw.cell : undefined;
    const tileWidth = (tileRaw ? asNumber(tileRaw.width) : undefined) ?? asNumber(raw.width);
    const tileHeight = (tileRaw ? asNumber(tileRaw.height) : undefined) ?? asNumber(raw.height);
    const cell = {
      width: Math.max(1, tileWidth ?? 16),
      height: Math.max(1, tileHeight ?? 16)
    };

    const spacingRaw = isPlainObject(raw.spacing) ? raw.spacing : undefined;
    const spacingX = spacingRaw ? asNumber(spacingRaw.x) : undefined;
    const spacingY = spacingRaw ? asNumber(spacingRaw.y) : undefined;

    const scale = asNumber(raw.scale);
    const angle = asNumber(raw.angle);
    const weight = asNumber(raw.weight);

    return withBlend({
      type: "pattern",
      motif: motif ?? "dots",
      tile: cell,
      tileType,
      alignment,
      foreground: foreground ?? background!,
      ...(background ? { background } : {}),
      ...(scale !== undefined && scale > 0 ? { scale } : {}),
      ...(spacingX !== undefined || spacingY !== undefined
        ? { spacing: { ...(spacingX !== undefined ? { x: Math.max(0, spacingX) } : {}), ...(spacingY !== undefined ? { y: Math.max(0, spacingY) } : {}) } }
        : {}),
      ...(angle !== undefined ? { angle: ((angle % 360) + 360) % 360 } : {}),
      ...(weight !== undefined ? { weight: Math.max(0, weight) } : {})
    } satisfies PatternPaint);
  }

  if (type === "shader" || type === "shader-fill" || type === "shaderfill") {
    const shader = typeof raw.shader === "string" && raw.shader.trim() ? raw.shader.trim() : DEFAULT_SHADER_ID;
    let params: Record<string, ShaderParamValue> | undefined;
    if (isPlainObject(raw.params)) {
      const cleaned: Record<string, ShaderParamValue> = {};
      for (const [k, v] of Object.entries(raw.params)) {
        if (!k) continue;
        if (typeof v === "number" && Number.isFinite(v)) {
          cleaned[k] = v;
        } else if (typeof v === "string" && v.trim()) {
          cleaned[k] = v.trim();
        } else if (
          Array.isArray(v) &&
          v.length === 2 &&
          typeof v[0] === "number" &&
          typeof v[1] === "number" &&
          Number.isFinite(v[0]) &&
          Number.isFinite(v[1])
        ) {
          cleaned[k] = [v[0], v[1]];
        }
      }
      if (Object.keys(cleaned).length > 0) params = cleaned;
    }
    const seed = asNumber(raw.seed);
    const time = asNumber(raw.time);
    const speed = asNumber(raw.speed);
    return withBlend({
      type: "shader",
      shader,
      ...(params ? { params } : {}),
      ...(seed !== undefined ? { seed: Math.max(0, Math.round(seed)) } : {}),
      ...(time !== undefined ? { time } : {}),
      ...(speed !== undefined ? { speed: Math.max(0, speed) } : {})
    } satisfies ShaderPaint);
  }

  if (type === "image") {
    const assetId =
      (typeof raw.assetId === "string" && raw.assetId) ||
      (typeof raw.asset === "string" && raw.asset) ||
      (typeof raw.src === "string" && raw.src) ||
      undefined;
    if (assetId) {
      const fitRaw = typeof raw.fit === "string" ? canonicalKey(raw.fit) : undefined;
      if (fitRaw && !FIT_ALIASES[fitRaw]) {

        repairs?.push({
          kind: "paint",
          path: `${path}/fit`,
          message: `fit "${raw.fit}" is not supported (${Object.keys(FIT_ALIASES).join(" | ")}); defaulted to "cover"`
        });
      }
      const resolvedFit = (fitRaw && FIT_ALIASES[fitRaw]) || "cover";
      const fpRaw = raw.focalPoint;
      const fp = isPlainObject(fpRaw) ? fpRaw : undefined;
      const fx = fp ? asNumber(fp.x) : undefined;
      const fy = fp ? asNumber(fp.y) : undefined;
      const crop = normalizeImageCrop(raw.crop, path, repairs);
      const effectiveFit = authoredHooks && crop && resolvedFit !== "crop" ? "crop" : resolvedFit;
      if (authoredHooks && crop && resolvedFit !== "crop") {
        repairs?.push({
          kind: "paint",
          path: `${path}/fit`,
          severity: "info",
          message: `image fill supplied "crop" with fit "${resolvedFit}"; promoted fit to "crop" (for simple cover alignment, use "focalPoint": { x, y })`
        });
      }
      return withBlend({
        type: "image",
        assetId,
        fit: effectiveFit,
        ...(fx !== undefined && fy !== undefined
          ? { focalPoint: { x: clamp(fx, 0, 1), y: clamp(fy, 0, 1) } }
          : {}),
        ...(crop ? { crop } : {})
      });
    }
    return undefined;
  }

  const tokenId =
    typeof raw.tokenId === "string" && raw.tokenId.trim() ? raw.tokenId.trim() : undefined;
  const drafted = typeof raw.color === "string" ? raw.color : undefined;

  const color = tokenId ? drafted : readColor(drafted, "color");
  if (color) {
    return withBlend({ type: "solid", color, ...(tokenId ? { tokenId } : {}) });
  }

  return undefined;
}

export function normalizePaintStackEntries(
  raw: unknown,
  path: string,
  repairs: NormalizationRepair[],
  authoredHooks?: AuthoredNormalizeHooks,
  box?: PaintBox
): PaintStack | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: PaintStack = [];
  raw.forEach((entry, index) => {
    const paint = normalizePaint(entry, `${path}/${index}`, repairs, authoredHooks, box);
    if (paint) {
      out.push(paint);
    } else if (entry !== null && entry !== undefined && entry !== "") {
      repairs.push({
        kind: "paint",
        path: `${path}/${index}`,
        message: "paint entry is not a recognisable paint; dropped"
      });
    }
  });
  return out.length > 0 ? out : undefined;
}

export function normalizeFillStack(
  el: Record<string, unknown>,
  path: string,
  repairs: NormalizationRepair[],
  authoredHooks?: AuthoredNormalizeHooks,
  box?: PaintBox
): PaintStack | undefined {
  const out: PaintStack = [];

  if (Array.isArray(el.fills) && el.fills.length === 0) {
    return [];
  }

  const fromFills = normalizePaintStackEntries(el.fills, `${path}/fills`, repairs, authoredHooks, box);
  if (fromFills && fromFills.length > 0) {
    return fromFills;
  }

  for (const alias of ["backgroundColor", "background-color", "background", "background-image", "color"] as const) {
    const raw = el[alias];
    if (raw === undefined || raw === null) continue;

    const layers = typeof raw === "string" && authoredHooks ? authoredHooks.backgroundLayers(raw) : [raw];
    if (layers.length === 0) continue;
    const paints: Paint[] = [];
    for (let i = layers.length - 1; i >= 0; i--) {
      const paint = normalizePaint(layers[i], `${path}/${alias}`, repairs, authoredHooks, box);
      if (paint) paints.push(paint);
    }
    if (paints.length > 0) {
      if ((alias !== "background" && alias !== "color") || layers.length > 1) {
        repairs.push({
          kind: "paint",
          path: `${path}/${alias}`,
          severity: "info",
          message: `"${alias}" absorbed into the fills stack${layers.length > 1 ? ` (${layers.length} layers)` : ""}`
        });
      }
      out.push(...paints);
      return out;
    }

    return undefined;
  }

  return out.length > 0 ? out : undefined;
}
