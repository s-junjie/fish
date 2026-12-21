import { AssetRef, HtmlEmbedElement } from "../../core/dsl/types";
import { formatCssCornerRadius } from "../../core/geometry/shape-path";
import { expandHtmlAssetRefs, htmlNameFromUrl, resolveHtmlSource } from "../../core/interactions/html-embed-loader";
import { imageRenderUri, sourceUriFor } from "../../core/assets/render-uri";
import { t } from "../../i18n";
import {
  CANVAS_BADGE_SURFACE,
  CANVAS_BADGE_RIDGE,
  CANVAS_BADGE_INK,
  CANVAS_GUIDE
} from "./canvas-colors";
import { CANVAS_CHROME_TEXT } from "./canvas-text";
import { imageDisplayScale } from "./device-scale";
import { scopedDefId, scopedDefUrl } from "./defs-prefix";
import { NodeRenderContext } from "./NodeRenderContext";
import { drawsCanvas, embedSourceKey, injectedSrcdoc, zoomGuardedSrcdoc } from "./html-embed-cache";

export const HTML_EMBED_SANDBOX = "allow-scripts allow-forms allow-popups allow-modals";
export const MIN_LIVE_HTML_ZOOM = 0.08;
export const MIN_LIVE_HTML_SCREEN_PX = 64;

export interface SvgHtmlEmbedNodeProps {
  el: HtmlEmbedElement;
  shapeLocalD: string;
  resolveAssetUri?: (assetId: string) => string | undefined;
  isSelected?: boolean;
  ctx: NodeRenderContext;
  onDoubleClick: (e: MouseEvent) => void;
}

const frameRefs = new Map<string, (node: HTMLIFrameElement | null) => void>();

function frameRef(id: string): (node: HTMLIFrameElement | null) => void {
  const cached = frameRefs.get(id);
  if (cached) return cached;
  let current: HTMLIFrameElement | null = null;
  const ref = (node: HTMLIFrameElement | null) => {
    if (node) {
      current = node;
      return;
    }
    const last = current;
    current = null;
    frameRefs.delete(id);
    if (!last) return;
    last.removeAttribute("srcdoc");
    last.setAttribute("src", "about:blank");
  };
  frameRefs.set(id, ref);
  return ref;
}

function posterAssetOf(el: HtmlEmbedElement, ctx: NodeRenderContext): AssetRef | undefined {
  if (!el.posterAssetId) return undefined;
  return (
    ctx.registry?.getAsset(el.posterAssetId) ??
    ctx.docRef?.current?.assets?.find((a) => a.id === el.posterAssetId)
  );
}

