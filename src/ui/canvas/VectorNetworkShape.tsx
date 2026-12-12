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
  const hitPath = (d: string, interior: boolean) => (
    <path
      d={d}
      fill={interior ? "transparent" : "none"}
      data-hit="true"
      stroke="transparent"
      style={hitStrokeStyle}
      pointerEvents={interior ? "all" : "stroke"}
    />
  );

  const defaultGroups: Array<["nonzero" | "evenodd", string[]]> = [
    ["nonzero", defaultNonzero],
    ["evenodd", defaultEvenodd]
  ];

  const applyCap = (
    override: StrokeCapJoinOverride,
    cap: string | undefined,
    markerKey: "markerStart" | "markerEnd"
  ) => {
    if (cap === "butt" || cap === "round" || cap === "square") override.strokeLinecap = cap;
    else if (cap === "arrow-triangle") override[markerKey] = scopedDefUrl(defsPrefix, "arrowhead");
    else if (cap === "arrow-lines") override[markerKey] = scopedDefUrl(defsPrefix, "arrow-lines");
  };

  return (
    <g
      transform={`translate(${el.x}, ${el.y})`}
      onMouseDown={onMouseDown}
      onDblClick={onDblClick}
    >
      {hasFillRegions ? (
        <>
          {hitPath(compiled.outlineD, ownsInterior)}
          {compiled.strokeD && compiled.strokeD !== compiled.outlineD && hitPath(compiled.strokeD, false)}
        </>
      ) : (
        hitPath(compiled.strokeD, false)
      )}

      {fillEnabled &&
        defaultGroups.map(([rule, ds]) =>
          ds.length > 0 ? (
            <Fragment key={`rfill_${rule}`}>
              {renderFills(
                el,
                activeFills,
                ds.join(" "),
                rule,
                fillLayerIndex,
                resolveAssetUri,
                isMaskStencil,
                hasGlass,
                defsPrefix
              )}
            </Fragment>
          ) : null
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
            applyCap(override, sp.capStart, "markerStart");
            applyCap(override, sp.cap, "markerEnd");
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
