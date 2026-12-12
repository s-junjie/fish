import { DesignDocument, DesignElement, ComponentElement, InstanceElement, PaintStack, AssetRef, DesignStyle, DesignToken, TextElement, RectElement, PathElement } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { clipsContent, clipsAxes, resolveOverflow } from "../../core/dsl/overflow";
import { getShapeLocalPath, isGradientPaint } from "../../core/geometry/gradient-utils";
import { GradientDef } from "./GradientDef";
import { imagePaintImage } from "./image-paint-attrs";
import { imageRenderUri, onRenderUriReady } from "../../core/assets/render-uri";
import { flattenElements, isContainer } from "../../core/geometry/tree-ops";
import { ViewportBox, computeVisibleElementIds } from "../../core/geometry/cull";
import { rectToPathData } from "../../core/compile";
import type { OnPathGuide } from "../../core/geometry/on-path";
import { resolveInstanceContent, type InstanceResolveOptions } from "../../core/interactions/instance-resolve";
import { getActiveNumberMode, getActiveTheme } from "../../core/interactions/mode-ops";
import { styleTables } from "../../core/interactions/style-tables";
import { heldMaster } from "../../core/interactions/detached-masters";
import {
  resolveInstanceBox,
  resolveInstanceNumberMode,
  resolveInstanceTheme,
  resolvedPaintStack,
  InstanceBox
} from "../../core/interactions/instance-inherit";
import { isNeutralColorFilter } from "../../core/dsl/color-filter";
import { paintLayerIndex } from "../../core/dsl/paint-stack";
import { PatternPaintDef } from "./PatternPaintDef";
import { appendColorFilterNodes } from "./color-filter-nodes";
import { buildReferenceRegistry, ReferenceRegistry } from "./reference-registry";
import { maskAlphaFilterDef, maskClipDef, maskCoveragePaint, maskLayerDef } from "./mask-defs";
import { edgeClipDefs } from "./EdgeLayer";
import type { TearEffect } from "../../core/dsl/types";
import { Fragment } from "preact";
import { useMemo, useState } from "preact/hooks";
import { useRefEffect } from "../hooks/lifecycle";
import { memo } from "../memo";
import { CANVAS_MASK_CUT, CANVAS_MASK_KEEP } from "./canvas-colors";
import { scopedDefId } from "./defs-prefix";
import { paintAdjustRegion } from "./filter-region";
import { renderEffectFilterDef } from "./effect-filter-def";
import { renderLiquidGlassDef } from "./liquid-glass-def";
import { boxSize, elementStrokes, rawBoxSize } from "./def-geometry";
import { regionHasDefs, renderRegionPaintDefs } from "./region-defs";

export {
  computeFilterRegion,
  paintAdjustRegion,
  PAINT_ADJUST_PAD_BOX,
  PAINT_ADJUST_PAD_PX
} from "./filter-region";
export type { FilterRegion, RegionFractions } from "./filter-region";

interface CanvasDefsProps {
  allElements: DesignElement[];
  viewportBox?: ViewportBox | null;
  selectedIds: Set<string>;

  viewScale?: number;

  imageScale?: number;
  pixelScale?: number;
  assets?: AssetRef[];
  docRef?: { current: DesignDocument };

  onPathGuides?: ReadonlyMap<string, OnPathGuide>;
  authoredBoxOf?: (el: DesignElement) => { width: number; height: number } | undefined;
  defsPrefix?: string;
}

const assetMapCache = new WeakMap<readonly AssetRef[], { byId: Map<string, AssetRef>; length: number }>();

function assetById(assets: readonly AssetRef[] | undefined, id: string): AssetRef | undefined {
  if (!assets || assets.length === 0) return undefined;
  let cached = assetMapCache.get(assets);
  if (!cached || cached.length !== assets.length) {
    cached = { byId: new Map(assets.map((a) => [a.id, a])), length: assets.length };
    assetMapCache.set(assets, cached);
  }
  return cached.byId.get(id);
}

