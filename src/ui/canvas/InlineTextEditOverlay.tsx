import { useMemo } from "preact/hooks";
import type { DesignDocument, DesignElement, Paint, PatternPaint, TextElement } from "../../core/dsl/types";
import { measureTextBlockHeight, resolveDynamicLineHeight, resolveLetterSpacing } from "../../core/compile";
import { cssPaintOrder, topPaint } from "../../core/dsl/paint-stack";
import { textDecorationCss } from "../../core/dsl/text-decoration";
import { resolveStack } from "../../core/font-stack";
import { textFontStatus } from "../../core/fonts/font-status";
import { isGradientPaint } from "../../core/geometry/gradient-utils";
import { buildOnPathGuides, onPathRunSpans, onPathRunText } from "../../core/geometry/on-path";
import { resolveSolidPaintBlend } from "../../core/geometry/paint-blend";
import { patternCssBackground } from "../../core/geometry/pattern-tile";
import { resolveAxis } from "../../core/geometry/resolve-axis";
import { trailingTrackingShift } from "../../core/geometry/text-measure";
import { findElementById } from "../../core/geometry/tree-ops";
import { findNodeById, worldMatrixOf } from "../../core/interactions/component-swap";
import type { TextEditRange } from "../../core/interactions/text-spans";
import { CANVAS_ON_SELECT } from "./canvas-colors";
import { EditableTextContent } from "./EditableTextContent";
import type { NodeRenderContext } from "./NodeRenderContext";
import { OnPathTextCaret, OnPathTextInput } from "./OnPathTextCaret";
import { buildReferenceRegistry } from "./reference-registry";

export interface InlineTextEditOverlayProps {
  doc: DesignDocument;
  docRef: { current: DesignDocument };
  allElements: DesignElement[];
  editingCanvasTextId: string;
  zoom: number;
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  activeTool: string;
  canvasTextDraft: string;
  setCanvasTextDraft: (s: string, edit?: TextEditRange) => void;
  canvasTextInputRef: { current: HTMLTextAreaElement | null };
  onElementMouseDown: (e: any, el: DesignElement) => void;
  onStartCanvasTextEdit: (el: TextElement) => void;
  onTextSelect?: (range: { start: number; end: number } | null) => void;
  onCommitCanvasText: () => void;
  onCancelCanvasText: () => void;
  onUndoCanvasText?: () => string | null;
  onRedoCanvasText?: () => string | null;
  onOnPathTextBounds?: (id: string, box: { x: number; y: number; width: number; height: number }) => void;
}

