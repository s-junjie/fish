import { useMemo, useRef, useState } from "preact/hooks";
import { ColorToken, DesignElement, DesignDocument, ImagePaint, InstanceElement, Paint, PaintStyle, TextElement } from "../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../core/dsl/document-ops";
import { mapElements } from "../../core/geometry/tree-ops";
import { findMasterComponent } from "../../core/interactions/component-inventory";
import { writeElementStatePatch, type ElementEditState } from "../../core/prototype/element-states";
import { moveStackRow, stackRows } from "../../core/dsl/paint-stack";
import { DEFAULT_ELEMENT_COLOR } from "../../core/dsl/defaults";
import { deepEqual } from "../../core/deep-equal";
import { loadImageFromFile } from "../../core/interactions/image-loader";
import { ColorPanel } from "../ColorPanel";
import { ScrubInput } from "../ScrubInput";
import { HexInput } from "../HexInput";
import { PaintDragGhost } from "../PaintDragGhost";
import { parseColorAlpha, composeColorAlpha } from "../../core/geometry/color-utils";
import { t } from "../../i18n";
import { Eye, EyeOff, GripVertical, Link2Off, Plus, Minus, Tag } from "lucide-react";
import { StylePill } from "./StylePill";
import { PaintDropIndicator } from "./PaintDropIndicator";
import { renderStylePreview } from "./StylePreview";
import {
  paintGhostLabel,
  paintImageUri,
  paintRowLabel,
  paintSwatchBackground,
  IMAGE_SWATCH_FALLBACK
} from "./paint-preview";
import {
  PAINT_HEX_FIELD_CLASS,
  PAINT_ROW_RULE_IDLE,
  PAINT_ROW_RULE_OPEN,
  PAINT_ROW_CLASS,
  PAINT_SWATCH_CHECKER,
  PAINT_SWATCH_CLASS
} from "./paint-row-style";
import { addTokenToDoc, bindFillStyle, unbindFillStyle } from "../../core/interactions/style-ops";
import { colorTokenColor } from "../../core/interactions/token-ops";
import { ColorTokenPicker } from "./ColorTokenPicker";
import { applySpanStyleToRange, spanStyleAt } from "../../core/interactions/text-spans";
import type { ActiveTextRange } from "../hooks/useInlineEditing";
import { getGradientEditTarget, setGradientEditTarget } from "../hooks/gradient-edit";
import {
  beginImageCrop,
  getImageCropTarget,
  imageCropTarget,
  setImageCropTarget
} from "../hooks/image-crop-edit";
import { subscribeImagePaintOpen } from "../hooks/image-paint-open";
import { useRefEffect } from "../hooks/lifecycle";
import { useSignalValue } from "../hooks/useSignalValue";
import { usePaintStackDrag } from "../hooks/usePaintStackDrag";
import { useStyleBindAction } from "../hooks/useStyleBindAction";
import { isGradientPaint } from "../../core/geometry/gradient-utils";
import { Section } from "./SectionHeader";
import { Button } from "../Button";
import { ColorRow } from "./ColorRow";

interface FillSectionProps {
  primarySelected: DesignElement | null;
  elements: DesignElement[];
  activeSelection?: ActiveTextRange | null;
  docRef: { current: DesignDocument };
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
  onCommitSnapshot: (newDoc: DesignDocument) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onHint?: (message: string) => void;
  stateModified?: boolean;
  editingState?: ElementEditState;
}