export function CanvasDefs({ allElements, viewportBox, selectedIds, viewScale = 1, imageScale, pixelScale = 1, assets, docRef, onPathGuides, authoredBoxOf, defsPrefix = "" }: CanvasDefsProps) {
  const bitmapScale = imageScale ?? viewScale;
  let uriRevision = 0;
  let defsHost: ((el: SVGDefsElement | null) => void) | undefined;
  try {
    [uriRevision, defsHost] = useRenderUriRevision();
  } catch {
    uriRevision = 0;
  }

  let registry: ReferenceRegistry | undefined;
  try {
    registry = useMemo(
      () => (docRef ? buildReferenceRegistry(docRef.current) : undefined),
      [allElements, docRef]
    );
  } catch {
    registry = docRef ? buildReferenceRegistry(docRef.current) : undefined;
  }

  const computeVisibility = () => {
    if (!viewportBox) return { visibleIds: null as Set<string> | null, visibleKey: "" };
    const ids = computeVisibleElementIds(allElements, viewportBox, selectedIds);
    return { visibleIds: ids, visibleKey: Array.from(ids).join("\0") };
  };

  let visibility: { visibleIds: Set<string> | null; visibleKey: string };
  try {
    visibility = useMemo(computeVisibility, [allElements, viewportBox, selectedIds]);
  } catch {
    visibility = computeVisibility();
  }
  const { visibleIds, visibleKey } = visibility;
  const docSnapshot = docRef?.current;

  const buildDefs = () => {
    const visible = visibleIds ? allElements.filter((el) => visibleIds.has(el.id)) : allElements;

    const byId = new Map<string, DesignElement>();
    for (const el of allElements) byId.set(el.id, el);

    const themeMap = new Map<string, string>();
    const numberModeMap = new Map<string, string>();
    const themeTables = docSnapshot ? styleTables(docSnapshot) : undefined;
    const activeTheme = docSnapshot ? getActiveTheme(docSnapshot) : "default";
    const activeNumberMode = docSnapshot ? getActiveNumberMode(docSnapshot) : "default";

    const findMaster = (componentId: string): ComponentElement | null => {
      const fromRegistry = (registry?.getComponent(componentId) ?? heldMaster(componentId)) as ComponentElement | null;
      if (fromRegistry) return fromRegistry;
      const el = byId.get(componentId);
      return el && el.type === "component" ? (el as ComponentElement) : null;
    };

    const modesOf = (
      el: DesignElement,
      inheritedTheme: string,
      inheritedNumber: string
    ): { theme: string; numberMode: string; master: ComponentElement | null } => {
      const master = el.type === "instance" ? findMaster((el as InstanceElement).componentId) : null;
      const theme =
        el.type === "instance"
          ? resolveInstanceTheme(el as InstanceElement, master, inheritedTheme)
          : el.themeMode || inheritedTheme;

      const numberMode =
        el.type === "instance"
          ? resolveInstanceNumberMode(el as InstanceElement, master, inheritedNumber)
          : el.numberMode || inheritedNumber;
      return { theme, numberMode, master };
    };

    if (docSnapshot) {
      const collectThemes = (elements: DesignElement[], inherited: string, inheritedNumber: string) => {
        for (const el of elements) {
          const { theme, numberMode } = modesOf(el, inherited, inheritedNumber);
          themeMap.set(el.id, theme);
          numberModeMap.set(el.id, numberMode);
          if (isContainer(el) && el.type !== "boolean") collectThemes(el.children || [], theme, numberMode);
        }
      };
      const pages = docSnapshot.pages?.length ? docSnapshot.pages : [getActivePage(docSnapshot)];
      for (const page of pages) collectThemes(page.children || [], activeTheme, activeNumberMode);
    }

    const themeOptions = (el: DesignElement): InstanceResolveOptions | undefined => {
      if (!themeTables) return undefined;
      const owner = (el as { __instanceId?: string }).__instanceId;
      const theme =
        (el as { themeMode?: string }).themeMode ??
        themeMap.get(el.id) ??
        (owner ? themeMap.get(owner) : undefined) ??
        activeTheme;
      const numberMode =
        (el as { numberMode?: string }).numberMode ??
        numberModeMap.get(el.id) ??
        (owner ? numberModeMap.get(owner) : undefined) ??
        activeNumberMode;
      return { theme, numberMode, tables: themeTables };
    };

    const contentCache = new Map<string, ReturnType<typeof resolveInstanceContent>>();
    const boxCache = new Map<string, InstanceBox | null>();
    const fillsCache = new Map<string, PaintStack>();

    const resolveContentCached = (
      inst: InstanceElement,
      master: ComponentElement,
      options: InstanceResolveOptions | undefined
    ) => {
      const hit = contentCache.get(inst.id);
      if (hit) return hit;
      const resolved = resolveInstanceContent(inst, master, options);
      contentCache.set(inst.id, resolved);
      return resolved;
    };

    const defElements: DesignElement[] = [...visible];

    const addClones = (clones: DesignElement[], inheritedTheme: string, inheritedNumber: string) => {
      for (const el of clones) {
        defElements.push(el);
        const { theme, numberMode, master } = modesOf(el, inheritedTheme, inheritedNumber);
        themeMap.set(el.id, theme);
        numberModeMap.set(el.id, numberMode);
        if (el.type === "instance") {
          if (master) {
            const deeper = resolveContentCached(el as InstanceElement, master, {
              theme,
              numberMode,
              ...(themeTables ? { tables: themeTables } : {})
            });
            addClones(deeper.children, theme, numberMode);
          }
          continue;
        }
        if (isContainer(el) && el.type !== "boolean") addClones(el.children || [], theme, numberMode);
      }
    };
    for (const el of visible) {
      if (el.type !== "instance") continue;
      const master = findMaster((el as InstanceElement).componentId);
      if (!master) continue;
      addClones(
        resolveContentCached(el as InstanceElement, master, themeOptions(el)).children,
        themeMap.get(el.id) ?? activeTheme,
        numberModeMap.get(el.id) ?? activeNumberMode
      );
    }
    for (const el of defElements) byId.set(el.id, el);

    const instanceBox = (el: DesignElement): InstanceBox | null => {
      if (el.type !== "instance") return null;
      if (boxCache.has(el.id)) return boxCache.get(el.id) ?? null;
      const master = findMaster((el as InstanceElement).componentId);
      if (!master || master.type !== "component") {
        boxCache.set(el.id, null);
        return null;
      }
      const opts = themeOptions(el);
      const content = resolveContentCached(el as InstanceElement, master as ComponentElement, opts);
      const b = resolveInstanceBox(el as InstanceElement, master as ComponentElement, content, opts);
      boxCache.set(el.id, b);
      return b;
    };

    const resolvedFills = (el: DesignElement): PaintStack => {
      const cached = fillsCache.get(el.id);
      if (cached) return cached;
      const stack = resolvedPaintStack(el, instanceBox(el));
      fillsCache.set(el.id, stack);
      return stack;
    };

    const shared: DefsShared = {
      boxOf: instanceBox,
      fillsOf: resolvedFills,
      authoredBoxOf: authoredBoxOf ?? (() => undefined)
    };

    const guideTargetOf = (el: DesignElement): DesignElement | undefined => {
      if (el.type !== "text") return undefined;
      const pathId = (el as TextElement).onPath?.pathId;
      return pathId ? byId.get(pathId) : undefined;
    };

    const themeKeyFor = (el: DesignElement): string => {
      const owner = (el as { __instanceId?: string }).__instanceId;
      const theme =
        (el as { themeMode?: string }).themeMode ??
        themeMap.get(el.id) ??
        (owner ? themeMap.get(owner) : undefined) ??
        activeTheme;
      const numberMode =
        (el as { numberMode?: string }).numberMode ??
        numberModeMap.get(el.id) ??
        (owner ? numberModeMap.get(owner) : undefined) ??
        activeNumberMode;
      return `${theme}\0${numberMode}`;
    };

    return (
      <defs ref={defsHost}>
        <marker
          id={scopedDefId(defsPrefix, "arrowhead")}
          markerWidth="10"
          markerHeight="7"
          refX="10"
          refY="3.5"
          orient="auto-start-reverse"
        >
          <polygon points="0 0, 10 3.5, 0 7" fill="context-stroke" />
        </marker>
        <marker
          id={scopedDefId(defsPrefix, "arrow-lines")}
          markerWidth="10"
          markerHeight="10"
          refX="8"
          refY="5"
          orient="auto-start-reverse"
        >
          <polyline
            points="2 1.5, 8 5, 2 8.5"
            fill="none"
            stroke="context-stroke"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </marker>

        {defElements.filter(emitsDefs).map((el) => (
          <ElementDefs
            key={el.id}
            el={el}
            defsPrefix={defsPrefix}
            viewScale={viewScale}
            imageScale={bitmapScale}
            pixelScale={pixelScale}
            uriRevision={uriRevision}
            assets={assets}
            master={el.type === "instance" ? findMaster((el as InstanceElement).componentId) : null}
            guide={el.type === "text" ? onPathGuides?.get(el.id) : undefined}
            guideTarget={guideTargetOf(el)}
            themeKey={themeKeyFor(el)}
            styles={themeTables?.styles}
            tokens={themeTables?.tokens}
            shared={shared}
          />
        ))}
      </defs>
    );
  };

  try {
    return useMemo(
      buildDefs,
      [
        allElements,
        visibleKey,
        viewScale,
        imageScale,
        pixelScale,
        assets,
        docRef,
        docSnapshot,
        onPathGuides,
        authoredBoxOf,
        defsPrefix,
        uriRevision
      ]
    );
  } catch {
    return buildDefs();
  }
}

