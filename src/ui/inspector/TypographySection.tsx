import { useRef, useState } from "preact/hooks";
import { TextElement, DesignElement, DesignDocument, TextStyleDefinition, TextStyle, TextDecorationLine } from "../../core/dsl/types";
import { ScrubInput } from "../ScrubInput";
import { SegmentedControl } from "../SegmentedControl";
import { TypographyFields } from "./typography-fields";
import { TypographyMorePopover } from "./TypographyMorePopover";
import { t } from "../../i18n";
import { AlignLeft, AlignCenter, AlignRight, AlignVerticalJustifyStart, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, MoreHorizontal, Unlink } from "lucide-react";
import { Button } from "../Button";
import { StylePill } from "./StylePill";
import { DEFAULT_FONT_FAMILY } from "../../core/font-stack";
import { renderStylePreview } from "./StylePreview";
import { addTokenToDoc, bindTextStyle, unbindTextStyle } from "../../core/interactions/style-ops";
import {
  bindNumberTokenToElement,
  findNumberToken,
  unbindNumberTokenFromElement
} from "../../core/interactions/number-token-ops";
import { NumberTokenPicker } from "./NumberTokenPicker";
import { applySpanStyleToRange, spanRangeHasDecoration, spanRangeIsItalic, spanRangeMixed, spanStyleAt, toggleSpanDecoration } from "../../core/interactions/text-spans";
import { anchorTextBoxRightEdge } from "../../core/layout/text-edit-box";
import type { ActiveTextRange } from "../hooks/useInlineEditing";
import { DECORATION_LINES, hasDecoration, toggledDecoration } from "../../core/dsl/text-decoration";
import { useStyleBindAction } from "../hooks/useStyleBindAction";
import { Section } from "./SectionHeader";
import { TEXT_FIELD_CLASS } from "../ScrubInput";
import { SUB_LABEL_CLASS } from "../label-tier";
import { MIXED_LABEL, resolveAcross } from "./mixed";
import { ROW_SPREAD_CLASS } from "../row-style";
import type { ElementEditState } from "../../core/prototype/element-states";

interface TypographySectionProps {
  textElement: TextElement;
  activeSelection?: ActiveTextRange | null;
  docRef: { current: DesignDocument };
  elements: DesignElement[];
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
  onCommitSnapshot: (newDoc: DesignDocument) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  stateEditing?: boolean;
  stateModified?: boolean;
  editingState?: ElementEditState;
}

