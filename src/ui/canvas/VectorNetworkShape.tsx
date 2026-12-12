import { Fragment } from "preact";
import type { Paint, PathElement } from "../../core/dsl/types";
import { paintLayerIndex } from "../../core/dsl/paint-stack";
import type { CompiledVector } from "../../core/geometry/vector-network";
import { scopedDefUrl } from "./defs-prefix";
import { renderFills, renderStrokes, type StrokeCapJoinOverride } from "./SvgShapeNode";

interface VectorNetworkShapeProps {
  el: PathElement;
  compiled: CompiledVector;
  activeFills: Paint[];
  activeStrokes: any[];
  fillLayerIndex: (f: Paint, fallback: number) => number;
  strokeLayerIndex: (s: any, fallback: number) => number;
  resolveAssetUri: (assetId: string) => string | undefined;
  isMaskStencil: boolean;
  hasGlass: boolean;
  ownsInterior: boolean;
  defsPrefix: string;
  onMouseDown: (e: MouseEvent) => void;
  onDblClick: (e: MouseEvent) => void;
}

export function VectorNetworkShape({
  el,
  compiled,
  activeFills,
  activeStrokes,
  fillLayerIndex,
  strokeLayerIndex,
  resolveAssetUri,
  isMaskStencil,
  hasGlass,
  ownsInterior,
  defsPrefix,
  onMouseDown,
  onDblClick
}: VectorNetworkShapeProps) {
  const defaultNonzero: string[] = [];
  const defaultEvenodd: string[] = [];
  for (const r of compiled.fillRegions) {
    if (r.fills === undefined || isMaskStencil) {
      if (r.fillRule === "evenodd") defaultEvenodd.push(r.d);
      else defaultNonzero.push(r.d);
    }
  }

  const hitStrokeStyle = { "--hit-stroke": `${activeStrokes[0]?.width || 0}px` };
  const hasFillRegions = compiled.fillRegions.length > 0;
  const fillEnabled = isMaskStencil || el.fillEnabled !== false;

  return (
    <g
      transform={`translate(${el.x}, ${el.y})`}
      onMouseDown={onMouseDown}
      onDblClick={onDblClick}
    >
      {hasFillRegions ? (
        <>
          <path
            d={compiled.outlineD}
            fill={ownsInterior ? "transparent" : "none"}
            data-hit="true"
            stroke="transparent"
            style={hitStrokeStyle}
            pointerEvents={ownsInterior ? "all" : "stroke"}
          />
          {compiled.strokeD && compiled.strokeD !== compiled.outlineD && (
            <path
              d={compiled.strokeD}
              fill="none"
              data-hit="true"
              stroke="transparent"
              style={hitStrokeStyle}
              pointerEvents="stroke"
            />
          )}
        </>
      ) : (
        <path
          d={compiled.strokeD}
          fill="none"
          data-hit="true"
          stroke="transparent"
          style={hitStrokeStyle}
          pointerEvents="stroke"
        />
      )}

      {fillEnabled && defaultNonzero.length > 0 && (
        <Fragment key="rfill_nonzero">
          {renderFills(
            el,
            activeFills,
            defaultNonzero.join(" "),
            "nonzero",
            fillLayerIndex,
            resolveAssetUri,
            isMaskStencil,
            hasGlass,
            defsPrefix
          )}
        </Fragment>
      )}

      {fillEnabled && defaultEvenodd.length > 0 && (
        <Fragment key="rfill_evenodd">
          {renderFills(
            el,
            activeFills,
            defaultEvenodd.join(" "),
            "evenodd",
            fillLayerIndex,
            resolveAssetUri,
            isMaskStencil,
            hasGlass,
            defsPrefix
          )}
        </Fragment>
      )}

      {fillEnabled &&
        !isMaskStencil &&
        compiled.fillRegions.map((r) => {
          if (r.fills === undefined) return null;
          const rActive = r.fills.filter((f) => f && f.enabled !== false);
          if (rActive.length === 0) return null;
          return (
            <Fragment key={`rfill_${r.regionIndex}`}>
              {renderFills(
                el,
                rActive,
                r.d,
                r.fillRule,
                (f, fb) => paintLayerIndex(r.fills, f, fb),
                resolveAssetUri,
                false,
                hasGlass,
                defsPrefix,
                r.regionIndex
              )}
            </Fragment>
          );
        })}

      {!compiled.hasCustomVertexCaps
        ? renderStrokes(el, activeStrokes, compiled.strokeD, strokeLayerIndex, defsPrefix)
        : compiled.strokePaths.map((sp, spIdx) => {
            const override: StrokeCapJoinOverride = {};
            if (sp.capStart === "butt" || sp.capStart === "round" || sp.capStart === "square") {
              override.strokeLinecap = sp.capStart;
            } else if (sp.capStart === "arrow-triangle") {
              override.markerStart = scopedDefUrl(defsPrefix, "arrowhead");
            } else if (sp.capStart === "arrow-lines") {
              override.markerStart = scopedDefUrl(defsPrefix, "arrow-lines");
            }
            if (sp.cap === "butt" || sp.cap === "round" || sp.cap === "square") {
              override.strokeLinecap = sp.cap;
            } else if (sp.cap === "arrow-triangle") {
              override.markerEnd = scopedDefUrl(defsPrefix, "arrowhead");
            } else if (sp.cap === "arrow-lines") {
              override.markerEnd = scopedDefUrl(defsPrefix, "arrow-lines");
            }
            if (sp.join) override.strokeLinejoin = sp.join;
            return (
              <Fragment key={`vstroke_${spIdx}`}>
                {renderStrokes(el, activeStrokes, sp.d, strokeLayerIndex, defsPrefix, override)}
              </Fragment>
            );
          })}
    </g>
  );
}