export function InlineTextEditOverlay({
  doc,
  docRef,
  allElements,
  editingCanvasTextId,
  zoom,
  selectedIds,
  setSelectedIds,
  activeTool,
  canvasTextDraft,
  setCanvasTextDraft,
  canvasTextInputRef,
  onElementMouseDown,
  onStartCanvasTextEdit,
  onTextSelect,
  onCommitCanvasText,
  onCancelCanvasText,
  onUndoCanvasText,
  onRedoCanvasText,
  onOnPathTextBounds
}: InlineTextEditOverlayProps) {
  const el = useMemo(() => {
    const found = findNodeById(doc, editingCanvasTextId);
    return found && found.type === "text" ? (found as TextElement) : null;
  }, [doc, editingCanvasTextId]);

  const registry = useMemo(() => buildReferenceRegistry(doc), [doc]);
  const onPathGuides = useMemo(
    () => (el?.onPath?.pathId ? buildOnPathGuides(allElements) : undefined),
    [el?.onPath?.pathId, allElements]
  );

  if (!el) return null;

  const m = worldMatrixOf(doc, el);
  const transform = `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`;

  const rawFills = el.fills ?? [];
  const activeFills: Paint[] =
    el.fillEnabled === false ? [] : rawFills.filter((f) => f && f.enabled !== false);
  const rawStrokes = el.strokes ?? [];
  const activeStrokes = rawStrokes.filter((s: any) => s && s.enabled !== false && s.width > 0);

  const fontProblem = textFontStatus(el);
  const missingFont = fontProblem?.status === "missing" ? fontProblem.family : null;
  const topFill = topPaint(activeFills);
  const resolvedTopFill = topFill ? resolveSolidPaintBlend(topFill, activeFills, false, false) : null;
  const isGradientText = Boolean(topFill && isGradientPaint(topFill));
  const isPatternText = Boolean(topFill && topFill.type === "pattern");
  const textFill: string | undefined =
    topFill && topFill.type === "solid"
      ? resolvedTopFill?.fillVal ?? topFill.color
      : topFill && isGradientPaint(topFill) && "from" in topFill && typeof topFill.from === "string"
        ? topFill.from
        : undefined;
  const patternBackground =
    isPatternText && topFill
      ? patternCssBackground(topFill as PatternPaint, { width: el.width, height: el.height })
      : undefined;
  const textFillOpacity = resolvedTopFill ? resolvedTopFill.opacity : 1;
  const caretColor = (isPatternText ? undefined : textFill) ?? el.style?.color ?? CANVAS_ON_SELECT;
  const primaryStroke = activeStrokes[activeStrokes.length - 1];
  const textStrokeCssColor = primaryStroke ? primaryStroke.color || CANVAS_ON_SELECT : undefined;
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
  const st = el.style;
  const lineHeightPx = resolveDynamicLineHeight(maxFontSize, st?.lineHeight);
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
  if (st?.fontVariantNumeric && st.fontVariantNumeric !== "normal") {
    typography.fontVariantNumeric = st.fontVariantNumeric;
  }

  const verticalAlign =
    el.style?.verticalAlign === "bottom"
      ? "flex-end"
      : el.style?.verticalAlign === "middle"
        ? "center"
        : "flex-start";
  const editingOffset = (() => {
    if (verticalAlign === "flex-start") return 0;
    const draftHeight = measureTextBlockHeight(el, canvasTextDraft || "");
    return Math.max(0, verticalAlign === "center" ? (el.height - draftHeight) / 2 : el.height - draftHeight);
  })();
  const alignShift = trailingTrackingShift(el.style?.align, letterSpacing);
  const widthMode = resolveAxis(el, null, "width");
  const hugWidth = widthMode === "fit-content" || widthMode === "max-content";
  const noSoftWrap = el.noSoftWrap === true || el.sizing?.width === "max-content" || hugWidth;
  const foWidth = Math.max(1, el.width);
  const foX = st?.align === "right" && el.width < 1 ? el.x - (foWidth - el.width) : el.x;
  const editAlignItems = noSoftWrap
    ? st?.align === "right"
      ? "flex-end"
      : st?.align === "center"
        ? "center"
        : "flex-start"
    : undefined;

  const ctx: NodeRenderContext = {
    docRef,
    registry,
    zoom,
    rasterScale: zoom,
    worldBounds: new Map(),
    viewportBox: null,
    selectedIds,
    setSelectedIds,
    activeTool,
    dragOverFrameId: null,
    editingCanvasTextId,
    onPathGuides,
    canvasTextDraft,
    setCanvasTextDraft,
    canvasTextInputRef,
    onElementMouseDown,
    onStartCanvasTextEdit,
    onTextSelect,
    onCommitCanvasText,
    onCancelCanvasText,
    onUndoCanvasText,
    onRedoCanvasText,
    onOnPathTextBounds,
    defsPrefix: "ite_"
  };

  if (el.onPath?.pathId) {
    const guide = onPathGuides?.get(el.id) ?? null;
    const guideTarget = findElementById(allElements, el.onPath.pathId);
    const guideId = `ite_guide_path_${el.id}`;
    const onPathTextRef = { current: null as SVGTextElement | null };
    const runs = onPathRunSpans(el, guide);

    return (
      <g
        data-overlay="true"
        data-inline-text-edit="true"
        data-element-id={el.id}
        transform={transform}
      >
        {guide && guideTarget && (
          <defs>
            <path
              id={guideId}
              d={guide.d}
              transform={`translate(${guideTarget.x}, ${guideTarget.y})`}
            />
          </defs>
        )}
        <text
          ref={(node: SVGTextElement | null) => {
            onPathTextRef.current = node;
          }}
          data-font-missing={missingFont || undefined}
          fill={textFill ?? el.style?.color ?? "none"}
          fillOpacity={textFillOpacity < 1 ? textFillOpacity : undefined}
          stroke={textStrokeCssColor}
          strokeWidth={textStrokeWidth}
          fontSize={fontSize}
          fontFamily={resolveStack(st?.fontFamily)}
          fontWeight={st?.fontWeight || 400}
          fontStyle={st?.fontStyle === "italic" ? "italic" : undefined}
          letterSpacing={st?.letterSpacing !== undefined ? `${letterSpacing}px` : "normal"}
          style={{
            pointerEvents: "none",
            textShadow: computedTextShadow || undefined,
            ...(st?.textTransform && st.textTransform !== "none" ? { textTransform: st.textTransform } : {})
          }}
        >
          <textPath
            href={`#${guideId}`}
            startOffset={`${el.onPath.startOffset || 0}%`}
            textAnchor={el.onPath.startOffset === 100 ? "end" : "start"}
          >
            {runs
              ? runs.map((span, i) => {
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
                })
              : onPathRunText(el, guide)}
          </textPath>
        </text>
        <foreignObject
          x={el.x - Math.max(8, fontSize * 0.5)}
          y={el.y - Math.max(8, fontSize * 0.5)}
          width={Math.max(1, el.width) + Math.max(8, fontSize * 0.5) * 2}
          height={Math.max(1, el.height) + Math.max(8, fontSize * 0.5) * 2}
          style={{ overflow: "visible", pointerEvents: "auto" }}
        >
          <OnPathTextInput
            textRef={onPathTextRef}
            inputRef={canvasTextInputRef}
            fontSize={fontSize}
            draft={canvasTextDraft}
            typography={typography}
            onChangeDraft={setCanvasTextDraft}
            onSelectRange={onTextSelect}
            onCommit={onCommitCanvasText}
            onCancel={onCancelCanvasText}
          />
        </foreignObject>
        <OnPathTextCaret
          textRef={onPathTextRef}
          inputRef={canvasTextInputRef}
          guidePathId={guideId}
          startOffset={el.onPath.startOffset || 0}
          draft={canvasTextDraft}
          fontSize={fontSize}
          caretColor={caretColor}
          zoom={zoom}
          fallbackX={el.x}
          fallbackY={el.y}
        />
      </g>
    );
  }

  return (
    <g
      data-overlay="true"
      data-inline-text-edit="true"
      data-element-id={el.id}
      transform={transform}
    >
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
        data-text-stroke={textStrokeCssColor}
        data-text-stroke-width={textStrokeWidth}
        data-text-shadow={computedTextShadow || undefined}
        data-font-missing={missingFont || undefined}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div
          style={{
            ...typography,
            display: "flex",
            flexDirection: "column",
            justifyContent: "flex-start",
            alignItems: editAlignItems,
            paddingTop: editingOffset ? `${editingOffset}px` : undefined,
            marginLeft: alignShift ? `${alignShift}px` : undefined,
            width: "100%",
            height: "100%"
          }}
        >
          <EditableTextContent
            el={el}
            isEditingText={true}
            ctx={ctx}
            typography={typography}
            textClamp={undefined}
            maxFontSize={maxFontSize}
            isGradientText={isGradientText}
            topFill={topFill ?? null}
            patternBackground={patternBackground}
            textFill={textFill ?? "transparent"}
            caretColor={caretColor}
            primaryStroke={Boolean(primaryStroke)}
            textStrokeWidth={textStrokeWidth}
            textStrokeColor={textStrokeCssColor ?? ""}
            noSoftWrap={noSoftWrap}
          />
        </div>
      </foreignObject>
    </g>
  );
}
