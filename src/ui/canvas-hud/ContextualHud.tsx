import { useRef, useState } from "preact/hooks";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  SquareRoundCorner,
  X
} from "lucide-react";
import type {
  ColorToken,
  DesignDocument,
  DesignElement,
  FrameElement,
  Paint,
  TextElement,
  TextStyle,
  TextStyleDefinition
} from "../../core/dsl/types";
import { DEFAULT_FONT_FAMILY } from "../../core/font-stack";
import { getActivePage, isBorderRadiusHolder, updateActivePageElements } from "../../core/dsl/document-ops";
import { layoutOf } from "../../core/dsl/layout-flat";
import { parseCornerRadii } from "../../core/geometry/rounded-box";
import { findParentById, isContainer, isSectionElement } from "../../core/geometry/tree-ops";
import {
  bindNumberTokenToElement,
  findNumberToken,
  unbindNumberTokenFromElement
} from "../../core/interactions/number-token-ops";
import {
  applyPaintToFillIndex,
  applyPaintToStrokeIndex,
  collectFillLayers,
  collectStrokeLayers,
  selectedColorCss,
  type SelectedColor
} from "../../core/interactions/selected-colors";
import { addTokenToDoc, unbindTextStyle } from "../../core/interactions/style-ops";
import { applySpanStyleToRange, spanRangeMixed, spanStyleAt } from "../../core/interactions/text-spans";
import { anchorTextBoxRightEdge } from "../../core/layout/text-edit-box";
import type { NumberTokenCategory } from "../../core/dsl/types";
import { t } from "../../i18n";
import { Button } from "../Button";
import { ColorPanel } from "../ColorPanel";
import { SegmentedControl } from "../SegmentedControl";
import { ScrubInput } from "../ScrubInput";
import { NumberTokenPicker } from "../inspector/NumberTokenPicker";
import { StylePill } from "../inspector/StylePill";
import { renderStylePreview } from "../inspector/StylePreview";
import { TypographyFields } from "../inspector/typography-fields";
import { PAINT_SWATCH_CLASS } from "../inspector/paint-row-style";
import type { ActiveTextRange } from "../hooks/useInlineEditing";
import { useRefEffect } from "../hooks/lifecycle";
import { useSignalValue } from "../hooks/useSignalValue";
import { startPanelDrag } from "../panel-drag";
import { COLOR_TABS, type PaintTab } from "../paint-kind";
import {
  DEFAULT_RIGHT_WIDTH,
  contextualCardOpen,
  contextualCardPos,
  ctxScrubbing,
  leftPanelOpen,
  leftPanelPlacement,
  leftPanelWidth,
  rightPanelOpen,
  rightPanelPlacement,
  setContextualCardOpen,
  setRightPanelOpen
} from "../workspace-state";
import { ancestorChain } from "../../core/interactions/component-swap";
import { ContextualLayersSection } from "./ContextualLayersSection";
import { ContextualLayoutSection } from "./ContextualLayoutSection";
import { ContextualSizeFields } from "./ContextualSizeFields";
import { CTX_CARD_WIDTH, placeContextualCard, selectionScreenBox } from "./placement";

interface ContextualHudProps {
  visible: boolean;
  doc: DesignDocument;
  docRef: { current: DesignDocument };
  primarySelected: DesignElement | null;
  selectedElements: DesignElement[];
  selectedIds: Set<string>;
  multiBounds: { minX: number; minY: number; width: number; height: number } | null;
  zoom: number;
  pan: { x: number; y: number };
  activeTextSelection?: ActiveTextRange | null;
  onSelect: (ids: Set<string>) => void;
  onToggleVisibility: (id: string, nextVisible: boolean) => void;
  onToggleLock: (id: string, nextLocked: boolean) => void;
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
  onCommitSnapshot?: (newDoc: DesignDocument) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onWriteDoc: (newDoc: DesignDocument, discrete?: boolean) => void;
}

type TokenProp = "width" | "height" | "gap" | "borderRadius" | "fontSize" | "lineHeight" | "letterSpacing";

const PATTERN_EDIT_TABS: PaintTab[] = [...COLOR_TABS, "pattern"];
const SHADER_EDIT_TABS: PaintTab[] = [...COLOR_TABS, "shader"];

