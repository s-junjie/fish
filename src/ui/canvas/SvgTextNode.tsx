import { TextElement, Paint, PatternPaint } from "../../core/dsl/types";
import { isGradientPaint } from "../../core/geometry/gradient-utils";
import { patternCssBackground } from "../../core/geometry/pattern-tile";
import { cssPaintOrder, topPaint } from "../../core/dsl/paint-stack";
import { measureTextBlockHeight, resolveDynamicLineHeight, resolveLetterSpacing } from "../../core/compile";
import { trailingTrackingShift } from "../../core/geometry/text-measure";
import { textDecorationCss } from "../../core/dsl/text-decoration";
import { resolveStack } from "../../core/font-stack";
import { textFontStatus } from "../../core/fonts/font-status";
import { onPathRunSpans, onPathRunText } from "../../core/geometry/on-path";
import { resolveAxis } from "../../core/geometry/resolve-axis";
import { CANVAS_ON_SELECT } from "./canvas-colors";
import { NodeRenderContext } from "./NodeRenderContext";
import { EditableTextContent } from "./EditableTextContent";
import { renderFills, renderStrokes, resolveSolidPaintBlend } from "./SvgShapeNode";
import { scopedDefId, scopedDefUrl } from "./defs-prefix";
import { textLodMode } from "./text-lod";

function reportOnPathTextBounds(node: SVGTextElement | null, el: TextElement, ctx: NodeRenderContext) {
  const report = ctx.onOnPathTextBounds;
  if (!node || !report) return;
  const measure = () => {
    if (!node.isConnected) {
      document.fonts?.removeEventListener("loadingdone", measure);
      return;
    }
    let b: DOMRect;
    try {
      b = node.getBBox();
    } catch {
      return;
    }
    const box = { x: b.x, y: b.y, width: b.width, height: b.height };
    if (
      Math.abs(box.x - el.x) > 0.5 ||
      Math.abs(box.y - el.y) > 0.5 ||
      Math.abs(box.width - el.width) > 0.5 ||
      Math.abs(box.height - el.height) > 0.5
    ) {
      report(el.id, box);
    }
  };
  document.fonts?.addEventListener("loadingdone", measure);
  requestAnimationFrame(() => {
    if (typeof document !== "undefined" && document.fonts?.status === "loading") {
      void document.fonts.ready.then(() => requestAnimationFrame(measure));
      return;
    }
    measure();
  });
}

export interface SvgTextNodeProps {
  el: TextElement;
  isEditingText: boolean;
  activeFills: Paint[];
  activeStrokes: any[];
  fillLayerIndex: (f: Paint, fallback: number) => number;
  strokeLayerIndex: (s: any, fallback: number) => number;
  ctx: NodeRenderContext;
}

const PUA_ONLY_RE = /^[\uE000-\uF8FF\u{F0000}-\u{10FFFF}\s]+$/u;

