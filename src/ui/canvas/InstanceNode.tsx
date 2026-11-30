import type { VNode } from "preact";
import { BackdropBlurEffect, ComponentElement, DesignElement, Effect, InstanceElement, LiquidGlassEffect, RectElement } from "../../core/dsl/types";
import { paintLayerIndex } from "../../core/dsl/paint-stack";
import { isNeutralColorFilter } from "../../core/dsl/color-filter";
import { cssBlurFilter } from "../../core/css-encode";
import { rectToPathData } from "../../core/compile";
import { cornerRadiiXYOf } from "../../core/geometry/shape-path";
import { resolveStrokeWeights, strokeDashAttrs } from "../../core/geometry/stroke-utils";
import { resolveInstanceChildren } from "../../core/interactions/instance-resolve";
import { activeInstanceFills, InstanceBox } from "../../core/interactions/instance-inherit";
import { renderNonUniformStroke } from "./non-uniform-stroke";
import { shadowLodMarks } from "./shadow-lod";
import type { NodeRenderContext } from "./SvgElementRenderer";
import { bakeGlass, glassBackdropCss } from "./liquid-glass";
import { backdropShapeStyle } from "./backdrop-shape";
import { isGradientPaint } from "../../core/geometry/gradient-utils";
import { resolveSolidPaintBlend } from "./SvgShapeNode";
import { CANVAS_MEASURE, CANVAS_ON_SELECT, withAlpha } from "./canvas-colors";
import { childScrollOffset } from "../../core/geometry/scroll-bounds";
import { clipsAxes, resolveOverflow } from "../../core/dsl/overflow";
import { scopedDefId, scopedDefUrl } from "./defs-prefix";
import { isContainerFillOccluded, topmostOpaqueFillIndex } from "./fill-occlusion";

export interface InstanceNodeProps {
  el: InstanceElement;
  master: ComponentElement | null;
  box: InstanceBox | null;
  content?: { children: DesignElement[]; width: number; height: number };
  isSelected: boolean;
  isMaskStencil: boolean;
  ctx: NodeRenderContext;
  onDoubleClick: (e: MouseEvent) => void;
  renderChildren: (els: DesignElement[]) => VNode[];
}