function useRenderUriRevision(): [number, (el: SVGDefsElement | null) => void] {
  const [revision, setRevision] = useState(0);
  const host = useRefEffect<SVGDefsElement>(() => onRenderUriReady(() => setRevision((n) => n + 1)));
  return [revision, host];
}


function emitsDefs(el: DesignElement): boolean {
  if (el.isMask) return true;
  if (isContainer(el) && el.type !== "boolean" && clipsContent(el)) return true;
  if (el.type === "instance") return true;
  if (el.type === "text" && (el as TextElement).onPath?.pathId) return true;
  if (el.type === "path" && (el as PathElement).network && regionHasDefs(el as PathElement)) return true;
  for (const effect of el.effects ?? []) if (effect.enabled !== false) return true;
  for (const fill of (el.fills ?? []) as any[]) {
    if (!fill) continue;
    if (isGradientPaint(fill) || fill.type === "image" || fill.type === "pattern" || fill.adjust) return true;
  }
  for (const stroke of ((el as any).strokes ?? []) as any[]) {
    if (!stroke || stroke.enabled === false) continue;
    if (stroke.width > 0 || stroke.side === "custom") return true;
    const paint = stroke.paint;
    if (paint && (isGradientPaint(paint) || paint.type === "pattern")) return true;
  }
  return false;
}

