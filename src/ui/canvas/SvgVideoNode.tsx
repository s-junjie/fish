import { VideoElement } from "../../core/dsl/types";
import { formatCssCornerRadius } from "../../core/geometry/shape-path";
import { isIframeVideoUrl } from "../../core/interactions/video-loader";
import { CANVAS_BADGE_SURFACE, CANVAS_BADGE_RIDGE } from "./canvas-colors";
import { NodeRenderContext } from "./NodeRenderContext";

export interface SvgVideoNodeProps {
  el: VideoElement;
  shapeLocalD: string;
  resolveAssetUri: (assetId: string) => string | undefined;
  ctx: NodeRenderContext;
  onDoubleClick: (e: MouseEvent) => void;
}

export function SvgVideoNode({
  el,
  shapeLocalD,
  resolveAssetUri,
  ctx,
  onDoubleClick
}: SvgVideoNodeProps) {
  const uri = resolveAssetUri(el.assetId);
  const radiusStyle = formatCssCornerRadius(el.borderRadius, el.borderRadiusY, el.width, el.height);
  const isIframe = uri ? isIframeVideoUrl(uri) : false;
  const isPresent = ctx.presentMode ?? ctx.frameTitles === false;
  const isInteractive = isPresent || ctx.interactiveMediaId === el.id;
  const pe = isInteractive ? "auto" : "none";
  const commonStyle = { overflow: "hidden", borderRadius: radiusStyle, pointerEvents: pe } as const;

  return (
    <g
      transform={`translate(${el.x}, ${el.y})`}
      onMouseDown={isInteractive ? undefined : (e) => ctx.onElementMouseDown(e, el)}
      onDblClick={isInteractive ? undefined : onDoubleClick}
    >
      {uri ? (
        <foreignObject
          x={0}
          y={0}
          width={el.width}
          height={el.height}
          style={commonStyle}
        >
          {}
          <div
            style={{
              width: "100%",
              height: "100%",
              backgroundColor: "black",
              ...commonStyle
            }}
          >
            {isIframe ? (
              <iframe
                src={uri}
                title={el.name || "Video"}
                style={{
                  width: "100%",
                  height: "100%",
                  border: "none",
                  display: "block",
                  ...commonStyle
                }}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
              />
            ) : (
              <video
                data-video-id={el.id}
                src={uri}
                autoPlay={el.autoplay}
                loop={el.loop !== false}
                muted={el.muted !== false}
                controls={el.controls !== false}
                playsInline
                preload="auto"
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "contain",
                  display: "block",
                  ...commonStyle
                }}
              />
            )}
          </div>
        </foreignObject>
      ) : (
        <path
          d={shapeLocalD}
          fill={CANVAS_BADGE_SURFACE}
          stroke={CANVAS_BADGE_RIDGE}
          strokeWidth={1}
        />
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