export function InstanceNode({
  el,
  master,
  box,
  content,
  isSelected,
  isMaskStencil,
  ctx,
  onDoubleClick,
  renderChildren
}: InstanceNodeProps) {
  const defsPrefix = ctx.defsPrefix ?? "";
  if (!master || !box) {
    return (
      <g transform={`translate(${el.x}, ${el.y})`} onMouseDown={(e) => ctx.onElementMouseDown(e, el)}>
        <rect
          x={0}
          y={0}
          width={el.width}
          height={el.height}
          fill={withAlpha(CANVAS_MEASURE, 0.08)}
          stroke={CANVAS_MEASURE}
          data-instance-placeholder="true"
        />
      </g>
    );
  }

  const resolvedChildren = content?.children ?? resolveInstanceChildren(el, master);
  const fillSource = box.fills;
  const effectiveFills = activeInstanceFills(box);
  const effectiveStrokes = box.strokes.filter((s: any) => {
    if (!s || s.enabled === false) return false;
    if (s.width > 0) return true;
    if (s.side === "custom" && s.sides) {
      return Object.values(s.sides).some((v: any) => typeof v === "number" && v > 0);
    }
    return false;
  });

  const boxLocalD = rectToPathData({
    width: box.width,
    height: box.height,
    borderRadius: box.borderRadius,
    cornerSmoothing: box.cornerSmoothing,
    borderRadiusY: box.borderRadiusY
  } as RectElement);

  const activeEffects = box.effects.filter((ef: Effect) => ef.enabled !== false);
  const svgFilterEffects = activeEffects.filter(
    (ef) => ef.type !== "backdrop-blur" && ef.type !== "liquid-glass"
  );
  const colorFilter = isNeutralColorFilter(el.adjust) ? undefined : el.adjust;
  const filterAttr =
    svgFilterEffects.length > 0 || colorFilter ? scopedDefUrl(defsPrefix, `filter_${el.id}`) : undefined;
  const shadowMarks = shadowLodMarks(filterAttr, svgFilterEffects, colorFilter);

  const glass = isMaskStencil
    ? null
    : bakeGlass(el, activeEffects, box, ctx.rasterScale);
  const backdropParts: string[] = [];
  for (const ef of activeEffects) {
    if (ef.type === "backdrop-blur") {
      backdropParts.push(cssBlurFilter((ef as BackdropBlurEffect).blur));
    } else if (ef.type === "liquid-glass" && glass) {
      const chain = glassBackdropCss(el.id, glass, defsPrefix);
      if (chain) backdropParts.push(chain);
    }
  }
  const backdropFilterCss = backdropParts.length > 0 ? backdropParts.join(" ") : undefined;

  const resolveAssetUri = (assetId: string): string | undefined =>
    (ctx.registry ? ctx.registry.getAsset(assetId) : ctx.docRef.current.assets?.find((a) => a.id === assetId))?.uri;

  const sx = (el.scrollX !== undefined ? el.scrollX : box?.scrollX) || 0;
  const sy = (el.scrollY !== undefined ? el.scrollY : box?.scrollY) || 0;
  const clipped = clipsAxes(resolveOverflow(el, box ?? null));
  const skipContainerFills =
    clipped &&
    !isMaskStencil &&
    !glass &&
    !backdropFilterCss &&
    isContainerFillOccluded(box.width, box.height, resolvedChildren, sx, sy, resolveAssetUri);
  const minFillIdx = isMaskStencil ? 0 : topmostOpaqueFillIndex(effectiveFills, resolveAssetUri);

  return (
    <g filter={filterAttr} {...shadowMarks}>
      {backdropFilterCss && (
        <foreignObject
          data-backdrop-fo="true"
          x={el.x}
          y={el.y}
          width={Math.max(1, box.width)}
          height={Math.max(1, box.height)}
          pointerEvents="none"
        >
          <div
            data-backdrop-chain={backdropFilterCss}
            style={{
              width: "100%",
              height: "100%",
              pointerEvents: "none",
              backdropFilter: backdropFilterCss,
              WebkitBackdropFilter: backdropFilterCss,
              ...backdropShapeStyle(
                el,
                box.width,
                box.height,
                boxLocalD,
                box.borderRadius,
                box.cornerSmoothing,
                box.borderRadiusY
              )
            }}
          />
        </foreignObject>
      )}
      <g
        transform={`translate(${el.x}, ${el.y})`}
        onMouseDown={(e) => ctx.onElementMouseDown(e, el)}
        onDblClick={onDoubleClick}
      >
        <path
          d={boxLocalD}
          fill={effectiveFills.length > 0 || isSelected ? "transparent" : "none"}
          data-hit="true"
          stroke="transparent"
          style={{ "--hit-stroke": `${effectiveStrokes[0]?.width || 0}px` }}
          pointerEvents="all"
        />
        {!skipContainerFills && effectiveFills.map((f, idx) => {
          if (idx < minFillIdx) return null;
          let fillVal = "none";
          let layerFilter: string | undefined;
          const resolved = resolveSolidPaintBlend(f, effectiveFills, Boolean(glass), isMaskStencil);
          if (f.type === "solid") {
            fillVal = resolved.fillVal ?? f.color;
          } else if (isGradientPaint(f)) {
            fillVal = scopedDefUrl(defsPrefix, `grad_fill_${el.id}_${paintLayerIndex(fillSource, f, idx)}`);
          } else if (f.type === "image") {
            const uri = resolveAssetUri(f.assetId);
            if (uri) {
              const layerIdx = paintLayerIndex(fillSource, f, idx);
              fillVal = scopedDefUrl(defsPrefix, `pat_${el.id}_${layerIdx}`);
              if (f.adjust && !isNeutralColorFilter(f.adjust)) {
                layerFilter = scopedDefUrl(defsPrefix, `paintfilter_${el.id}_${layerIdx}`);
              }
            }
          } else if (f.type === "pattern") {
            fillVal = scopedDefUrl(defsPrefix, `pat_${el.id}_${paintLayerIndex(fillSource, f, idx)}`);
          }
          return (
            <path
              key={idx}
              d={boxLocalD}
              fill={fillVal}
              filter={layerFilter}
              fillOpacity={resolved.opacity}
              style={resolved.blendMode ? { mixBlendMode: resolved.blendMode as any } : undefined}
            />
          );
        })}
        {effectiveStrokes.map((s: any, idx: number) => {
          const resolvedPaint = s.paint ? resolveSolidPaintBlend(s.paint, [s.paint], false, false) : null;
          let strokeColor =
            (s.paint?.type === "solid" ? resolvedPaint?.fillVal ?? s.paint.color : undefined) ||
            s.color ||
            CANVAS_ON_SELECT;
          if (s.paint && isGradientPaint(s.paint)) {
            strokeColor = scopedDefUrl(defsPrefix, `grad_stroke_${el.id}_${paintLayerIndex(box.strokes, s, idx)}`);
          } else if (s.paint?.type === "pattern") {
            strokeColor = scopedDefUrl(defsPrefix, `pat_stroke_${el.id}_${paintLayerIndex(box.strokes, s, idx)}`);
          }
          const weights = resolveStrokeWeights(s);
          const align = (s.align || "center") as "inside" | "center" | "outside";
          const baseStrokeOpacity = typeof s.opacity === "number" ? s.opacity : 1;
          const strokeOpacity = resolvedPaint ? baseStrokeOpacity * resolvedPaint.opacity : baseStrokeOpacity;
          const strokeBlendStyle = resolvedPaint?.blendMode ? { mixBlendMode: resolvedPaint.blendMode as any } : undefined;
          if (!weights.isUniform) {
            const [radii, radiiY] = cornerRadiiXYOf(
              box.borderRadius,
              box.borderRadiusY,
              box.width,
              box.height
            );
            return renderNonUniformStroke(
              weights,
              {
                width: box.width,
                height: box.height,
                radii,
                ...(radiiY ? { radiiY } : {})
              },
              strokeColor,
              align,
              strokeDashAttrs(s),
              strokeOpacity,
              scopedDefId(defsPrefix, `clip_stroke_in_${el.id}`),
              scopedDefId(defsPrefix, `mask_stroke_out_${el.id}`),
              idx
            );
          }
          if (align === "inside") {
            return (
              <path
                key={idx}
                d={boxLocalD}
                fill="none"
                stroke={strokeColor}
                strokeWidth={(s.width || 1) * 2}
                strokeOpacity={strokeOpacity}
                clipPath={scopedDefUrl(defsPrefix, `clip_stroke_in_${el.id}`)}
                style={strokeBlendStyle}
                {...strokeDashAttrs(s)}
              />
            );
          }
          if (align === "outside") {
            return (
              <path
                key={idx}
                d={boxLocalD}
                fill="none"
                stroke={strokeColor}
                strokeWidth={(s.width || 1) * 2}
                strokeOpacity={strokeOpacity}
                mask={scopedDefUrl(defsPrefix, `mask_stroke_out_${el.id}`)}
                style={strokeBlendStyle}
                {...strokeDashAttrs(s)}
              />
            );
          }
          return (
            <path
              key={idx}
              d={boxLocalD}
              fill="none"
              stroke={strokeColor}
              strokeWidth={s.width || 1}
              strokeOpacity={strokeOpacity}
              style={strokeBlendStyle}
              {...strokeDashAttrs(s)}
            />
          );
        })}
        {glass?.dark && (
          <image
            href={glass.dark.uri}
            x={0}
            y={0}
            width={box.width}
            height={box.height}
            preserveAspectRatio="none"
            pointerEvents="none"
          />
        )}
        {glass?.light && (
          <image
            href={glass.light.uri}
            x={0}
            y={0}
            width={box.width}
            height={box.height}
            preserveAspectRatio="none"
            pointerEvents="none"
          />
        )}
      </g>
      {(() => {
        const sx = (el.scrollX !== undefined ? el.scrollX : box?.scrollX) || 0;
        const sy = (el.scrollY !== undefined ? el.scrollY : box?.scrollY) || 0;
        const clipped = clipsAxes(resolveOverflow(el, box ?? null));
        const clipUrl = clipped ? scopedDefUrl(defsPrefix, `clip_${el.id}`) : undefined;
        const hasScroll = (sx !== 0 || sy !== 0) && clipped;
        return (
          <g
            transform={`translate(${el.x}, ${el.y})`}
            clipPath={clipUrl}
          >
            {(() => {
              if (!hasScroll) {
                return renderChildren(resolvedChildren);
              }
              const hasPinned = resolvedChildren.some((c) => {
                const { offsetX, offsetY } = childScrollOffset(c, el as any, sx, sy, master);
                return offsetX !== -sx || offsetY !== -sy;
              });
              if (!hasPinned) {
                return (
                  <g transform={`translate(${-sx}, ${-sy})`}>
                    {renderChildren(resolvedChildren)}
                  </g>
                );
              }
              return resolvedChildren.map((c, i) => {
                const { offsetX, offsetY } = childScrollOffset(c, el as any, sx, sy, master);
                if (offsetX === 0 && offsetY === 0) {
                  return renderChildren([c]);
                }
                return (
                  <g key={c.id || i} transform={`translate(${offsetX}, ${offsetY})`}>
                    {renderChildren([c])}
                  </g>
                );
              });
            })()}
          </g>
        );
      })()}
    </g>
  );
}