interface DefsShared {
  boxOf: (el: DesignElement) => InstanceBox | null;
  fillsOf: (el: DesignElement) => PaintStack;
  authoredBoxOf: (el: DesignElement) => { width: number; height: number } | undefined;
}

export interface ElementDefsProps {
  el: DesignElement;
  defsPrefix?: string;
  viewScale: number;
  imageScale: number;
  pixelScale: number;

  uriRevision?: number;
  assets?: AssetRef[];
  master: ComponentElement | null;
  guide?: OnPathGuide;
  guideTarget?: DesignElement;
  themeKey?: string;
  styles?: readonly DesignStyle[];
  tokens?: readonly DesignToken[];
  shared: DefsShared;
}

export function renderElementDefs(props: ElementDefsProps) {
  const { el, defsPrefix = "", assets, viewScale, imageScale, pixelScale, guide, guideTarget, shared } = props;
  const box = shared.boxOf(el);

  let clip = false;
  let clipPathD = "";
  if (isContainer(el)) {
    clip = el.type !== "boolean" && clipsContent(el);
    if (clip) clipPathD = getShapeLocalPath(el);
  } else if (el.type === "instance") {
    clip = clipsAxes(resolveOverflow(el, box ?? null));
    if (clip) {
      clipPathD = rectToPathData({
        width: box ? box.width : el.width,
        height: box ? box.height : el.height,
        borderRadius: box ? box.borderRadius : (el as any).borderRadius,
        cornerSmoothing: box?.cornerSmoothing ?? (el as any).cornerSmoothing,
        borderRadiusY: box?.borderRadiusY
      } as RectElement);
    }
  }

  const edgeEffects = (el.effects ?? []).filter((ef) => ef.type === "tear" && ef.enabled !== false);

  const fills = shared.fillsOf(el);
  const raw = rawBoxSize(el, box);
  const needsUserSpace = raw.w <= 0 || raw.h <= 0;
  const { w, h } = boxSize(el, box);

  const gradients = fills
    .map((fill, fIdx) => {
      if (!fill || !isGradientPaint(fill)) return null;
      return (
        <GradientDef
          key={`g${fIdx}`}
          id={scopedDefId(defsPrefix, `grad_fill_${el.id}_${fIdx}`)}
          paint={fill}
          width={w}
          height={h}
          viewScale={viewScale}
          userSpace={needsUserSpace}
        />
      );
    })
    .filter(Boolean);
  const maskCoverage = el.isMask ? maskCoveragePaint(el, fills, box) : null;

  const imageTiles = fills
    .map((f, fIdx) => {
      if (!f || f.type !== "image" || f.enabled === false) return null;
      const asset = assetById(assets, f.assetId);
      if (!asset?.uri) return null;
      const framingBox =
        f.fit === "crop" ? (shared.authoredBoxOf(el) ?? { width: w, height: h }) : { width: w, height: h };
      const img = imagePaintImage(
        f,
        framingBox,
        asset,
        imageRenderUri(asset, w * imageScale, h * imageScale)
      );
      if (!img) return null;
      return (
        <pattern
          key={`img${fIdx}`}
          id={scopedDefId(defsPrefix, `pat_${el.id}_${fIdx}`)}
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
    })
    .filter(Boolean);
  const patternTiles = fills
    .map((f, fIdx) => {
      if (!f || f.type !== "pattern" || f.enabled === false) return null;
      return (
        <PatternPaintDef
          key={`pat${fIdx}`}
          id={scopedDefId(defsPrefix, `pat_${el.id}_${paintLayerIndex(fills, f, fIdx)}`)}
          paint={f}
          width={w}
          height={h}
        />
      );
    })
    .filter(Boolean);
  const paintFilters = fills
    .map((f, fIdx) => {
      if (!f || f.type !== "image" || !f.adjust || isNeutralColorFilter(f.adjust)) return null;
      const primitives: any[] = [];
      appendColorFilterNodes(primitives, f.adjust, "SourceGraphic", `pcf-${el.id}-${fIdx}`);
      if (primitives.length === 0) return null;
      const region = paintAdjustRegion(box?.width ?? el.width ?? 100, box?.height ?? el.height ?? 100);
      return (
        <filter
          key={`pf${fIdx}`}
          id={scopedDefId(defsPrefix, `paintfilter_${el.id}_${fIdx}`)}
          x={`${region.x * 100}%`}
          y={`${region.y * 100}%`}
          width={`${region.width * 100}%`}
          height={`${region.height * 100}%`}
          colorInterpolationFilters="sRGB"
        >
          {primitives}
        </filter>
      );
    })
    .filter(Boolean);

  const outlineStrokes = elementStrokes(el, box);
  const paintStrokes = outlineStrokes;
  const strokeTiles = paintStrokes
    .map((s: any, sIdx: number) => {
      const strokePaint = s?.paint;
      if (!strokePaint || strokePaint.type !== "pattern" || s.enabled === false) return null;
      return (
        <PatternPaintDef
          key={`spat${sIdx}`}
          id={scopedDefId(defsPrefix, `pat_stroke_${el.id}_${paintLayerIndex(paintStrokes, s, sIdx)}`)}
          paint={strokePaint}
          width={w}
          height={h}
        />
      );
    })
    .filter(Boolean);
  const strokeGradients = paintStrokes
    .map((s: any, sIdx: number) => {
      const strokePaint = s?.paint;
      if (!strokePaint || !isGradientPaint(strokePaint)) return null;
      const pad = Math.max(0, Number(s?.width) || 0);
      return (
        <GradientDef
          key={`sg${sIdx}`}
          id={scopedDefId(defsPrefix, `grad_stroke_${el.id}_${paintLayerIndex(paintStrokes, s, sIdx)}`)}
          paint={strokePaint}
          width={w}
          height={h}
          pad={pad}
          viewScale={viewScale}
          userSpace={needsUserSpace}
        />
      );
    })
    .filter(Boolean);
  const hasActiveStroke = outlineStrokes.some((s: any) => {
    if (!s || s.enabled === false) return false;
    if (s.width > 0) return true;
    if (s.side === "custom" && s.sides) {
      return Object.values(s.sides).some((v: any) => typeof v === "number" && v > 0);
    }
    return false;
  });
  let outline: any = null;
  if (hasActiveStroke) {
    const pathD =
      el.type === "instance"
        ? rectToPathData({
          width: box ? box.width : el.width,
          height: box ? box.height : el.height,
          borderRadius: box ? box.borderRadius : (el as any).borderRadius,
          cornerSmoothing: box?.cornerSmoothing ?? (el as any).cornerSmoothing,
          borderRadiusY: box?.borderRadiusY
        } as RectElement)
        : getShapeLocalPath(el);
    if (pathD) {
      let maxStrokeW = 1;
      for (const s of outlineStrokes) {
        if (!s || s.enabled === false) continue;
        if (typeof s.width === "number" && s.width > maxStrokeW) maxStrokeW = s.width;
        if (s.side === "custom" && s.sides) {
          for (const v of Object.values(s.sides)) {
            if (typeof v === "number" && v > maxStrokeW) maxStrokeW = v;
          }
        }
      }
      const pad = Math.ceil(maxStrokeW * 2 + 16);
      const mx = -pad;
      const my = -pad;
      const mw = Math.ceil(w + pad * 2);
      const mh = Math.ceil(h + pad * 2);
      const strokeFillRule =
        el.type === "boolean" || (el as PathElement).fillRule === "evenodd" ? "evenodd" : undefined;
      outline = (
        <Fragment key={`stroke_outline_${el.id}`}>
          <clipPath id={scopedDefId(defsPrefix, `clip_stroke_in_${el.id}`)}>
            <path d={pathD} clipRule={strokeFillRule} />
          </clipPath>
          <mask id={scopedDefId(defsPrefix, `mask_stroke_out_${el.id}`)} maskUnits="userSpaceOnUse" x={mx} y={my} width={mw} height={mh}>
            <rect x={mx} y={my} width={mw} height={mh} fill={CANVAS_MASK_KEEP} />
            <path d={pathD} fill={CANVAS_MASK_CUT} fillRule={strokeFillRule} />
          </mask>
        </Fragment>
      );
    }
  }

  return (
    <>
      {clip ? (
        <clipPath key={`clip_${el.id}`} id={scopedDefId(defsPrefix, `clip_${el.id}`)} clipPathUnits="userSpaceOnUse">
          <path d={clipPathD} />
        </clipPath>
      ) : null}

      {edgeEffects.length > 0
        ? edgeClipDefs(el, edgeEffects as TearEffect[], box ? box.width : el.width, box ? box.height : el.height, defsPrefix)
        : null}

      {el.isMask
        ? (() => {
          const maskClip = maskClipDef(el, box, defsPrefix);
          if (maskClip) return <Fragment key={`mask_${el.id}`}>{maskClip}</Fragment>;
          return (
            <Fragment key={`mask_${el.id}`}>
              {maskCoverage ? (
                <GradientDef
                  id={scopedDefId(defsPrefix, `grad_mask_${el.id}_${maskCoverage.index}`)}
                  paint={maskCoverage.paint}
                  width={w}
                  height={h}
                  viewScale={viewScale}
                />
              ) : null}
              {maskAlphaFilterDef(el, box, fills, defsPrefix)}
              {maskLayerDef(el, { box, fills }, defsPrefix)}
            </Fragment>
          );
        })()
        : null}

      {gradients.length > 0 || imageTiles.length > 0 || patternTiles.length > 0 || paintFilters.length > 0 ? (
        <Fragment key={`fill_defs_${el.id}`}>
          {gradients}
          {imageTiles}
          {patternTiles}
          {paintFilters}
        </Fragment>
      ) : null}

      {el.type === "path" && (el as PathElement).network
        ? renderRegionPaintDefs(
            el as PathElement,
            w,
            h,
            viewScale,
            imageScale,
            needsUserSpace,
            defsPrefix,
            (id) => assetById(assets, id),
            shared.authoredBoxOf(el)
          )
        : null}

      {strokeTiles.length > 0 || strokeGradients.length > 0 || outline ? (
        <Fragment key={`stroke_defs_${el.id}`}>
          {strokeTiles}
          {strokeGradients}
          {outline}
        </Fragment>
      ) : null}

      {renderEffectFilterDef(el, box, pixelScale, defsPrefix)}

      {renderLiquidGlassDef(el, box, viewScale, defsPrefix)}

      {guide && guideTarget ? (
        <path
          key={`guide_${el.id}`}
          id={scopedDefId(defsPrefix, `guide_path_${el.id}`)}
          d={guide.d}
          transform={`translate(${guideTarget.x}, ${guideTarget.y})`}
        />
      ) : null}
    </>
  );
}

export const ElementDefs = memo(renderElementDefs, (prev, next) =>
  prev.el === next.el &&
  prev.defsPrefix === next.defsPrefix &&
  prev.viewScale === next.viewScale &&
  prev.imageScale === next.imageScale &&
  prev.pixelScale === next.pixelScale &&
  prev.uriRevision === next.uriRevision &&
  prev.assets === next.assets &&
  prev.master === next.master &&
  prev.guide === next.guide &&
  prev.guideTarget === next.guideTarget &&
  prev.themeKey === next.themeKey &&
  prev.styles === next.styles &&
  prev.tokens === next.tokens
);
