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

export function regionHasDefs(el: PathElement): boolean {
  for (const region of el.network?.regions ?? []) {
    for (const fill of (region.fills ?? []) as any[]) {
      if (!fill) continue;
      if (isGradientPaint(fill) || fill.type === "image" || fill.type === "pattern" || fill.adjust) {
        return true;
      }
    }
  }
  return false;
}

export function renderRegionPaintDefs(
  el: PathElement,
  w: number,
  h: number,
  viewScale: number,
  imageScale: number,
  needsUserSpace: boolean,
  defsPrefix: string,
  lookupAsset: (id: string) => AssetRef | undefined,
  authoredBox: { width: number; height: number } | undefined
) {
  const regions = el.network?.regions;
  if (!regions || regions.length === 0) return null;

  const nodes: any[] = [];
  regions.forEach((region, rIdx) => {
    const fills: PaintStack | undefined = region.fills;
    if (!fills || fills.length === 0) return;

    fills.forEach((f, fIdx) => {
      if (!f || f.enabled === false) return;
      const layerIdx = paintLayerIndex(fills, f, fIdx);
      if (isGradientPaint(f)) {
        nodes.push(
          <GradientDef
            key={`rg_${rIdx}_${fIdx}`}
            id={scopedDefId(defsPrefix, `grad_rfill_${el.id}_${rIdx}_${layerIdx}`)}
            paint={f}
            width={w}
            height={h}
            viewScale={viewScale}
            userSpace={needsUserSpace}
          />
        );
      } else if (f.type === "image") {
        const asset = lookupAsset(f.assetId);
        if (!asset?.uri) return;
        const framingBox = f.fit === "crop" ? (authoredBox ?? { width: w, height: h }) : { width: w, height: h };
        const img = imagePaintImage(f, framingBox, asset, imageRenderUri(asset, w * imageScale, h * imageScale));
        if (!img) return;
        nodes.push(
          <pattern
            key={`rimg_${rIdx}_${fIdx}`}
            id={scopedDefId(defsPrefix, `pat_r_${el.id}_${rIdx}_${layerIdx}`)}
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
        if (f.adjust && !isNeutralColorFilter(f.adjust)) {
          const primitives: any[] = [];
          appendColorFilterNodes(primitives, f.adjust, "SourceGraphic", `rpcf-${el.id}-${rIdx}-${fIdx}`);
          if (primitives.length > 0) {
            const reg = paintAdjustRegion(w, h);
            nodes.push(
              <filter
                key={`rpf_${rIdx}_${fIdx}`}
                id={scopedDefId(defsPrefix, `paintfilter_r_${el.id}_${rIdx}_${layerIdx}`)}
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
      } else if (f.type === "pattern") {
        nodes.push(
          <PatternPaintDef
            key={`rpat_${rIdx}_${fIdx}`}
            id={scopedDefId(defsPrefix, `pat_r_${el.id}_${rIdx}_${layerIdx}`)}
            paint={f}
            width={w}
            height={h}
          />
        );
      }
    });
  });

  return nodes.length > 0 ? nodes : null;
}