export function ContextualHud({
  visible,
  doc,
  docRef,
  primarySelected,
  selectedElements,
  selectedIds,
  multiBounds,
  zoom,
  pan,
  activeTextSelection,
  onSelect,
  onToggleVisibility,
  onToggleLock,
  onMutate,
  onCommitSnapshot,
  onDragStart,
  onDragEnd,
  onWriteDoc
}: ContextualHudProps) {
  const cardOpen = useSignalValue(contextualCardOpen);
  const customPos = useSignalValue(contextualCardPos);
  const isScrubbing = useSignalValue(ctxScrubbing);
  const leftOpen = useSignalValue(leftPanelOpen);
  const leftPlacement = useSignalValue(leftPanelPlacement);
  const leftWidth = useSignalValue(leftPanelWidth);
  const rightOpen = useSignalValue(rightPanelOpen);
  const rightPlacement = useSignalValue(rightPanelPlacement);
  const [dragging, setDragging] = useState(false);
  const [tokenPicker, setTokenPicker] = useState<{
    prop: TokenProp;
    category: NumberTokenCategory;
    value: number;
    anchor: HTMLElement;
  } | null>(null);
  const [editingColor, setEditingColor] = useState<{
    paintIndex: number;
    anchor: HTMLElement;
  } | null>(null);
  const ownerIdRef = useRef<string | null>(null);
  const keepCardPosRef = useRef<string | null>(null);
  const layerRootIdRef = useRef<string | null>(null);
  const nextOwnerId = primarySelected?.id ?? null;
  if (ownerIdRef.current !== nextOwnerId) {
    ownerIdRef.current = nextOwnerId;
    if (keepCardPosRef.current && keepCardPosRef.current === nextOwnerId) {
      keepCardPosRef.current = null;
    } else {
      if (customPos !== null) contextualCardPos.value = null;
      layerRootIdRef.current = nextOwnerId;
    }
    if (tokenPicker) setTokenPicker(null);
    if (editingColor) setEditingColor(null);
  }
  const [vp, setVp] = useState(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 800
  }));
  const resizeHost = useRefEffect<HTMLDivElement>(() => {
    const onResize = () => setVp({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  });

  if (!visible || !cardOpen || selectedElements.length !== 1 || !primarySelected) return null;
  const selection = selectionScreenBox(doc, primarySelected, multiBounds, zoom, pan);
  if (!selection) return null;

  const leftInset = leftOpen && leftPlacement === "docked" ? leftWidth : 12;
  const rightInset = rightOpen && rightPlacement === "docked" ? DEFAULT_RIGHT_WIDTH : 0;

  const autoPos = placeContextualCard(
    selection,
    vp,
    { left: leftInset, right: rightInset }
  );
  const cardPos = customPos ?? autoPos;

  const single = primarySelected;
  const isComp =
    single.type === "component" || single.type === "instance" || single.type === "componentSet";
  const isText = single.type === "text";
  const isFrame = isContainer(single);
  const hasRadius = isBorderRadiusHolder(single);
  const radiusVal = isBorderRadiusHolder(single) ? parseCornerRadii(single.borderRadius)[0] ?? 0 : 0;
  const parent = findParentById(getActivePage(doc).children, single.id);
  const parentLayout = parent ? layoutOf(parent) : undefined;
  const hudFrame =
    isFrame && !isSectionElement(single) && single.type !== "boolean" && !single.__instanceId
      ? (single as FrameElement)
      : undefined;
  const opacityVal = Math.round(((single.opacity ?? 1) as number) * 100);
  const textEl = isText ? (single as TextElement) : null;
  const textStyle = (textEl?.style ?? {}) as TextStyle;
  const rangeSelection = (() => {
    if (
      !textEl ||
      !activeTextSelection ||
      activeTextSelection.elementId !== textEl.id ||
      activeTextSelection.start >= activeTextSelection.end
    ) {
      return null;
    }
    const len = (textEl.content || "").length;
    const start = Math.min(Math.max(0, activeTextSelection.start), len);
    const end = Math.min(Math.max(0, activeTextSelection.end), len);
    return start < end ? { elementId: textEl.id, start, end } : null;
  })();
  const runStyle = textEl && rangeSelection ? spanStyleAt(textEl, rangeSelection.start) : undefined;
  const baseFont = textStyle.fontFamily || DEFAULT_FONT_FAMILY;
  const currentFont = runStyle?.fontFamily || baseFont;
  const currentWeight = runStyle?.fontWeight ?? textStyle.fontWeight ?? 400;
  const currentSize = runStyle?.fontSize ?? textStyle.fontSize ?? 16;
  const currentLetterSpacing = runStyle?.letterSpacing ?? textStyle.letterSpacing ?? 0;
  const rangeMixedFont = textEl && rangeSelection
    ? spanRangeMixed(textEl, rangeSelection, (st) => st?.fontFamily ?? baseFont)
    : false;
  const rangeMixedWeight = textEl && rangeSelection
    ? spanRangeMixed(textEl, rangeSelection, (st) => st?.fontWeight ?? (textStyle.fontWeight ?? 400))
    : false;
  const rangeMixedSize = textEl && rangeSelection
    ? spanRangeMixed(textEl, rangeSelection, (st) => st?.fontSize ?? (textStyle.fontSize ?? 16))
    : false;
  const rangeMixedLetterSpacing = textEl && rangeSelection
    ? spanRangeMixed(textEl, rangeSelection, (st) => st?.letterSpacing ?? (textStyle.letterSpacing ?? 0))
    : false;
  const boundTextStyle = textEl
    ? ((doc.styles || []).find(
        (s) => s.id === textEl.textStyleId && s.styleType === "text"
      ) as TextStyleDefinition | undefined)
    : undefined;
  const titleLabel =
    selectedElements.length > 1
      ? t("properties.selectedCount", { n: selectedIds.size })
      : single.name || single.type || t("contextual.title");

  const tokenName = (prop: TokenProp) => {
    const id = single.tokenBindings?.[prop];
    return id ? findNumberToken(doc.tokens ?? [], id)?.name : undefined;
  };
  const detachToken = (prop: TokenProp) =>
    onMutate((el) => unbindNumberTokenFromElement(el, prop), true);
  const openTokenPicker = (prop: TokenProp, category: NumberTokenCategory, value: number) =>
    (anchor: HTMLElement) => setTokenPicker({ prop, category, value, anchor });

  const isStrokeOnly = single.type === "line" || single.type === "arrow";
  const rawColors = isStrokeOnly
    ? collectStrokeLayers(doc, single)
    : collectFillLayers(doc, single);
  const runColor = runStyle?.color;
  const topSolidIndex = rawColors.reduce(
    (top, color) =>
      color.kind === "solid" && color.paint.enabled !== false && (color.paintIndex ?? -1) > top
        ? (color.paintIndex ?? -1)
        : top,
    -1
  );
  const colors = runColor
    ? rawColors.map((color) =>
        color.paintIndex === topSolidIndex
          ? {
              ...color,
              hex: runColor,
              tokenId: undefined,
              paint: { type: "solid" as const, color: runColor }
            }
          : color
      )
    : rawColors;
  const colorKey = (color: SelectedColor) => `${color.channel ?? "fill"}:${color.paintIndex ?? 0}`;
  const editingColorData = editingColor
    ? colors.find((color) => color.paintIndex === editingColor.paintIndex) ?? null
    : null;
  const applyEditedPaint = (
    targetDoc: DesignDocument,
    target: SelectedColor,
    paint: Paint,
    allowKindChange: boolean
  ): DesignElement[] => {
    const page = getActivePage(targetDoc);
    return target.channel === "stroke"
      ? applyPaintToStrokeIndex(page.children, target, paint, { allowKindChange })
      : applyPaintToFillIndex(targetDoc, page.children, target, paint, { allowKindChange });
  };
  const colorTitle = (color: SelectedColor): string => {
    if (color.tokenId) {
      const token = (doc.tokens ?? []).find(
        (entry): entry is ColorToken => entry.type === "color" && entry.id === color.tokenId
      );
      return token ? token.name : t("tokens.missing");
    }
    return color.kind === "solid" ? color.hex.toUpperCase() : t(`selectedColors.kind.${color.kind}`);
  };

  const handleHeaderDrag = (e: PointerEvent) => {
    setDragging(true);
    startPanelDrag(e, {
      enabled: true,
      getStartPos: () => cardPos,
      onMove: (pos, persist) => {
        contextualCardPos.value = pos;
        if (persist) setDragging(false);
      }
    });
  };

  const handleScrubStart = () => {
    ctxScrubbing.value = true;
    onDragStart();
  };
  const handleScrubEnd = () => {
    ctxScrubbing.value = false;
    onDragEnd();
  };
  const updateTextStyle = (patch: Partial<TextStyle>, commit = true) =>
    onMutate(
      (el) => (el.type === "text" ? { ...el, style: { ...el.style, ...patch } } : el),
      commit
    );
  const applyTextStyle = (patch: Partial<TextStyle>, commit = true) => {
    if (rangeSelection && !("lineHeight" in patch)) {
      onMutate(
        (el) =>
          el.type === "text"
            ? anchorTextBoxRightEdge(el, applySpanStyleToRange(el, rangeSelection, patch))
            : el,
        commit
      );
      return;
    }
    updateTextStyle(patch, commit);
  };

  const currentRootId = layerRootIdRef.current ?? single.id;
  const treeRootChain = currentRootId === single.id ? null : ancestorChain(doc, currentRootId);
  const treeRoot = currentRootId === single.id
    ? single
    : treeRootChain?.[treeRootChain.length - 1] ?? single;
  if (layerRootIdRef.current !== treeRoot.id) {
    layerRootIdRef.current = treeRoot.id;
  }

  const handleSelectLayer = (ids: Set<string>) => {
    const nextId = ids.size === 1 ? [...ids][0] : null;
    if (nextId && nextId !== single.id) {
      const nextChain = ancestorChain(doc, nextId);
      const staysInRoot = nextChain.some((el) => el.id === treeRoot.id);
      layerRootIdRef.current = staysInRoot ? treeRoot.id : nextId;
      keepCardPosRef.current = nextId;
      contextualCardPos.value = cardPos;
    }
    onSelect(ids);
  };

  const opacityField = (
    <ScrubInput
      label="%"
      title={t("contextual.opacity")}
      compact
      value={opacityVal}
      min={0}
      max={100}
      onDragStart={handleScrubStart}
      onDragEnd={handleScrubEnd}
      onChange={(pct) => onMutate((el) => ({ ...el, opacity: pct / 100 }))}
    />
  );

  return (
    <div
      ref={resizeHost}
      data-contextual-card="true"
      style={{ left: `${cardPos.x}px`, top: `${cardPos.y}px`, width: `${CTX_CARD_WIDTH}px` }}
      className={`fixed z-30 rounded-popover bg-panel flex flex-col max-h-[calc(100vh-88px)] text-ui font-sans select-none animate-pop-in ${
        isScrubbing ? "opacity-0 pointer-events-none" : "opacity-100"
      } ${
        dragging
          ? "shadow-modal"
          : "shadow-popover transition-[left,top,opacity,transform] duration-base ease-snap"
      }`}
    >
      <div
        onPointerDown={handleHeaderDrag}
        className="shrink-0 flex items-center justify-between gap-1.5 px-3 pt-3 pb-2 cursor-grab active:cursor-grabbing"
      >

        <span className="font-sans text-displaySm text-ink truncate min-w-0">{titleLabel}</span>
        <Button
          size="icon"
          type="button"
          onClick={() => setContextualCardOpen(false)}
          title={t("common.close")}
          aria-label={t("common.close")}
        >
          <X size={13} />
        </Button>
      </div>

      <div className="flex flex-col gap-2 overflow-y-auto p-3 pt-0">
        {!isComp && !isText && (
          <ContextualSizeFields
            element={single}
            parent={parent}
            docRef={docRef}
            onOpenTokenPicker={(prop, value) => openTokenPicker(prop, "size", value)}
            onMutate={onMutate}
            onDragStart={handleScrubStart}
            onDragEnd={handleScrubEnd}
          />
        )}

        {textEl && (
          <>
            {boundTextStyle && (
              <StylePill
                rowProps={{ "data-text-style-pill": boundTextStyle.id }}
                styleName={boundTextStyle.name}
                preview={renderStylePreview(boundTextStyle, "w-4 h-4")}
                subtitle={`${boundTextStyle.style.fontFamily || DEFAULT_FONT_FAMILY} · ${boundTextStyle.style.fontSize || 16}px`}
                onSelect={() => setRightPanelOpen(true)}
                onUnlink={() =>
                  onMutate((el) => unbindTextStyle(el as TextElement, boundTextStyle) as DesignElement, true)
                }
                unlinkTitle={t("styles.detachStyle")}
              />
            )}
            {!boundTextStyle && (
              <TypographyFields
                fontFamily={currentFont}
                fontWeight={currentWeight}
                fontSize={currentSize}
                lineHeight={textStyle.lineHeight}
                letterSpacing={currentLetterSpacing}
                mixed={{
                  fontFamily: rangeMixedFont,
                  fontWeight: rangeMixedWeight,
                  fontSize: rangeMixedSize,
                  letterSpacing: rangeMixedLetterSpacing
                }}
                tokens={{
                  fontSize: {
                    name: tokenName("fontSize"),
                    onDetach: textEl.tokenBindings?.fontSize
                      ? () => detachToken("fontSize")
                      : undefined
                  },
                  lineHeight: {
                    name: tokenName("lineHeight"),
                    onDetach: textEl.tokenBindings?.lineHeight
                      ? () => detachToken("lineHeight")
                      : undefined
                  },
                  letterSpacing: {
                    name: tokenName("letterSpacing"),
                    onDetach: textEl.tokenBindings?.letterSpacing
                      ? () => detachToken("letterSpacing")
                      : undefined
                  }
                }}
                onOpenTokenPicker={(prop, anchor) =>
                  setTokenPicker({
                    prop,
                    category: "typography",
                    value: prop === "fontSize" ? currentSize : prop === "lineHeight" ? Number(textStyle.lineHeight ?? 0) : Number(currentLetterSpacing ?? 0),
                    anchor
                  })
                }
                onDragStart={handleScrubStart}
                onDragEnd={handleScrubEnd}
                onChange={(patch, commit) => applyTextStyle(patch, commit)}
              />
            )}
            <div className="grid grid-cols-2 gap-1.5">
              <SegmentedControl
                items={[
                  { value: "left" as const, icon: <AlignLeft size={12} />, title: t("alignText.left"), grow: true, attrs: { "aria-label": t("alignText.left") } },
                  { value: "center" as const, icon: <AlignCenter size={12} />, title: t("alignText.center"), grow: true, attrs: { "aria-label": t("alignText.center") } },
                  { value: "right" as const, icon: <AlignRight size={12} />, title: t("alignText.right"), grow: true, attrs: { "aria-label": t("alignText.right") } }
                ]}
                value={(textStyle.align ?? "left") as "left" | "center" | "right"}
                onChange={(align) =>
                  onMutate(
                    (el) => (el.type === "text" ? { ...el, style: { ...el.style, align } } : el),
                    true
                  )
                }
              />
              <SegmentedControl
                items={[
                  { value: "top" as const, icon: <AlignVerticalJustifyStart size={12} />, title: t("alignText.top"), grow: true, attrs: { "aria-label": t("alignText.top") } },
                  { value: "middle" as const, icon: <AlignVerticalJustifyCenter size={12} />, title: t("alignText.middle"), grow: true, attrs: { "aria-label": t("alignText.middle") } },
                  { value: "bottom" as const, icon: <AlignVerticalJustifyEnd size={12} />, title: t("alignText.bottom"), grow: true, attrs: { "aria-label": t("alignText.bottom") } }
                ]}
                value={textStyle.verticalAlign ?? "top"}
                onChange={(verticalAlign) =>
                  onMutate(
                    (el) => (el.type === "text" ? { ...el, style: { ...el.style, verticalAlign } } : el),
                    true
                  )
                }
              />
            </div>
            <ContextualSizeFields
              element={single}
              parent={parent}
              docRef={docRef}
              onOpenTokenPicker={(prop, value) => openTokenPicker(prop, "size", value)}
              onMutate={onMutate}
              onDragStart={handleScrubStart}
              onDragEnd={handleScrubEnd}
            />
            {opacityField}
          </>
        )}

        {!isText && (
          <div className="grid grid-cols-2 gap-1.5">
            {opacityField}
            {hasRadius && (
              <ScrubInput
                label={<SquareRoundCorner size={11} className="shrink-0" />}
                title={t("properties.cornerRadius")}
                compact
                value={Math.round(radiusVal)}
                min={0}
                tokenName={tokenName("borderRadius")}
                onDetachToken={() => detachToken("borderRadius")}
                onOpenTokenPicker={openTokenPicker("borderRadius", "radius", radiusVal)}
                onDragStart={handleScrubStart}
                onDragEnd={handleScrubEnd}
                onChange={(val) => onMutate((el) => ({ ...el, borderRadius: Math.max(0, val) }))}
              />
            )}
          </div>
        )}

        {(hudFrame || parentLayout) && (
          <ContextualLayoutSection
            element={single}
            frame={hudFrame}
            parentLayout={parentLayout}
            doc={doc}
            docRef={docRef}
            onMutate={onMutate}
            onCommitSnapshot={onCommitSnapshot}
            onDragStart={handleScrubStart}
            onDragEnd={handleScrubEnd}
          />
        )}

        {colors.length > 0 && (
          <div className="pt-1.5 border-t border-rule -mx-3 px-3 flex flex-wrap items-center gap-1.5">
            {colors.map((color) => (
              <button
                key={colorKey(color)}
                type="button"
                data-selected-color-swatch={colorKey(color)}
                onClick={(e) =>
                  setEditingColor({
                    paintIndex: color.paintIndex ?? 0,
                    anchor: e.currentTarget
                  })
                }
                title={colorTitle(color)}
                aria-label={colorTitle(color)}
                className={`${PAINT_SWATCH_CLASS} fish-checker cursor-pointer hover:ring-rule-strong transition-shadow ${
                  color.paint.enabled === false ? "opacity-50" : ""
                }`}
              >
                <span className="absolute inset-0" style={{ background: selectedColorCss(color) }} />
              </button>
            ))}
          </div>
        )}
        <ContextualLayersSection
          doc={doc}
          root={treeRoot}
          selectedId={single.id}
          selectedIds={selectedIds}
          onSelect={handleSelectLayer}
          onToggleVisibility={onToggleVisibility}
          onToggleLock={onToggleLock}
        />

        {editingColor && editingColorData && (
          <ColorPanel
            title={editingColorData.channel === "stroke" ? t("paint.stroke") : t("paint.fill")}
            paint={editingColorData.paint}
            anchor={editingColor.anchor}
            doc={doc}
            docRef={docRef}
            tabs={
              editingColorData.kind === "pattern"
                ? PATTERN_EDIT_TABS
                : editingColorData.kind === "shader"
                  ? SHADER_EDIT_TABS
                  : COLOR_TABS
            }
            shaderTarget={{ id: single.id }}
            onUpdateShaders={(nextShaders, nextPaint) => {
              const nextDoc = { ...docRef.current, shaders: nextShaders };
              if (nextPaint) {
                const updated = applyEditedPaint(nextDoc, editingColorData, nextPaint, false);
                onWriteDoc(updateActivePageElements(nextDoc, updated), true);
              } else {
                onWriteDoc(nextDoc, true);
              }
            }}
            tokenBindable
            assets={doc.assets}
            onGestureStart={onDragStart}
            onGestureEnd={onDragEnd}
            onChange={(paint, discrete, cause) => {
              if (
                textEl &&
                rangeSelection &&
                editingColorData.paintIndex === topSolidIndex &&
                paint.type === "solid"
              ) {
                onMutate(
                  (el) =>
                    el.type === "text"
                      ? applySpanStyleToRange(el, rangeSelection, { color: paint.color })
                      : el,
                  discrete
                );
                return;
              }
              const page = getActivePage(docRef.current);
              const nextElements = applyEditedPaint(
                docRef.current,
                editingColorData,
                paint,
                cause === "kind"
              );
              if (nextElements === page.children) return;
              onWriteDoc(updateActivePageElements(docRef.current, nextElements), discrete);
            }}
            onClose={() => setEditingColor(null)}
          />
        )}

        {tokenPicker && (
          <NumberTokenPicker
            doc={doc}
            docRef={docRef}
            anchor={tokenPicker.anchor}
            boundTokenId={single.tokenBindings?.[tokenPicker.prop]}
            currentValue={tokenPicker.value}
            category={tokenPicker.category}
            onSelect={(tok) => {
              if (!docRef.current.tokens?.some((entry) => entry.id === tok.id)) {
                docRef.current = addTokenToDoc(docRef.current, tok);
              }
              onMutate(
                (el) => bindNumberTokenToElement(el, tokenPicker.prop, tok.id, tok.value),
                true
              );
              setTokenPicker(null);
            }}
            onDetach={() => {
              detachToken(tokenPicker.prop);
              setTokenPicker(null);
            }}
            onCommitSnapshot={onCommitSnapshot}
            onClose={() => setTokenPicker(null)}
          />
        )}
      </div>
    </div>
  );
}