export function TypographySection({
  textElement,
  elements,
  activeSelection,
  docRef,
  onMutate,
  onCommitSnapshot,
  onDragStart,
  onDragEnd,
  stateEditing = false,
  stateModified = false,
  editingState = "default"
}: TypographySectionProps) {
  const [tokenPicker, setTokenPicker] = useState<{
    prop: "fontSize" | "lineHeight" | "letterSpacing";
    anchor: HTMLElement;
  } | null>(null);
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const moreOwnerRef = useRef<string | undefined>(undefined);
  if (moreOwnerRef.current !== textElement?.id) {
    moreOwnerRef.current = textElement?.id;
    if (moreAnchor) setMoreAnchor(null);
  }

  const boundStyle = (docRef.current.styles || []).find(
    (s) => s.id === textElement?.textStyleId && s.styleType === "text"
  ) as TextStyleDefinition | undefined;

  const styleBind = useStyleBindAction<TextStyleDefinition>({
    styleType: "text",
    boundStyle,
    docRef,
    currentSelection: {
      type: "text",
      elementId: textElement?.id,
      textStyle: {
        ...(textElement.style || {
          fontFamily: DEFAULT_FONT_FAMILY,
          fontSize: 16,
          fontWeight: 400,
          color: "#000000"
        }),
        ...(textElement.tokenBindings ? { tokenBindings: textElement.tokenBindings } : {})
      }
    },
    bind: (el, style) => bindTextStyle(el as TextElement, style) as DesignElement,
    unbind: (el, bound) => unbindTextStyle(el as TextElement, bound) as DesignElement,
    onMutate,
    onCommitSnapshot,
    editingState,
    triggerProps: { "data-text-style-trigger": "1" }
  });

  const textStyle = textElement.style || {};
  let currentFont = textStyle.fontFamily || DEFAULT_FONT_FAMILY;
  let currentWeight = textStyle.fontWeight || 400;
  let currentSize = textStyle.fontSize || 24;
  let currentLetterSpacing = textStyle.letterSpacing || 0;

  const tokenName = (prop: "fontSize" | "lineHeight" | "letterSpacing") => {
    const boundId = textElement.tokenBindings?.[prop];
    return boundId ? findNumberToken(docRef.current.tokens ?? [], boundId)?.name : undefined;
  };

  const hasRangeSelection = Boolean(
    activeSelection &&
    activeSelection.elementId === textElement?.id &&
    typeof activeSelection.start === "number" &&
    typeof activeSelection.end === "number" &&
    activeSelection.start < activeSelection.end
  );

  const contentLength = (textElement.content || "").length;
  const clampedRange = hasRangeSelection
    ? {
      elementId: activeSelection!.elementId,
      start: Math.min(activeSelection!.start, contentLength),
      end: Math.min(activeSelection!.end, contentLength)
    }
    : null;
  const rangeSelection = clampedRange && clampedRange.start < clampedRange.end ? clampedRange : null;

  const runStyle = rangeSelection ? spanStyleAt(textElement, rangeSelection.start) : undefined;
  if (runStyle) {
    if (runStyle.fontFamily) currentFont = runStyle.fontFamily;
    if (runStyle.fontWeight) currentWeight = runStyle.fontWeight as number;
    if (runStyle.fontSize) currentSize = runStyle.fontSize;
    if (runStyle.letterSpacing !== undefined) currentLetterSpacing = runStyle.letterSpacing;
  }

  const currentAlign = textStyle.align || "left";
  const currentVAlign = textStyle.verticalAlign || "top";

  const styleOwnsType = Boolean(boundStyle);

  const multi = elements.length > 1;
  const styleOf = (el: DesignElement) => ((el as TextElement).style || {}) as TextStyle;
  const agreed = <T,>(pick: (st: TextStyle) => T) =>
    multi ? resolveAcross(elements, (el) => pick(styleOf(el))).mixed : false;
  const mixedFont = agreed((st) => st.fontFamily || DEFAULT_FONT_FAMILY);
  const mixedWeight = agreed((st) => st.fontWeight || 400);
  const mixedSize = agreed((st) => st.fontSize || 24);
  const mixedLineHeight = agreed((st) => st.lineHeight);
  const mixedLetterSpacing = agreed((st) => st.letterSpacing || 0);
  const rangeMixedFont = rangeSelection
    ? spanRangeMixed(textElement, rangeSelection, (st) => st?.fontFamily ?? (textStyle.fontFamily || DEFAULT_FONT_FAMILY))
    : false;
  const rangeMixedWeight = rangeSelection
    ? spanRangeMixed(textElement, rangeSelection, (st) => st?.fontWeight ?? (textStyle.fontWeight || 400))
    : false;
  const rangeMixedSize = rangeSelection
    ? spanRangeMixed(textElement, rangeSelection, (st) => st?.fontSize ?? (textStyle.fontSize || 24))
    : false;
  const rangeMixedLetterSpacing = rangeSelection
    ? spanRangeMixed(textElement, rangeSelection, (st) => st?.letterSpacing ?? (textStyle.letterSpacing || 0))
    : false;
  const mixedAlign = agreed((st) => st.align || "left");
  const mixedVAlign = agreed((st) => st.verticalAlign || "top");
  const mixedDecoration = (line: string) =>
    agreed((st) => hasDecoration(st.textDecoration, line as TextDecorationLine));
  const mixedFigures = agreed((st) => st.fontVariantNumeric || "normal");
  const truncateMode =
    textStyle.maxLines === undefined
      ? "off"
      : textStyle.textOverflow === "ellipsis"
        ? "ellipsis"
        : "clip";

  const setStyle = (partial: Partial<TextStyle>, commit = true) =>
    onMutate((el) => ({ ...el, style: { ...((el as TextElement).style || {}), ...partial } }), commit);

  const applyStyleUpdate = (partial: Partial<TextStyle>, commitImmediately = true) => {
    if (rangeSelection) {
      onMutate(
        (el) =>
          anchorTextBoxRightEdge(
            el as TextElement,
            applySpanStyleToRange(el as TextElement, rangeSelection, partial)
          ),
        commitImmediately
      );
    } else {
      setStyle(partial, commitImmediately);
    }
  };

  const armedStyleValues: string[] = DECORATION_LINES.filter((l) =>
    rangeSelection ? spanRangeHasDecoration(textElement, rangeSelection, l) : hasDecoration(textStyle.textDecoration, l)
  );
  if (rangeSelection ? spanRangeIsItalic(textElement, rangeSelection) : textStyle.fontStyle === "italic") {
    armedStyleValues.push("italic");
  }

  const allHave = (line: TextDecorationLine) =>
    rangeSelection
      ? spanRangeHasDecoration(textElement, rangeSelection, line)
      : hasDecoration(textStyle.textDecoration, line);
  if (multi) {
    const disagreed = new Set<string>();
    if (mixedDecoration("italic")) disagreed.add("italic");
    for (const l of DECORATION_LINES) {
      if (mixedDecoration(l) && allHave(l)) disagreed.add(l);
    }
    for (const d of disagreed) {
      const at = armedStyleValues.indexOf(d);
      if (at !== -1) armedStyleValues.splice(at, 1);
    }
  }

  const toggleFontStyle = (next: boolean) => {
    applyStyleUpdate({ fontStyle: next ? "italic" : rangeSelection ? "normal" : undefined }, true);
  };

  const toggleDecoration = (line: TextDecorationLine, next: boolean) => {
    if (rangeSelection) {
      onMutate((el) => toggleSpanDecoration(el as TextElement, rangeSelection, line), true);
      return;
    }
    const lines = toggledDecoration(textStyle.textDecoration, line, next);
    applyStyleUpdate({ textDecoration: lines.length > 0 ? lines : undefined }, true);
  };

  return (
    <Section
      id="typography"
      title={t("properties.typography")}
      modified={stateModified}
      data-typography-section="true"
      trailing={
        <>
          {styleBind.trigger}
          {styleBind.picker}
        </>
      }
    >

      {boundStyle && (
        <StylePill
          rowProps={{ "data-text-style-pill": boundStyle.id }}
          styleName={boundStyle.name}
          preview={renderStylePreview(boundStyle, "w-4 h-4")}
          subtitle={`${boundStyle.style.fontFamily || DEFAULT_FONT_FAMILY} · ${boundStyle.style.fontSize || 16}px`}
          selectTitle={t("styles.editStyle")}
          onSelect={styleBind.openFrom}
          onUnlink={() => onMutate((el) => unbindTextStyle(el as TextElement, boundStyle) as DesignElement, true)}
          unlinkTitle={t("styles.detachStyle")}
        />
      )}

      {!styleOwnsType && (
        <TypographyFields
          fontFamily={currentFont}
          fontWeight={currentWeight}
          fontSize={currentSize}
          lineHeight={textElement.style?.lineHeight}
          letterSpacing={currentLetterSpacing}
          mixed={{
            fontFamily: mixedFont || rangeMixedFont,
            fontWeight: mixedWeight || rangeMixedWeight,
            fontSize: mixedSize || rangeMixedSize,
            lineHeight: mixedLineHeight,
            letterSpacing: mixedLetterSpacing || rangeMixedLetterSpacing
          }}
          tokens={
            stateEditing
              ? {}
              : {
                  fontSize: {
                    name: tokenName("fontSize"),
                    onDetach: textElement.tokenBindings?.fontSize
                      ? () => onMutate((el) => unbindNumberTokenFromElement(el, "fontSize"), true)
                      : undefined
                  },
                  lineHeight: {
                    name: tokenName("lineHeight"),
                    onDetach: textElement.tokenBindings?.lineHeight
                      ? () => onMutate((el) => unbindNumberTokenFromElement(el, "lineHeight"), true)
                      : undefined
                  },
                  letterSpacing: {
                    name: tokenName("letterSpacing"),
                    onDetach: textElement.tokenBindings?.letterSpacing
                      ? () => onMutate((el) => unbindNumberTokenFromElement(el, "letterSpacing"), true)
                      : undefined
                  }
                }
          }
          onOpenTokenPicker={stateEditing ? undefined : (prop, anchor) => setTokenPicker({ prop, anchor })}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={(patch, commit) =>
            "lineHeight" in patch
              ? setStyle(patch as Partial<TextStyle>, commit)
              : applyStyleUpdate(patch as Partial<TextStyle>, commit)
          }
        />
      )}

      <div className="grid grid-cols-2 gap-2">
        <SegmentedControl<string>
          className="w-full"
          value={mixedAlign ? "" : currentAlign}
          onChange={(v) => setStyle({ align: v as any })}
          items={[
            { value: "left", icon: <AlignLeft size={12} />, title: t("alignText.left"), grow: true },
            { value: "center", icon: <AlignCenter size={12} />, title: t("alignText.center"), grow: true },
            { value: "right", icon: <AlignRight size={12} />, title: t("alignText.right"), grow: true }
          ]}
        />

        <SegmentedControl<"top" | "middle" | "bottom">
          className="w-full"
          value={mixedVAlign ? ("" as "top") : currentVAlign}
          onChange={(verticalAlign) => setStyle({ verticalAlign })}
          items={[
            { value: "top", icon: <AlignVerticalJustifyStart size={12} />, title: t("alignText.top"), grow: true },
            { value: "middle", icon: <AlignVerticalJustifyCenter size={12} />, title: t("alignText.middle"), grow: true },
            { value: "bottom", icon: <AlignVerticalJustifyEnd size={12} />, title: t("alignText.bottom"), grow: true }
          ]}
        />
      </div>

      <Button
        variant="bar"
        data-typography-more="true"
        title={t("typography.more")}
        aria-label={t("typography.more")}
        aria-expanded={Boolean(moreAnchor)}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => setMoreAnchor((prev) => (prev ? null : e.currentTarget))}
      >
        <MoreHorizontal size={12} />
      </Button>

      {moreAnchor && (
        <TypographyMorePopover
          anchor={moreAnchor}
          onClose={() => setMoreAnchor(null)}
          styleOwnsType={styleOwnsType}
          armedStyleValues={armedStyleValues}
          onToggleDecoration={(value, next) =>
            value === "italic"
              ? toggleFontStyle(next)
              : toggleDecoration(value as TextDecorationLine, next)
          }
          textTransform={textElement.style?.textTransform}
          onChangeTextTransform={(next) => setStyle({ textTransform: next })}
          figuresValue={mixedFigures ? "" : textStyle.fontVariantNumeric === "tabular-nums" ? "tabular-nums" : "normal"}
          onChangeFigures={(v) => {
            onMutate((el) => {
              const style = { ...((el as TextElement).style || {}) };
              if (v === "tabular-nums") style.fontVariantNumeric = "tabular-nums";
              else delete style.fontVariantNumeric;
              return { ...el, style };
            }, true);
          }}
          truncateMode={truncateMode}
          maxLines={textStyle.maxLines}
          onChangeTruncate={(v) =>
            setStyle(
              v === "off"
                ? { maxLines: undefined, textOverflow: undefined }
                : { maxLines: textStyle.maxLines ?? 2, textOverflow: v as any }
            )
          }
          onChangeMaxLines={(l) => setStyle({ maxLines: l }, false)}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
        />
      )}

      {!stateEditing && textElement.onPath && (
        <div className="pt-2 border-t border-rule-strong space-y-1.5">
          <div className={ROW_SPREAD_CLASS}>
            <span className={SUB_LABEL_CLASS}>{t("typography.pathOffset")}</span>
            <Button
              variant="danger"
              size="icon"
              data-path-detach="true"
              title={t("typography.detachFromPath")}
              aria-label={t("typography.detachFromPath")}
              onClick={() => {
                onMutate((el) => {
                  const { onPath: _, ...rest } = el as TextElement;
                  return rest as TextElement;
                }, true);
              }}
            >
              <Unlink size={12} />
            </Button>
          </div>
          <ScrubInput
            label="%"
            value={textElement.onPath?.startOffset || 0}
            min={0}
            max={100}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onChange={(startOffset) =>
              onMutate((el) => ({ ...el, onPath: { ...(el as TextElement).onPath!, startOffset } }))
            }
          />
          <SegmentedControl<"out" | "in">
            className="w-full"
            value={textElement.onPath?.side === "in" ? "in" : "out"}
            onChange={(side) =>
              onMutate((el) => ({ ...el, onPath: { ...(el as TextElement).onPath!, side } }))
            }
            items={[
              { value: "out", label: t("typography.pathSideOut"), title: t("typography.pathSideOutHint"), grow: true },
              { value: "in", label: t("typography.pathSideIn"), title: t("typography.pathSideInHint"), grow: true }
            ]}
          />
        </div>
      )}

      {tokenPicker && (
        <NumberTokenPicker
          doc={docRef.current}
          docRef={docRef}
          anchor={tokenPicker.anchor}
          category="typography"
          boundTokenId={textElement.tokenBindings?.[tokenPicker.prop]}
          currentValue={
            tokenPicker.prop === "fontSize"
              ? currentSize
              : tokenPicker.prop === "letterSpacing"
                ? typeof currentLetterSpacing === "number"
                  ? currentLetterSpacing
                  : parseFloat(String(currentLetterSpacing)) || 0
                : typeof textElement.style?.lineHeight === "number"
                  ? textElement.style.lineHeight
                  : parseFloat(String(textElement.style?.lineHeight || currentSize)) || 0
          }
          onSelect={(token) => {
            if (!docRef.current.tokens?.some((t) => t.id === token.id)) {
              docRef.current = addTokenToDoc(docRef.current, token);
            }
            onMutate((el) => bindNumberTokenToElement(el, tokenPicker.prop, token.id, token.value), true);
            setTokenPicker(null);
          }}
          onDetach={() => {
            onMutate((el) => unbindNumberTokenFromElement(el, tokenPicker.prop), true);
            setTokenPicker(null);
          }}
          onCommitSnapshot={onCommitSnapshot}
          onClose={() => setTokenPicker(null)}
        />
      )}
    </Section>
  );
}
