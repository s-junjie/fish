import { AutoLayoutFields, DesignElement, DesignDocument, SizeMode } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { isLineElement, elementAABB, type LineElementLike } from "../../core/geometry/element-bounds";
import { lineLength, setLineLength } from "../../core/interactions/line-ops";
import { findParentById } from "../../core/geometry/tree-ops";
import { layoutOf } from "../../core/dsl/layout-flat";
import { containerSizesAxis, resolveAxis, withAxisMode, SizingAxis } from "../../core/geometry/resolve-axis";
import { resizeElementWithConstraints } from "../../core/geometry/constraints";
import { isAspectLocked as elementIsAspectLocked, withAspectLock } from "../../core/geometry/aspect-lock";
import {
  isAxisModeEffective,
  sizeModeLabel,
  sizeModeOptionsForElements,
  sizeModeShortLabel
} from "../size-modes";
import { ScrubInput, FIELD_BUTTON_CLASS } from "../ScrubInput";
import { bindNumberTokenToElement, unbindNumberTokenFromElement, findNumberToken } from "../../core/interactions/number-token-ops";
import { addTokenToDoc } from "../../core/interactions/style-ops";
import { NumberTokenPicker } from "./NumberTokenPicker";
import { FieldDropdown } from "./FieldDropdown";
import {
  MENU_OPTION_CLASS,
  MENU_OPTION_NAME_CLASS,
  MENU_OPTION_NAME_ON_CLASS,
  MENU_OPTION_NOTE_CLASS
} from "../menu-style";
import { ShapeGeometrySection } from "./ShapeGeometrySection";
import { SUB_LABEL_CLASS } from "../label-tier";
import { t } from "../../i18n";
import { useDismiss } from "../hooks/useDismiss";
import { useState, useCallback, useRef } from "preact/hooks";
import { usePickerFocus } from "../hooks/picker-focus";
import {
  Lock,
  Unlock,
  ChevronDown,
  SquareDimensions,
  Check
} from "lucide-react";
import { ROW_TIGHT_CLASS } from "../row-style";
import { MIXED_LABEL, resolveAcross, resolveValues } from "./mixed";
import { formatFieldNumber } from "../field-number";
import {
  TRANSFORM_DEFAULTS,
  formatScaleReadout,
  hasVisualScale,
  resetVisualScale
} from "./transform-defaults";
import { TransformHintRow } from "./TransformHintRow";

type BoundKind = "min" | "max";
type BoundKey = "minWidth" | "maxWidth" | "minHeight" | "maxHeight";

const boundKey = (kind: BoundKind, axis: SizingAxis): BoundKey =>
  `${kind}${axis === "width" ? "Width" : "Height"}` as BoundKey;

const boundOf = (el: DesignElement, kind: BoundKind, axis: SizingAxis): number =>
  el.sizing?.[boundKey(kind, axis)] ?? 0;

function withBound(el: DesignElement, kind: BoundKind, axis: SizingAxis, value: number): DesignElement {
  const sizing = { ...(el.sizing ?? {}) };
  const key = boundKey(kind, axis);
  if (value > 0) sizing[key] = value;
  else delete sizing[key];
  const empty = (
    ["width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight"] as const
  ).every((k) => sizing[k] === undefined);
  return { ...el, sizing: empty ? undefined : sizing };
}

export function resizeSelectedMember(
  el: DesignElement,
  axis: SizingAxis,
  value: number
): DesignElement {
  if (isLineElement(el)) {
    if (axis === "height") return el;
    const bound = unbindNumberTokenFromElement(el, "width") as LineElementLike;
    return setLineLength(bound, value);
  }
  const bound = unbindNumberTokenFromElement(el, axis);
  if (!elementIsAspectLocked(el)) {
    return axis === "width" ? { ...bound, width: value } : { ...bound, height: value };
  }
  const ratio = el.width / Math.max(1, el.height);
  const width = axis === "width" ? value : Math.max(1, Math.round(value * ratio));
  const height = axis === "height" ? value : Math.max(1, Math.round(value / ratio));
  return resizeElementWithConstraints(bound, { width, height });
}