export function FillSection({
  elements,
  primarySelected,
  activeSelection,
  docRef,
  onMutate,
  onCommitSnapshot,
  onDragStart,
  onDragEnd,
  onHint,
  stateModified = false,
  editingState = "default"
}: FillSectionProps) {
  const [open, setOpen] = useState<{ index: number; anchor: HTMLElement } | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const cropTarget = useSignalValue(imageCropTarget);

  const selectedId = primarySelected?.id;
const supported =
    !!primarySelected &&
    primarySelected.type !== "line" &&
    primarySelected.type !== "arrow" &&
    primarySelected.type !== "video" &&
    primarySelected.type !== "html";

const fills: Paint[] = supported ? ((primarySelected as any).fills || []) : [];
  const hasFills = fills.length > 0;

const stacksMixed = useMemo(() => {
    if (elements.length < 2) return false;
    const first = (elements[0] as { fills?: Paint[] }).fills ?? [];
    return elements.some((el) => !deepEqual((el as { fills?: Paint[] }).fills ?? [], first));
  }, [elements]);

const textEl = primarySelected?.type === "text" ? (primarySelected as TextElement) : null;
  const runRange =
    textEl && activeSelection && activeSelection.elementId === textEl.id && activeSelection.start < activeSelection.end
      ? activeSelection
      : null;
  const topSolidIndex = fills.reduce((top, f, i) => (f.type === "solid" && f.enabled !== false ? i : top), -1);
  const runColor = textEl && runRange ? spanStyleAt(textEl, runRange.start)?.color : undefined;
  const displayFills: Paint[] =
    runColor !== undefined && topSolidIndex >= 0
      ? fills.map((f, i) =>
          i === topSolidIndex ? { ...f, color: runColor, tokenId: undefined } : f
        )
      : fills;
  const rows = stackRows(displayFills);

  const boundStyle = (docRef.current.styles || []).find(
    (s) => s.id === primarySelected?.fillStyleId && s.styleType === "paint"
  ) as PaintStyle | undefined;

const tokenFor = (paint: Paint): ColorToken | undefined => {
    if (paint.type !== "solid" || !paint.tokenId) return undefined;
    return (docRef.current.tokens || []).find(
      (entry): entry is ColorToken => entry.type === "color" && entry.id === paint.tokenId
    );
  };

  const imageUri = paintImageUri(docRef.current);

const openImageCropActive =
    !!open &&
    !!primarySelected &&
    !!cropTarget &&
    cropTarget.elId === primarySelected.id &&
    cropTarget.paintIndex === open.index &&
    (displayFills[open.index] as ImagePaint | undefined)?.fit === "crop";

  const styleBind = useStyleBindAction<PaintStyle>({
    styleType: "paint",
    boundStyle,
    docRef,
    currentSelection: {
      type: "paint",
      elementId: selectedId,
      paints: fills.length > 0 ? fills : [{ type: "solid", color: DEFAULT_ELEMENT_COLOR }]
    },
    bind: (el, style) => bindFillStyle(el, style),
    unbind: (el, bound) => unbindFillStyle(el, bound),
    onMutate,
    onCommitSnapshot,
    editingState
  });

  const { dragUi, beginDrag } = usePaintStackDrag({
    listRef,
    rowAttr: "data-paint-row",
    ghostFor: (uiPos) => {
      const fill = rows[uiPos]?.item;
      if (!fill) return { swatch: IMAGE_SWATCH_FALLBACK, label: "" };
      return {
        swatch: paintSwatchBackground(fill, IMAGE_SWATCH_FALLBACK, imageUri),
        label: paintGhostLabel(fill)
      };
    },
    onCommit: (fromUi, insertBeforeUi) => {
      const next = moveStackRow(fills, fromUi, insertBeforeUi);
      if (!next.some((f, i) => f !== fills[i])) return;
      setOpen(null);
      onMutate((el) => ({ ...el, fills: next }), true);
    }
  });

const openPaint = open ? displayFills[open.index] : undefined;
  const openIsGradient = !!open && isGradientPaint(openPaint);
  const paintListHost = useRefEffect<HTMLDivElement>((el) => {
    listRef.current = el;
    const off = subscribeImagePaintOpen((request) => {
      if (request.elId !== selectedId) return;
      const swatch = el.querySelector<HTMLElement>(`[data-paint-swatch="${request.paintIndex}"]`);
      if (swatch) showRow(request.paintIndex, swatch);
    });
    return () => {
      off();
      listRef.current = null;
      setGradientEditTarget(null);
      if (getImageCropTarget()) setImageCropTarget(null);
    };
  });

  if (!supported) return null;

const handleAddFill = () => {
    const newFill: Paint = { type: "solid", color: DEFAULT_ELEMENT_COLOR };
    onMutate((el) => ({
      ...el,
      fillEnabled: true,
      fills: stacksMixed ? [newFill] : [...(el as { fills?: Paint[] }).fills ?? [], newFill]
    }), true);
  };

  const handleUpdateFill = (index: number, nextPaint: Paint, discrete?: boolean) => {
if (runRange && index === topSolidIndex && nextPaint.type === "solid") {
      onMutate(
        (el) => applySpanStyleToRange(el as TextElement, runRange, { color: nextPaint.color }),
        discrete
      );
      return;
    }
    const nextFills = [...fills];
    nextFills[index] = nextPaint;
    onMutate((el) => ({
      ...el,
      fillEnabled: true,
      fills: nextFills
    }), discrete);
  };

  const handleToggleEnabled = (index: number) => {
    const nextFills = [...fills];
    const cur = nextFills[index];
    nextFills[index] = { ...cur, enabled: cur.enabled === false ? true : false };
    onMutate((el) => ({
      ...el,
      fills: nextFills
    }), true);
  };

  const handleDeleteFill = (index: number) => {
    if (open?.index === index) hideRow();
    onMutate((el) => ({
      ...el,
      fills: fills.filter((_, i) => i !== index)
    }), true);
  };

  const showRow = (index: number, anchor: HTMLElement) => {
    setOpen({ index, anchor });
    if (!primarySelected) return;
    setGradientEditTarget(
      isGradientPaint(fills[index]) ? { elId: primarySelected.id, paintIndex: index, stack: "fills" } : null
    );
    const crop = getImageCropTarget();
    if (crop && crop.paintIndex !== index) setImageCropTarget(null);
    const paint = fills[index];
    if (!primarySelected.locked && paint?.type === "image" && paint.fit === "crop") {
      setImageCropTarget({ elId: primarySelected.id, paintIndex: index });
    }
  };

  const hideRow = () => setOpen(null);

  const openPanel = (index: number, anchor: HTMLElement) => {
    if (open && open.index === index) hideRow();
    else showRow(index, anchor);
  };

const updateLayerFill = (index: number, nextPaint: Paint) => {
    onMutate((el) => {
      const layers = [...(((el as { fills?: Paint[] }).fills) ?? [])];
      if (!layers[index]) return el;
      layers[index] = nextPaint;
      return { ...el, fillEnabled: true, fills: layers };
    }, true);
  };

  const handleBindToken = (index: number, token: ColorToken) => {
    const fill = fills[index];
    if (!fill || fill.type !== "solid") return;
    const exists = (docRef.current.tokens || []).some((t) => t.id === token.id);
    if (!exists) {
      docRef.current = addTokenToDoc(docRef.current, token);
    }
    const nextFill: Paint = {
      ...fill,
      tokenId: token.id,
      color: colorTokenColor(token, docRef.current.activeTheme, docRef.current.tokens)
    };
    delete (nextFill as any).opacity;
const inheritRange = runRange && index === topSolidIndex ? runRange : null;
    onMutate((el) => {
      const layers = [...(((el as { fills?: Paint[] }).fills) ?? [])];
      if (!layers[index]) return el;
      layers[index] = nextFill;
      const next = { ...el, fillEnabled: true, fills: layers };
      return inheritRange
        ? applySpanStyleToRange(next as TextElement, inheritRange, { color: undefined })
        : next;
    }, true);
  };

  const handleDetachToken = (index: number) => {
    const fill = fills[index];
    if (!fill || fill.type !== "solid" || !fill.tokenId) return;
    const { tokenId: _tokenId, ...rest } = fill;
    updateLayerFill(index, rest as Paint);
  };

const handleUploadImage = async (file: File) => {
    if (!primarySelected || !open) return;
    const index = open.index;
    const elementId = primarySelected.id;
    try {
      const { asset } = await loadImageFromFile(file, 0, 0, file.name);
      const withAsset: DesignDocument = {
        ...docRef.current,
        assets: [...(docRef.current.assets || []), asset]
      };
      const elements = mapElements(getActivePage(withAsset).children, (el) => {
        if (el.id !== elementId) return el;
        const patchImageFill = (cur: DesignElement): DesignElement => {
          const layers = [...(((cur as any).fills as Paint[]) || [])];
          const existing = layers[index];
          layers[index] =
            existing && existing.type === "image"
              ? { ...existing, assetId: asset.id }
              : { type: "image", assetId: asset.id, fit: "cover" };
          return { ...cur, fillEnabled: true, fills: layers };
        };
        if (editingState !== "default") {
          const master =
            el.type === "instance"
              ? findMasterComponent(withAsset, (el as InstanceElement).componentId)
              : null;
          return writeElementStatePatch(el, editingState, patchImageFill, master);
        }
        return patchImageFill(el);
      });
      onCommitSnapshot(updateActivePageElements(withAsset, elements));
    } catch (err) {
      console.error("Failed to add image asset:", err);
    }
  };

  const addTitle = boundStyle ? t("paint.managedByStyle") : t("paint.addFill");

  return (
    <Section
      id="fills"
      title={t("properties.fills")}
      modified={stateModified}
      trailing={
        <>
          {styleBind.trigger}
          {styleBind.picker}
          <Button
            size="icon"
            onClick={handleAddFill}
            disabled={!!boundStyle}
            title={addTitle}
            aria-label={addTitle}
          >
            <Plus size={13} />
          </Button>
        </>
      }
    >

      {stacksMixed ? (
        <p data-paint-mixed="fill" className="text-row leading-snug text-ink-muted">
          {t("properties.mixedContent")}
        </p>
      ) : boundStyle ? (
        <StylePill
          styleName={boundStyle.name}
          preview={renderStylePreview(boundStyle, "w-4 h-4", imageUri)}
          selectTitle={t("styles.editStyle")}
          onSelect={styleBind.openFrom}
          onUnlink={() => onMutate((el) => unbindFillStyle(el, boundStyle), true)}
          unlinkTitle={t("styles.detachStyle")}
        />
      ) : hasFills && (
        <div ref={paintListHost} data-paint-stack="fill" className="space-y-1.5">
          {rows.map(({ item: fill, index: idx }, uiPos) => {
            const isEnabled = fill.enabled !== false;
            const isOpen = open?.index === idx;
            const isSolid = fill.type === "solid";
            const isImage = fill.type === "image";
            const isEditable =
              isSolid || isImage || isGradientPaint(fill) || fill.type === "pattern";
            const boundToken = tokenFor(fill);
            const isMissingToken = isSolid && !!fill.tokenId && !boundToken;
            const parsed = isSolid ? parseColorAlpha(fill.color) : { hex6: "#FFFFFF", alphaPct: 100 };
            const effectiveAlpha = typeof fill.opacity === "number"
              ? Math.round(fill.opacity * 100)
              : (isSolid ? parsed.alphaPct : 100);

            const imageAsset = isImage
              ? (docRef.current.assets || []).find((a) => a.id === fill.assetId)
              : undefined;

const swatchBackground = paintSwatchBackground(fill, IMAGE_SWATCH_FALLBACK, imageUri);
            const rowLabel = paintRowLabel(fill, imageAsset?.name);

            return (
              <ColorRow
                key={idx}
                dataRowId={idx}
                dataHexId={`fill-${idx}`}
                paint={fill}
                tokenId={fill.type === "solid" ? fill.tokenId : undefined}
                doc={docRef.current}
                disabled={!isEnabled}
                isOpen={isOpen}
                showAlpha={true}
                effectiveAlpha={effectiveAlpha}
                swatchBackground={swatchBackground}
                label={rowLabel}
                className={dragUi?.fromUi === uiPos ? "opacity-40" : ""}
                leading={
                  <>
                    <PaintDropIndicator
                      active={!!dragUi && (dragUi.slot === uiPos || (uiPos === rows.length - 1 && dragUi.slot === rows.length))}
                      isLast={uiPos === rows.length - 1}
                    />
                    {rows.length > 1 && (
                      <button
                        type="button"
                        data-paint-handle={idx}
                        title={t("paint.reorder")}
                        onPointerDown={(e) => beginDrag(uiPos, e)}
                        className="text-ink-muted hover:text-ink p-0 shrink-0 cursor-grab active:cursor-grabbing touch-none -ml-1 -mr-1"
                      >
                        <GripVertical size={12} />
                      </button>
                    )}
                  </>
                }
                trailing={
                  <>
                    <Button
                      size="icon"
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleEnabled(idx);
                      }}
                      title={isEnabled ? t("paint.hideFill") : t("paint.showFill")}
                    >
                      {isEnabled ? <Eye size={12} /> : <EyeOff size={12} />}
                    </Button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteFill(idx);
                      }}
                      className="text-ink-dim hover:text-measure-coral p-0.5 rounded-ctl hover:bg-raised transition-colors cursor-default"
                      title={t("paint.removeFill")}
                    >
                      <Minus size={12} />
                    </button>
                  </>
                }
                onChange={(nextColor, nextAlpha) => {
                  if (isSolid) {
                    const nextFill: Paint = {
                      ...fill,
                      color: nextColor
                    };
                    delete (nextFill as any).opacity;
                    handleUpdateFill(idx, nextFill);
                  } else {
                    handleUpdateFill(idx, {
                      ...fill,
                      opacity: (nextAlpha ?? effectiveAlpha) / 100
                    });
                  }
                }}
                onCommit={() => onCommitSnapshot(docRef.current)}
                onGestureStart={onDragStart}
                onGestureEnd={onDragEnd}
                onOpenColorPanel={(anchor) => {
                  if (isEditable) openPanel(idx, anchor);
                }}
                onBindToken={(token) => handleBindToken(idx, token)}
                onDetachToken={() => handleDetachToken(idx)}
              />
            );
          })}
        </div>
      )}

      {open && openPaint && (
        <ColorPanel
          title={t("paint.fill")}
          paint={openPaint}
          anchor={open.anchor}
          doc={docRef.current}
          docRef={docRef}
          tokenBindable
          onChange={(next, discrete) => {
            if (primarySelected) {
              setGradientEditTarget(
                isGradientPaint(next)
                  ? { elId: primarySelected.id, paintIndex: open.index, stack: "fills" }
                  : null
              );
              const crop = getImageCropTarget();
              if (
                crop &&
                crop.elId === primarySelected.id &&
                crop.paintIndex === open.index &&
                (next.type !== "image" || next.fit !== "crop")
              ) {
                setImageCropTarget(null);
              }
            }
            handleUpdateFill(open.index, next, discrete);
          }}
          onGestureStart={onDragStart}
          onGestureEnd={onDragEnd}
          onClose={() => setOpen(null)}
          assets={docRef.current.assets}
          onUploadImage={handleUploadImage}
          cropActive={openImageCropActive}
          onEnterCrop={
            primarySelected
              ? () => {
                  void beginImageCrop({
                    docRef,
                    commitSnapshot: onCommitSnapshot,
                    target: { elId: primarySelected.id, paintIndex: open.index },
                    hint: onHint
                  });
                }
              : undefined
          }
        />
      )}

      {dragUi && (
        <PaintDragGhost
          x={dragUi.x}
          y={dragUi.y}
          width={dragUi.width}
          swatch={dragUi.swatch}
          label={dragUi.label}
        />
      )}
    </Section>
  );
}
