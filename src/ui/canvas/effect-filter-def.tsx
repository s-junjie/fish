import { VNode } from "preact";
import { DesignElement, DropShadowEffect, InnerShadowEffect, LayerBlurEffect, BlendMode } from "../../core/dsl/types";
import { InstanceBox } from "../../core/interactions/instance-inherit";
import { computeFilterRegion } from "./filter-region";
import { isNeutralColorFilter } from "../../core/dsl/color-filter";
import { appendColorFilterNodes } from "./color-filter-nodes";
import { cssPaintOrder } from "../../core/dsl/paint-stack";
import { parseBlendFlood } from "../../core/geometry/color-utils";
import { hasBackdropSurface, hasBlendOnlyFills, hasOwnInteriorFills, shadowSilhouette } from "./shadow-silhouette";
import { pushInnerShadow, pushMorphology, pushSilhouetteImage } from "./shadow-defs";
import { elementStrokes } from "./def-geometry";

export function renderEffectFilterDef(
  el: DesignElement,
  box: InstanceBox | null,
  pixelScale: number,
  defsPrefix = ""
): VNode | null {
  const activeEffects = (box?.effects ?? el.effects ?? []).filter(
    (ef) => ef.enabled !== false &&
      ef.type !== "tear"
  );
  const colorFilter = isNeutralColorFilter(el.adjust) ? undefined : el.adjust;
  if (activeEffects.length === 0 && !colorFilter) return null;

  const strokes = elementStrokes(el, box);
  let maxStrokeW = 0;
  for (const s of strokes) {
    if (!s || s.enabled === false) continue;
    if (typeof s.width === "number" && s.width > maxStrokeW) maxStrokeW = s.width;
  }
  const region = computeFilterRegion(
    box?.width ?? el.width ?? 100,
    box?.height ?? el.height ?? 100,
    activeEffects,
    Math.max(16, maxStrokeW * 2)
  );
  const placed = { x: el.x + region.x, y: el.y + region.y, width: region.width, height: region.height };

  let input = "SourceGraphic";
  const primitives: any[] = [];
  if (colorFilter) {
    input = appendColorFilterNodes(primitives, colorFilter, input, `cf-${el.id}`);
  }

  const hasInterior = hasOwnInteriorFills(el, box);

  const uiEffects = cssPaintOrder(activeEffects);
  const innerIndices = uiEffects
    .map((e, i) => (e.type === "inner-shadow" ? i : -1))
    .filter((i) => i !== -1);

  uiEffects.forEach((ef, idx) => {
    if (ef.type === "backdrop-blur") return;
    if (el.type === "text" && ef.type === "drop-shadow") return;
    if (ef.type === "drop-shadow") {
      const shadow = ef as DropShadowEffect;
      const blurResult = `fx-${idx}-drop-blur`;
      const offsetResult = `fx-${idx}-drop-offset`;
      const floodResult = `fx-${idx}-drop-flood`;
      const colorResult = `fx-${idx}-drop-color`;
      const mergeResult = `fx-${idx}-drop-merge`;
      const { floodColor, floodOpacity, effectiveBlendMode } = parseBlendFlood(shadow.color, shadow.blendMode);
      const blurVal = Math.max(0, shadow.blur ?? 4);
      const spread = shadow.spread ?? 0;
      const knockOutInterior =
        hasBackdropSurface(el, box) ||
        hasBlendOnlyFills(el, box) ||
        Boolean(shadow.blendMode && shadow.blendMode !== "normal");
      const silhouette =
        spread === 0 && (!knockOutInterior || hasInterior)
          ? null
          : shadowSilhouette(el, spread, !knockOutInterior, region, el, box);
      const spreadSource = silhouette
        ? pushSilhouetteImage(primitives, `fx-${idx}-drop-sil`, silhouette)
        : spread === 0
        ? "SourceAlpha"
        : pushMorphology(
            primitives,
            idx,
            "drop-spread",
            spread > 0 ? "dilate" : "erode",
            Math.abs(spread),
            "SourceAlpha",
            pixelScale
          );

      const useAlphaCut = knockOutInterior && spread === 0 && hasInterior;
      const reuseSpreadSilForCut = Boolean(knockOutInterior && spread === 0 && silhouette);
      const baseSil =
        knockOutInterior && !useAlphaCut && !reuseSpreadSilForCut
          ? shadowSilhouette(el, 0, false, region, el, box)
          : null;
      const needsCut = useAlphaCut || reuseSpreadSilForCut || Boolean(baseSil);
      const rawColorResult = needsCut ? `fx-${idx}-drop-raw-color` : colorResult;

      primitives.push(
        <feGaussianBlur
          key={blurResult}
          in={spreadSource}
          stdDeviation={blurVal / 2}
          result={blurResult}
        />,
        <feOffset
          key={offsetResult}
          in={blurResult}
          dx={shadow.offset?.x ?? 0}
          dy={shadow.offset?.y ?? 4}
          result={offsetResult}
        />,
        <feFlood key={floodResult} floodColor={floodColor} floodOpacity={floodOpacity} result={floodResult} />,
        <feComposite key={rawColorResult} in={floodResult} in2={offsetResult} operator="in" result={rawColorResult} />
      );

      if (useAlphaCut) {
        const alphaCutResult = `fx-${idx}-drop-cut-alpha`;
        primitives.push(
          <feComponentTransfer key={alphaCutResult} in="SourceAlpha" result={alphaCutResult}>
            <feFuncA type="linear" slope="255" intercept="0" />
          </feComponentTransfer>,
          <feComposite
            key={colorResult}
            in={rawColorResult}
            in2={alphaCutResult}
            operator="out"
            result={colorResult}
          />
        );
      } else if (reuseSpreadSilForCut) {
        primitives.push(
          <feComposite
            key={colorResult}
            in={rawColorResult}
            in2={spreadSource}
            operator="out"
            result={colorResult}
          />
        );
      } else if (baseSil) {
        const baseSilResult = pushSilhouetteImage(primitives, `fx-${idx}-drop-cut`, baseSil);
        primitives.push(
          <feComposite
            key={colorResult}
            in={rawColorResult}
            in2={baseSilResult}
            operator="out"
            result={colorResult}
          />
        );
      }

      if (effectiveBlendMode === "plus-lighter") {
        primitives.push(
          <feComposite
            key={mergeResult}
            in={input}
            in2={colorResult}
            operator="arithmetic"
            k2="1"
            k3="1"
            result={mergeResult}
          />
        );
      } else if (effectiveBlendMode && effectiveBlendMode !== "normal") {
        primitives.push(
          <feBlend
            key={mergeResult}
            in={input}
            in2={colorResult}
            mode={effectiveBlendMode as BlendMode}
            result={mergeResult}
          />
        );
      } else {
        primitives.push(
          <feMerge key={mergeResult} result={mergeResult}>
            <feMergeNode in={colorResult} />
            <feMergeNode in={input} />
          </feMerge>
        );
      }
      input = mergeResult;
    } else if (ef.type === "inner-shadow") {
      const innerPos = innerIndices.indexOf(idx);
      const targetIdx = innerPos >= 0 ? innerIndices[innerIndices.length - 1 - innerPos] : idx;
      const inner = uiEffects[targetIdx] as InnerShadowEffect;
      const baseSil =
        hasBackdropSurface(el, box) && !hasInterior
          ? shadowSilhouette(el, 0, false, region, el, box)
          : null;
      input = pushInnerShadow(
        primitives,
        idx,
        "in",
        input,
        inner.color,
        inner.offset?.x ?? 0,
        inner.offset?.y ?? 4,
        Math.max(0, inner.blur ?? 4),
        inner.spread ?? 0,
        "SourceAlpha",
        inner.blendMode,
        pixelScale,
        (inner.spread ?? 0) === 0 ? null : shadowSilhouette(el, -(inner.spread ?? 0), false, region, el, box),
        baseSil
      );
    } else if (ef.type === "layer-blur") {
      const layer = ef as LayerBlurEffect;
      const blurResult = `fx-${idx}-blur`;
      primitives.push(
        <feGaussianBlur
          key={blurResult}
          in={input}
          stdDeviation={Math.max(0, layer.blur ?? 4) / 2}
          result={blurResult}
        />
      );
      input = blurResult;
    } else if (ef.type === "liquid-glass") {
    }
  });

  if (primitives.length === 0) return null;

  return (
    <filter
      key={el.id}
      id={`${defsPrefix}filter_${el.id}`}
      filterUnits="userSpaceOnUse"
      x={placed.x}
      y={placed.y}
      width={placed.width}
      height={placed.height}
      colorInterpolationFilters="sRGB"
    >
      {primitives}
    </filter>
  );
}