interface SizeFieldsProps {
  primarySelected: DesignElement | null;
  selectedElements: DesignElement[];
  docRef: { current: DesignDocument };
  multiBounds: { minX: number; minY: number; width: number; height: number } | null;
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
  onCommitSnapshot?: (newDoc: DesignDocument) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onOpenTransformMore?: (anchor: HTMLElement) => void;
  locked?: boolean;
}

export function SizeFields({
  primarySelected,
  selectedElements,
  docRef,
  multiBounds,
  onMutate,
  onCommitSnapshot,
  onDragStart,
  onDragEnd,
  onOpenTransformMore,
  locked = false
}: SizeFieldsProps) {
  const [openAxis, setOpenAxis] = useState<SizingAxis | null>(null);
  const pickerHost = usePickerFocus();
  const [showBounds, setShowBounds] = useState(false);
  const [tokenPicker, setTokenPicker] = useState<{ axis: "width" | "height"; anchor: HTMLElement } | null>(null);
  const menuHost = useRef<HTMLDivElement | null>(null);
  const menuHostHost = useDismiss(useCallback(() => setOpenAxis(null), []), menuHost);

  const pageChildren = getActivePage(docRef.current).children;
  const parentOf = (el: DesignElement) => findParentById(pageChildren, el.id);
  const singleSelected = !multiBounds && primarySelected ? primarySelected : null;
  const parent = singleSelected ? parentOf(singleSelected) : null;
  const boundsEveryMember =
    selectedElements.length > 0 &&
    selectedElements.every(
      (el) =>
        Boolean(layoutOf(parentOf(el))) ||
        Boolean(layoutOf(el as AutoLayoutFields)) ||
        el.sizing?.minWidth !== undefined ||
        el.sizing?.maxWidth !== undefined ||
        el.sizing?.minHeight !== undefined ||
        el.sizing?.maxHeight !== undefined
    );
  const sizingHint = t("stack.sizingControlled");
  const allLines = selectedElements.length > 0 && selectedElements.every(isLineElement);
  const isAspectLocked = elementIsAspectLocked(primarySelected);
  const effectiveAspectLocked = !allLines && isAspectLocked;
  const aspectLockDisabled = locked || allLines;
  const aspectLockedCount = selectedElements.filter(elementIsAspectLocked).length;
  const aspectMixed = !allLines && aspectLockedCount > 0 && aspectLockedCount < selectedElements.length;
  const multi = multiBounds !== null;
  const sharedWidth = resolveAcross(selectedElements, (el) => (isLineElement(el) ? lineLength(el) : el.width));
  const sharedHeight = resolveAcross(selectedElements, (el) => (isLineElement(el) ? 0 : el.height));
  const hasScale = selectedElements.some(hasVisualScale);
  const scaleX = resolveAcross(selectedElements, (el) => el.scaleX ?? TRANSFORM_DEFAULTS.scaleX);
  const scaleY = resolveAcross(selectedElements, (el) => el.scaleY ?? TRANSFORM_DEFAULTS.scaleY);
  const menuTargets = openAxis ? selectedElements.map((el) => ({ el, parent: parentOf(el) })) : [];
  const menuOptions = openAxis ? sizeModeOptionsForElements(menuTargets, openAxis) : [];
  const menuModeState =
    openAxis && selectedElements.length > 0
      ? resolveValues(selectedElements.map((el) => resolveAxis(el, parentOf(el), openAxis)))
      : null;

  const axisValue = (axis: SizingAxis, fallback: number): number => {
    if (!singleSelected) return fallback;
    if (isLineElement(singleSelected)) {
      return axis === "width" ? lineLength(singleSelected) : 0;
    }
    return axis === "width" ? singleSelected.width : singleSelected.height;
  };

  const pinResizedAxis = (el: DesignElement, axis: SizingAxis): DesignElement =>
    containerSizesAxis(el, parent, axis) ? withAxisMode(el, axis, "fixed") : el;

  const renderSizeField = (axis: SizingAxis, label: string, onResize: (v: number) => void) => {
    const lineHeightLocked = axis === "height" && allLines;
    const modeState =
      selectedElements.length > 0
        ? resolveValues(selectedElements.map((el) => resolveAxis(el, parentOf(el), axis)))
        : { value: "fixed" as SizeMode, mixed: false };
    const mode: SizeMode = modeState.value ?? "fixed";
    const modeMixed = modeState.mixed;
    const modeReadOnly = !lineHeightLocked && !modeMixed && mode !== "fixed";
    const readOnly = locked || modeReadOnly || lineHeightLocked;
    const selectable = !locked && !lineHeightLocked && selectedElements.length > 0 && openAxis !== null;
    const boundTokenId = lineHeightLocked ? undefined : singleSelected?.tokenBindings?.[axis];
    const boundToken = boundTokenId ? findNumberToken(docRef.current.tokens ?? [], boundTokenId) : undefined;
    return (
      <ScrubInput
        key={singleSelected ? `${singleSelected.id}_${axis}` : `multi_${axis}`}
        label={label}
        value={lineHeightLocked
          ? 0
          : multi
            ? (axis === "width" ? sharedWidth : sharedHeight).mixed
              ? undefined
              : (axis === "width" ? sharedWidth : sharedHeight).value
            : axisValue(axis, primarySelected?.[axis] ?? 1)}
        mixed={lineHeightLocked ? false : multi ? (axis === "width" ? sharedWidth : sharedHeight).mixed : false}
        min={lineHeightLocked || (axis === "width" && allLines) ? 0 : 1}
        disabled={readOnly}
        tokenName={boundToken?.name}
        onDetachToken={
          boundTokenId
            ? () => onMutate((el) => unbindNumberTokenFromElement(el, axis), true)
            : undefined
        }
        onOpenTokenPicker={
          !readOnly
            ? (anchor) => setTokenPicker({ axis, anchor })
            : undefined
        }
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onChange={onResize}
        title={
          locked
            ? t("component.geometryFromMain")
            : lineHeightLocked
              ? t("properties.lineHeightLocked")
              : readOnly
                ? sizingHint
                : undefined
        }
        trailing={
          selectedElements.length > 0 && !lineHeightLocked ? (
            <button
              type="button"
              disabled={locked}
              onClick={() => setOpenAxis(openAxis === axis ? null : axis)}
              className={`flex-none h-full pl-1 pr-[7px] flex items-center gap-0.5 text-row leading-none transition-colors ${
                modeReadOnly
                  ? "text-brand-strong hover:text-brand-strong"
                  : "text-ink-muted hover:text-ink"
              } ${locked ? "opacity-50 cursor-not-allowed" : ""} ${selectable && openAxis === axis ? "bg-raised" : ""}`}
              title={
                locked
                  ? t("component.geometryFromMain")
                  : modeMixed
                    ? MIXED_LABEL
                    : sizeModeLabel(mode)
              }
            >
              {modeReadOnly ? sizeModeShortLabel(mode) : <ChevronDown size={10} />}
            </button>
          ) : undefined
        }
      />
    );
  };

  return (
    <div className="space-y-2" data-inspector-section="size">
      <div className="relative flex items-center gap-1.5" ref={menuHostHost}>
        <div className="grid grid-cols-2 gap-1 flex-1">
          {renderSizeField("width", "W", (newW) => {
              if (multiBounds) {
                onMutate((el) => resizeSelectedMember(el, "width", newW));
              } else if (primarySelected) {
                const targetId = primarySelected.id;
                if (isLineElement(primarySelected)) {
                  onMutate((el) =>
                    el.id === targetId && isLineElement(el)
                      ? setLineLength(unbindNumberTokenFromElement(el, "width") as LineElementLike, newW)
                      : el
                  );
                } else {
                  const curW = primarySelected.width;
                  const curH = primarySelected.height;
                  const ratio = curW / Math.max(1, curH);
                  const newH = isAspectLocked ? Math.max(1, Math.round(newW / ratio)) : curH;
                  onMutate((el) =>
                    el.id === targetId
                      ? pinResizedAxis(
                          resizeElementWithConstraints(unbindNumberTokenFromElement(el, "width"), {
                            width: newW,
                            height: newH
                          }),
                          "width"
                        )
                      : el
                  );
                }
              }
            })}
            {renderSizeField("height", "H", (newH) => {
              if (multiBounds) {
                onMutate((el) => resizeSelectedMember(el, "height", newH));
              } else if (primarySelected) {
                if (isLineElement(primarySelected)) return;
                const targetId = primarySelected.id;
                const curW = primarySelected.width;
                const curH = primarySelected.height;
                const ratio = curW / Math.max(1, curH);
                const newW = isAspectLocked ? Math.max(1, Math.round(newH * ratio)) : curW;
                onMutate((el) =>
                  el.id === targetId
                    ? pinResizedAxis(
                        resizeElementWithConstraints(unbindNumberTokenFromElement(el, "height"), {
                          width: newW,
                          height: newH
                        }),
                        "height"
                      )
                    : el
                );
              }
            })}
          </div>

          <button
            type="button"
            data-aspect-lock={effectiveAspectLocked ? "locked" : "unlocked"}
            aria-pressed={effectiveAspectLocked}
            disabled={aspectLockDisabled}
            onClick={() => {
              const targetId = singleSelected?.id;
              onMutate((el) => (!targetId || el.id === targetId ? withAspectLock(el, !isAspectLocked) : el), true);
            }}
            className={`${FIELD_BUTTON_CLASS} bg-raised border-rule-strong ${
              aspectLockDisabled
                ? "opacity-50 cursor-not-allowed text-ink-dim"
                : effectiveAspectLocked
                ? "text-brand-strong"
                : "text-ink-dim hover:text-ink"
            }`}
            title={
              locked
                ? t("component.geometryFromMain")
                : allLines
                ? t("properties.lineHeightLocked")
                : aspectMixed
                ? t("properties.aspectMixed")
                : effectiveAspectLocked
                ? t("properties.aspectLocked")
                : t("properties.aspectUnlocked")
            }
          >
            {aspectMixed ? <Unlock size={13} className="opacity-50" /> : effectiveAspectLocked ? <Lock size={13} /> : <Unlock size={13} />}
          </button>

          {boundsEveryMember && (
            <button
              type="button"
              data-bounds-toggle={showBounds ? "visible" : "hidden"}
              aria-pressed={showBounds}
              onClick={() => setShowBounds((prev) => !prev)}
              className={`${FIELD_BUTTON_CLASS} bg-raised border-rule-strong ${
                showBounds ? "text-brand-strong" : "text-ink-dim hover:text-ink"
              }`}
              title={showBounds ? t("properties.hideBounds") : t("properties.showBounds")}
              aria-label={showBounds ? t("properties.hideBounds") : t("properties.showBounds")}
            >
              <SquareDimensions size={13} />
            </button>
          )}

          {openAxis && menuModeState && (
            <FieldDropdown hostRef={pickerHost}>
              {menuOptions.map((opt) => {
                const active = !menuModeState.mixed && menuModeState.value === opt.mode;
                const detail = !opt.effective ? (opt.reason ?? opt.note) : opt.note;
                return (
                  <button
                    key={opt.mode}
                    type="button"
                    disabled={!opt.effective}
                    title={opt.reason ?? opt.note}
                    onClick={() => {
                      const axis = openAxis;
                      onMutate(
                        (el) =>
                          opt.mode === "fixed" || isAxisModeEffective(el, parentOf(el), axis, opt.mode).effective
                            ? withAxisMode(el, axis, opt.mode)
                            : el,
                        true
                      );
                      setOpenAxis(null);
                    }}
                    className={`${MENU_OPTION_CLASS} ${
                      !opt.effective ? "cursor-not-allowed opacity-60" : ""
                    }`}
                  >
                    <span className="flex items-center gap-2 w-full">
                      <span className={active ? MENU_OPTION_NAME_ON_CLASS : MENU_OPTION_NAME_CLASS}>
                        {opt.label}
                      </span>
                      {active && <Check size={11} className={`${MENU_OPTION_NAME_ON_CLASS} flex-none`} />}
                    </span>
                    <span
                      className={
                        opt.effective
                          ? MENU_OPTION_NOTE_CLASS
                          : `${MENU_OPTION_NOTE_CLASS} text-measure-coral/80`
                      }
                    >
                      {detail}
                    </span>
                  </button>
                );
              })}
            </FieldDropdown>
          )}
      </div>

      {hasScale && (
        <TransformHintRow
          kind="scale"
          label={t("properties.scale")}
          readout={formatScaleReadout(scaleX, scaleY)}
          title={
            singleSelected
              ? t("properties.scaleActiveDetail", {
                  w: formatFieldNumber(elementAABB(singleSelected).width * scaleX.value),
                  h: formatFieldNumber(elementAABB(singleSelected).height * scaleY.value)
                })
              : t("properties.scaleActiveMulti")
          }
          resetTitle={t("properties.resetScale")}
          locked={locked}
          onOpen={onOpenTransformMore}
          onReset={() => onMutate(resetVisualScale, true)}
        />
      )}

      {boundsEveryMember && showBounds && (
        <div className="space-y-1.5" data-inspector-bounds="true">
          {(["min", "max"] as const).map((kind) => (
            <div key={kind} className={ROW_TIGHT_CLASS}>
              <span className={`${SUB_LABEL_CLASS} w-8 shrink-0`} title={t("stack.boundsHint")}>
                {kind === "min" ? t("stack.min") : t("stack.max")}
              </span>
              <div className="grid grid-cols-2 gap-1 flex-1">
                {(["width", "height"] as const).map((axis) => {
                  const boundDisabled = axis === "height" && allLines;
                  const boundState = resolveAcross(selectedElements, (el) => boundOf(el, kind, axis));
                  return (
                    <ScrubInput
                      key={axis}
                      label={axis === "width" ? "W" : "H"}
                      value={boundDisabled ? 0 : boundState.mixed ? undefined : boundState.value}
                      mixed={boundDisabled ? false : boundState.mixed}
                      min={0}
                      max={100000}
                      disabled={boundDisabled}
                      title={boundDisabled ? t("properties.lineHeightLocked") : undefined}
                      onDragStart={onDragStart}
                      onDragEnd={onDragEnd}
                      onChange={(v) => {
                        if (!boundDisabled) onMutate((el) => withBound(el, kind, axis, Math.max(0, v)));
                      }}
                    />
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      <ShapeGeometrySection
        elements={selectedElements}
        onMutate={onMutate}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
      />

      {tokenPicker && (
        <NumberTokenPicker
          doc={docRef.current}
          docRef={docRef}
          anchor={tokenPicker.anchor}
          boundTokenId={singleSelected?.tokenBindings?.[tokenPicker.axis]}
          currentValue={axisValue(tokenPicker.axis, primarySelected?.[tokenPicker.axis] ?? 1)}
          category="size"
          onSelect={(tok) => {
            if (!docRef.current.tokens?.some((t) => t.id === tok.id)) {
              docRef.current = addTokenToDoc(docRef.current, tok);
            }
            const axis = tokenPicker.axis;
            if (primarySelected) {
              const targetId = primarySelected.id;
              const ratio = primarySelected.width / Math.max(1, primarySelected.height);
              const otherAxisVal = isAspectLocked
                ? (axis === "width" ? Math.max(1, Math.round(tok.value / ratio)) : Math.max(1, Math.round(tok.value * ratio)))
                : (axis === "width" ? primarySelected.height : primarySelected.width);
              const newW = axis === "width" ? tok.value : otherAxisVal;
              const newH = axis === "height" ? tok.value : otherAxisVal;
              onMutate((el) => {
                if (el.id !== targetId) return el;
                const bound = bindNumberTokenToElement(el, axis, tok.id, tok.value);
                if (isLineElement(bound)) {
                  return axis === "width" ? setLineLength(bound, tok.value) : el;
                }
                return pinResizedAxis(resizeElementWithConstraints(bound, { width: newW, height: newH }), axis);
              }, true);
            }
            setTokenPicker(null);
          }}
          onDetach={() => {
            const axis = tokenPicker.axis;
            onMutate((el) => unbindNumberTokenFromElement(el, axis), true);
            setTokenPicker(null);
          }}
          onCommitSnapshot={onCommitSnapshot}
          onClose={() => setTokenPicker(null)}
        />
      )}
    </div>
  );
}