export function SvgHtmlEmbedNode({
  el,
  shapeLocalD,
  resolveAssetUri,
  isSelected,
  ctx,
  onDoubleClick
}: SvgHtmlEmbedNodeProps) {
  const defsPrefix = ctx.defsPrefix ?? "";
  const radiusStyle = formatCssCornerRadius(el.borderRadius, el.borderRadiusY, el.width, el.height);

  const isPresent = ctx.presentMode ?? ctx.frameTitles === false;
  const isInteractive = isPresent || ctx.interactiveMediaId === el.id;
  const isSelectedHere = !isPresent && (isSelected ?? ctx.selectedIds.has(el.id));
  const hasSource = Boolean(el.src || el.srcdoc);
  const fitsLiveLod =
    isPresent ||
    (ctx.zoom >= MIN_LIVE_HTML_ZOOM &&
      Math.min(el.width, el.height) * ctx.zoom >= MIN_LIVE_HTML_SCREEN_PX);
  const isMountLive = hasSource && fitsLiveLod && (isInteractive || isSelectedHere || el.alwaysLive === true);

  const posterAsset = posterAssetOf(el, ctx);
  const doc = ctx.docRef?.current;
  const inlineRaw = isMountLive && !el.src ? resolveHtmlSource(doc ?? {}, el.srcdoc) : "";
  const inline =
    inlineRaw && doc
      ? expandHtmlAssetRefs(inlineRaw, doc, (uri, id) => sourceUriFor(ctx.registry?.getAsset(id)?.uri ?? uri))
      : inlineRaw;
  const inlineKey = inline ? embedSourceKey(el) : null;
  const baseSrcdoc =
    !isMountLive || el.src || !inline
      ? ""
      : posterAsset?.uri || !drawsCanvas(inline, inlineKey)
        ? inline
        : injectedSrcdoc(el.id, inline, inlineKey);
  const finalSrcdoc =
    baseSrcdoc && ctx.forwardEmbedZoom && !isPresent
      ? zoomGuardedSrcdoc(el.id, baseSrcdoc, inlineKey)
      : baseSrcdoc;
  const source: Record<string, string> | null = !isMountLive
    ? null
    : el.src
      ? { src: el.src }
      : finalSrcdoc
        ? { srcdoc: finalSrcdoc }
        : null;

  const releaseFrame = frameRef(el.id);

  const pe = isInteractive ? "auto" : "none";
  const commonStyle = { overflow: "hidden", borderRadius: radiusStyle, pointerEvents: pe } as const;

  const posterScale = imageDisplayScale(ctx.zoom);
  const posterUri = posterAsset?.uri
    ? imageRenderUri(posterAsset, el.width * posterScale, el.height * posterScale)
    : el.posterAssetId && resolveAssetUri
      ? resolveAssetUri(el.posterAssetId)
      : undefined;

  const cx = Math.round(el.width / 2);
  const cy = Math.round(el.height / 2);
  const canFitCard = el.width >= 120 && el.height >= 80;
  const canFitBadge = el.width >= 200 && el.height >= 140;

  const titleText = el.cachedTitle || el.name || t("htmlEmbed.title");
  const subText = el.src ? htmlNameFromUrl(el.src) : t("htmlEmbed.kindInline");

  return (
    <g
      transform={`translate(${el.x}, ${el.y})`}
      onMouseDown={isInteractive ? undefined : (e) => ctx.onElementMouseDown(e, el)}
      onDblClick={isInteractive ? undefined : onDoubleClick}
    >
      {source ? (
        <foreignObject x={0} y={0} width={el.width} height={el.height} style={commonStyle}>
          <div
            style={{
              width: "100%",
              height: "100%",
              backgroundColor: "white",
              ...commonStyle
            }}
          >
            <iframe
              ref={releaseFrame}
              data-html-embed-id={el.id}
              {...source}
              title={titleText}
              sandbox={HTML_EMBED_SANDBOX}
              style={{
                width: "100%",
                height: "100%",
                border: "none",
                display: "block",
                ...commonStyle
              }}
            />
          </div>
        </foreignObject>
      ) : posterUri ? (
        <>
          <clipPath id={scopedDefId(defsPrefix, `clip-html-${el.id}`)}>
            <path d={shapeLocalD} />
          </clipPath>
          <image
            href={posterUri}
            data-asset-id={posterAsset?.id ?? el.posterAssetId}
            x={0}
            y={0}
            width={el.width}
            height={el.height}
            preserveAspectRatio="none"
            clipPath={scopedDefUrl(defsPrefix, `clip-html-${el.id}`)}
          />
        </>
      ) : (
        <>
          <path
            d={shapeLocalD}
            fill={CANVAS_BADGE_SURFACE}
            stroke={CANVAS_BADGE_RIDGE}
            strokeWidth={1}
          />
          {canFitCard && (
            <g pointerEvents="none">
              {el.cachedFavicon ? (
                <image
                  href={el.cachedFavicon}
                  x={cx - 10}
                  y={cy - 36}
                  width={20}
                  height={20}
                  preserveAspectRatio="xMidYMid meet"
                />
              ) : (
                <circle cx={cx} cy={cy - 26} r={10} fill="none" stroke={CANVAS_GUIDE} strokeWidth={1} />
              )}
              <text
                x={cx}
                y={cy - 4}
                textAnchor="middle"
                fill={CANVAS_BADGE_INK}
                fontSize={12}
                fontFamily={CANVAS_CHROME_TEXT}
                fontWeight="600"
              >
                {titleText}
              </text>
              <text
                x={cx}
                y={cy + 12}
                textAnchor="middle"
                fill={CANVAS_GUIDE}
                fontSize={9.5}
                fontFamily={CANVAS_CHROME_TEXT}
              >
                {subText}
              </text>
              {canFitBadge && (
                <>
                  <rect
                    x={cx - 72}
                    y={cy + 24}
                    width={144}
                    height={18}
                    rx={4}
                    fill={CANVAS_BADGE_RIDGE}
                  />
                  <text
                    x={cx}
                    y={cy + 36}
                    textAnchor="middle"
                    fill={CANVAS_BADGE_INK}
                    fontSize={8.5}
                    fontFamily={CANVAS_CHROME_TEXT}
                  >
                    {t("htmlEmbed.badgeResting")}
                  </text>
                </>
              )}
            </g>
          )}
        </>
      )}

      {!isInteractive && (
        <path
          d={shapeLocalD}
          fill="transparent"
          data-hit="true"
          stroke="transparent"
          pointerEvents="all"
        />
      )}
    </g>
  );
}