export function SvgTextNode({
  el,
  isEditingText,
  activeFills,
  activeStrokes,
  fillLayerIndex,
  strokeLayerIndex,
  ctx
}: SvgTextNodeProps) {
  const defsPrefix = ctx.defsPrefix ?? "";
  const fontProblem = textFontStatus(el);
  const missingFont = fontProblem?.status === "missing" ? fontProblem.family : null;
  const topFill = topPaint(activeFills);
  const resolvedTopFill = topFill ? resolveSolidPaintBlend(topFill, activeFills, false, false) : null;
  const isGradientText = Boolean(topFill && isGradientPaint(topFill));
  const isPatternText = Boolean(topFill && topFill.type === "pattern");
  const textFill: string | undefined =
    topFill && topFill.type === "solid"
      ? resolvedTopFill?.fillVal ?? topFill.color
      : topFill && isGradientPaint(topFill)
        ? scopedDefUrl(defsPrefix, `grad_fill_${el.id}_${fillLayerIndex(topFill, 0)}`)
        : topFill && topFill.type === "pattern"
          ? scopedDefUrl(defsPrefix, `pat_${el.id}_${fillLayerIndex(topFill, 0)}`)
          : undefined;
  const patternBackground = isPatternText && topFill
    ? patternCssBackground(topFill as PatternPaint, { width: el.width, height: el.height })
    : undefined;
  const textFillOpacity = resolvedTopFill ? resolvedTopFill.opacity : 1;
  const caretColor = (isPatternText ? undefined : textFill) ?? el.style?.color ?? CANVAS_ON_SELECT;
  const primaryStroke = activeStrokes[activeStrokes.length - 1];
  const textStrokeColor = primaryStroke
    ? primaryStroke.paint && isGradientPaint(primaryStroke.paint)
      ? scopedDefUrl(defsPrefix, `grad_stroke_${el.id}_${strokeLayerIndex(primaryStroke, 0)}`)
      : primaryStroke.paint?.type === "pattern"
        ? scopedDefUrl(defsPrefix, `pat_stroke_${el.id}_${strokeLayerIndex(primaryStroke, 0)}`)
        : primaryStroke.color || CANVAS_ON_SELECT
    : undefined;
  const textStrokeCssColor =
    primaryStroke?.paint && (isGradientPaint(primaryStroke.paint) || primaryStroke.paint.type === "pattern")
      ? primaryStroke.color || CANVAS_ON_SELECT
      : textStrokeColor;
  const textStrokeWidth = primaryStroke?.width;

  const textShadowEffects = cssPaintOrder(
    (el.effects || []).filter((ef) => ef.enabled !== false && ef.type === "drop-shadow")
  );
  let computedTextShadow = el.style?.textShadow;
  if (textShadowEffects.length > 0) {
    computedTextShadow = textShadowEffects
      .map((ef: any) => `${ef.offset?.x || 0}px ${ef.offset?.y || 0}px ${ef.blur || 0}px ${ef.color || "#000000"}`)
      .join(", ");
  }

  const fontSize = el.style?.fontSize || 24;
  let maxFontSize = fontSize;
  if (el.spans && el.spans.length > 0) {
    for (const s of el.spans) {
      if (s.style?.fontSize && s.style.fontSize > maxFontSize) {
        maxFontSize = s.style.fontSize;
      }
    }
  }
  const maxLines = el.style?.maxLines;
  const clampEllipsis = el.style?.textOverflow === "ellipsis";
  const st = el.style;
  const lineHeightPx = resolveDynamicLineHeight(maxFontSize, st?.lineHeight);
  let textClamp: any = undefined;
  if (maxLines && maxLines > 0) {
    if (maxLines === 1) {
      textClamp = {
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: clampEllipsis ? "ellipsis" : "clip"
      };
    } else if (clampEllipsis) {
      textClamp = {
        display: "-webkit-box",
        WebkitBoxOrient: "vertical",
        WebkitLineClamp: maxLines,
        overflow: "hidden",
        textOverflow: "ellipsis"
      };
    } else {
      textClamp = {
        maxHeight: `${maxLines * lineHeightPx}px`,
        overflow: "hidden"
      };
    }
  }

  const decoration =
    el.spans && el.spans.length > 0 ? undefined : textDecorationCss(el.style?.textDecoration);

  const letterSpacing = resolveLetterSpacing(fontSize, st?.letterSpacing);
  const typography: any = {
    fontFamily: resolveStack(st?.fontFamily),
    fontSize: `${fontSize}px`,
    fontWeight: st?.fontWeight || 400,
    lineHeight: `${lineHeightPx}px`,
    letterSpacing: st?.letterSpacing !== undefined ? `${letterSpacing}px` : "normal",
    textAlign: st?.align || "left",
    whiteSpace: "pre-wrap",
    wordBreak: "normal",
    overflowWrap: "normal",
    textShadow: computedTextShadow || undefined
  };
  if (st?.textTransform && st.textTransform !== "none") typography.textTransform = st.textTransform;
  if (decoration) typography.textDecoration = decoration;
  if (st?.fontStyle && st.fontStyle !== "normal") typography.fontStyle = st.fontStyle;
  if (st?.fontVariantNumeric && st.fontVariantNumeric !== "normal") typography.fontVariantNumeric = st.fontVariantNumeric;
  const verticalAlign =
    el.style?.verticalAlign === "bottom"
      ? "flex-end"
      : el.style?.verticalAlign === "middle"
        ? "center"
        : "flex-start";

  const editingOffset = (() => {
    if (!isEditingText || verticalAlign === "flex-start") return 0;
    const draftHeight = measureTextBlockHeight(el, ctx.canvasTextDraft || "");
    return Math.max(0, verticalAlign === "center" ? (el.height - draftHeight) / 2 : el.height - draftHeight);
  })();

  const alignShift = trailingTrackingShift(el.style?.align, letterSpacing);

  const widthMode = resolveAxis(el, null, "width");
  const hugWidth = widthMode === "fit-content" || widthMode === "max-content";
  const noSoftWrap = el.noSoftWrap === true || el.sizing?.width === "max-content" || (isEditingText && hugWidth);
  const foWidth = Math.max(1, el.width);
  const foX = st?.align === "right" && el.width < 1 ? el.x - (foWidth - el.width) : el.x;
  const editAlignItems =
    isEditingText && noSoftWrap
      ? st?.align === "right"
        ? "flex-end"
        : st?.align === "center"
          ? "center"
          : "flex-start"
      : undefined;

  const handleDblClick = (e: MouseEvent) => {
    e.stopPropagation();
  };

  if (
    !isEditingText &&
    !el.onPath?.pathId &&
    ctx.viewportBox != null &&
    !(ctx.presentMode ?? ctx.frameTitles === false)
  ) {
    const lod = textLodMode(el, ctx.zoom);
    if (lod === "hidden") return null;
    if (lod === "greek") {
      const greekFill = topFill && topFill.type === "solid" ? (resolvedTopFill?.fillVal ?? topFill.color) : (el.style?.color ?? "#888888");
      const greekOpacity = Math.min(1, textFillOpacity * 0.45);
      const barH = Math.max(1, Math.min(el.height, lineHeightPx * 0.65));
      const barY = verticalAlign === "center" ? el.y + (el.height - barH) / 2 : verticalAlign === "flex-end" ? el.y + el.height - barH : el.y + (lineHeightPx - barH) / 2;
      return (
        <rect
          data-text-lod="greek"
          x={foX}
          y={barY}
          width={foWidth}
          height={barH}
          rx={Math.min(2, barH * 0.3)}
          fill={greekFill}
          fillOpacity={greekOpacity}
          onMouseDown={(e) => ctx.onElementMouseDown(e, el)}
          onDblClick={handleDblClick}
        />
      );
    }
  }

  if (
    !isEditingText &&
    !el.onPath?.pathId &&
    el.outline?.d &&
    (!el.content || !el.content.trim() || PUA_ONLY_RE.test(el.content))
  ) {
    return (
      <g
        transform={`translate(${el.x}, ${el.y})`}
        onMouseDown={(e) => ctx.onElementMouseDown(e, el)}
        onDblClick={handleDblClick}
      >
        {renderFills(
          el,
          activeFills,
          el.outline.d,
          el.outline.fillRule,
          fillLayerIndex,
          () => undefined,
          false,
          false,
          defsPrefix
        )}
        {renderStrokes(el, activeStrokes, el.outline.d, strokeLayerIndex, defsPrefix)}
      </g>
    );
  }

  return el.onPath?.pathId ? (
    <>
      <text
        ref={(node: SVGTextElement | null) => reportOnPathTextBounds(node, el, ctx)}
        data-font-missing={missingFont || undefined}
        fill={textFill ?? "none"}
        fillOpacity={textFillOpacity < 1 ? textFillOpacity : undefined}
        stroke={textStrokeColor}
        strokeWidth={textStrokeWidth}
        fontSize={el.style?.fontSize || 24}
        fontFamily={resolveStack(el.style?.fontFamily)}
        fontWeight={el.style?.fontWeight || 400}
        fontStyle={el.style?.fontStyle === "italic" ? "italic" : undefined}
        letterSpacing={el.style?.letterSpacing !== undefined ? `${letterSpacing}px` : "normal"}
        style={{
          textShadow: computedTextShadow || undefined,
          ...(el.style?.textTransform && el.style.textTransform !== "none"
            ? { textTransform: el.style.textTransform }
            : {})
        }}
        onMouseDown={(e) => ctx.onElementMouseDown(e, el)}
        onDblClick={handleDblClick}
      >
        <textPath
          href={`#${scopedDefId(defsPrefix, `guide_path_${el.id}`)}`}
          startOffset={`${el.onPath?.startOffset || 0}%`}
          textAnchor={el.onPath?.startOffset === 100 ? "end" : "start"}
        >
          {(() => {
            const guide = ctx.onPathGuides?.get(el.id) ?? null;
            const runs = onPathRunSpans(el, guide);
            if (!runs) return onPathRunText(el, guide);
            return runs.map((span, i) => {
              const s = span.style ?? {};
              return (
                <tspan
                  key={i}
                  fontFamily={s.fontFamily ? resolveStack(s.fontFamily) : undefined}
                  fontSize={s.fontSize ? `${s.fontSize}px` : undefined}
                  fontWeight={s.fontWeight}
                  fontStyle={s.fontStyle}
                  letterSpacing={
                    s.letterSpacing !== undefined
                      ? `${resolveLetterSpacing(s.fontSize ?? fontSize, s.letterSpacing)}px`
                      : undefined
                  }
                  fill={s.color}
                  textDecoration={textDecorationCss(s.textDecoration) || undefined}
                >
                  {span.text}
                </tspan>
              );
            });
          })()}
        </textPath>
      </text>
      {isEditingText && (
        <foreignObject
          x={el.x}
          y={el.y}
          width={Math.max(1, el.width)}
          height={Math.max(1, el.height)}
          style={{ overflow: "visible" }}
        >
          <textarea
            ref={ctx.canvasTextInputRef}
            name="canvas-text"
            value={ctx.canvasTextDraft}
            onInput={(e) => {
              if ((e as any).isComposing) return;
              ctx.setCanvasTextDraft((e.target as HTMLTextAreaElement).value);
            }}
            onCompositionEnd={(e) => {
              ctx.setCanvasTextDraft((e.target as HTMLTextAreaElement).value);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onDblClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if ((e as any).nativeEvent?.isComposing || (e as any).isComposing || e.keyCode === 229) return;
              if (e.key === "Enter") {
                if (e.shiftKey && !e.metaKey && !e.ctrlKey) return;
                e.preventDefault();
                ctx.onCommitCanvasText();
              } else if (e.key === "Escape") {
                e.preventDefault();
                ctx.onCancelCanvasText();
              }
            }}
            onBlur={ctx.onCommitCanvasText}
            style={{
              ...typography,
              color: "transparent",
              caretColor,
              background: "transparent",
              border: "none",
              outline: "none",
              resize: "none",
              position: "absolute",
              left: 0,
              top: 0,
              width: "100%",
              height: "100%",
              padding: 0,
              margin: 0,
              whiteSpace: "pre"
            }}
          />
        </foreignObject>
      )}
    </>
  ) : (
    <foreignObject
      x={foX}
      y={el.y}
      width={foWidth}
      height={Math.max(1, el.height)}
      style={{
        overflow: "visible",
        ...(textFillOpacity < 1 ? { opacity: textFillOpacity } : {})
      }}
      data-text-fill={textFill ?? "none"}
      data-text-opacity={textFillOpacity < 1 ? textFillOpacity : undefined}
      data-text-stroke={textStrokeColor}
      data-text-stroke-width={textStrokeWidth}
      data-text-shadow={computedTextShadow || undefined}
      data-font-missing={missingFont || undefined}
      onMouseDown={(e) => ctx.onElementMouseDown(e, el)}
      onDblClick={handleDblClick}
    >
      <div
        style={{
          ...typography,
          display: "flex",
          flexDirection: "column",
          justifyContent: isEditingText ? "flex-start" : verticalAlign,
          alignItems: editAlignItems,
          paddingTop: editingOffset ? `${editingOffset}px` : undefined,
          marginLeft: alignShift ? `${alignShift}px` : undefined,
          width: "100%",
          height: "100%"
        }}
      >
        <EditableTextContent
          el={el}
          isEditingText={isEditingText}
          ctx={ctx}
          typography={typography}
          textClamp={textClamp}
          maxFontSize={maxFontSize}
          isGradientText={isGradientText}
          topFill={topFill ?? null}
          patternBackground={patternBackground}
          textFill={textFill ?? "transparent"}
          caretColor={caretColor}
            primaryStroke={Boolean(primaryStroke)}
            textStrokeWidth={textStrokeWidth}
            textStrokeColor={textStrokeCssColor}
            noSoftWrap={noSoftWrap}
          />
      </div>
    </foreignObject>
  );
}
