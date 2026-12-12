import type { AssetRef, PaintStack, PathElement } from "../../core/dsl/types";
import { paintLayerIndex } from "../../core/dsl/paint-stack";
import { isNeutralColorFilter } from "../../core/dsl/color-filter";
import { isGradientPaint } from "../../core/geometry/gradient-utils";
import { imageRenderUri } from "../../core/assets/render-uri";
import { scopedDefId } from "./defs-prefix";
import { GradientDef } from "./GradientDef";
import { PatternPaintDef } from "./PatternPaintDef";
import { imagePaintImage } from "./image-paint-attrs";
import { appendColorFilterNodes } from "./color-filter-nodes";
import { paintAdjustRegion } from "./filter-region";

export function paintsNeedDef(fills: readonly any[] | undefined): boolean {
  for (const fill of fills ?? []) {
    if (!fill) continue;
    if (isGradientPaint(fill) || fill.type === "image" || fill.type === "pattern" || fill.adjust) {
      return true;
    }
  }
  return false;
}

export function regionHasDefs(el: PathElement): boolean {
  return (el.network?.regions ?? []).some((r) => paintsNeedDef(r.fills));
}

export interface FillDefsCtx {
  elId: string;
  w: number;
  h: number;
  filterW?: number;
  filterH?: number;
  viewScale: number;
  imageScale: number;
  needsUserSpace: boolean;
  defsPrefix: string;
  lookupAsset: (id: string) => AssetRef | undefined;
  authoredBox: { width: number; height: number } | undefined;
}

export function renderFillStackDefs(
  fills: PaintStack,
  ctx: FillDefsCtx,
  regionIdx?: number
): any[] {
  const { elId, w, h, viewScale, imageScale, needsUserSpace, defsPrefix, lookupAsset, authoredBox } = ctx;
  const fw = ctx.filterW ?? w;
  const fh = ctx.filterH ?? h;
  const isReg = regionIdx !== undefined;
  const kp = isReg ? `r${regionIdx}_` : "";
  const nodes: any[] = [];

  fills.forEach((f, fIdx) => {
    if (!f || (isReg && f.enabled === false)) return;
    const layerIdx = paintLayerIndex(fills, f, fIdx);
    const idIdx = isReg ? layerIdx : fIdx;
    const suffix = isReg ? `${elId}_${regionIdx}_${idIdx}` : `${elId}_${idIdx}`;
    if (isGradientPaint(f)) {
      nodes.push(
        <GradientDef
          key={`${kp}g${fIdx}`}
          id={scopedDefId(defsPrefix, `${isReg ? "grad_rfill" : "grad_fill"}_${suffix}`)}
          paint={f}
          width={w}
          height={h}
          viewScale={viewScale}
          userSpace={needsUserSpace}
        />
      );
    } else if (f.type === "image") {
      if (f.enabled !== false) {
        const asset = lookupAsset(f.assetId);
        if (asset?.uri) {
          const framingBox = f.fit === "crop" ? (authoredBox ?? { width: w, height: h }) : { width: w, height: h };
          const img = imagePaintImage(f, framingBox, asset, imageRenderUri(asset, w * imageScale, h * imageScale));
          if (img) {
            nodes.push(
              <pattern
                key={`${kp}img${fIdx}`}
                id={scopedDefId(defsPrefix, `${isReg ? "pat_r" : "pat"}_${suffix}`)}
                patternUnits="userSpaceOnUse"
                patternContentUnits="userSpaceOnUse"
                x={0}
                y={0}
                width={w}
                height={h}
              >
                <image {...img} data-asset-id={asset.id} />
              </pattern>
            );
          }
        }
      }
      if (f.adjust && !isNeutralColorFilter(f.adjust)) {
        const primitives: any[] = [];
        appendColorFilterNodes(
          primitives,
          f.adjust,
          "SourceGraphic",
          isReg ? `rpcf-${elId}-${regionIdx}-${fIdx}` : `pcf-${elId}-${fIdx}`
        );
        if (primitives.length > 0) {
          const reg = paintAdjustRegion(fw, fh);
          nodes.push(
            <filter
              key={`${kp}pf${fIdx}`}
              id={scopedDefId(defsPrefix, `${isReg ? "paintfilter_r" : "paintfilter"}_${suffix}`)}
              x={`${reg.x * 100}%`}
              y={`${reg.y * 100}%`}
              width={`${reg.width * 100}%`}
              height={`${reg.height * 100}%`}
              colorInterpolationFilters="sRGB"
            >
              {primitives}
            </filter>
          );
        }
      }
    } else if (f.type === "pattern" && f.enabled !== false) {
      const patSuffix = isReg ? suffix : `${elId}_${layerIdx}`;
      nodes.push(
        <PatternPaintDef
          key={`${kp}pat${fIdx}`}
          id={scopedDefId(defsPrefix, `${isReg ? "pat_r" : "pat"}_${patSuffix}`)}
          paint={f}
          width={w}
          height={h}
        />
      );
    }
  });

  return nodes;
}

export function renderRegionPaintDefs(el: PathElement, ctx: FillDefsCtx) {
  const regions = el.network?.regions;
  if (!regions || regions.length === 0) return null;
  const nodes: any[] = [];
  regions.forEach((region, rIdx) => {
    if (region.fills && region.fills.length > 0) {
      nodes.push(...renderFillStackDefs(region.fills, ctx, rIdx));
    }
  });
  return nodes.length > 0 ? nodes : null;
}
