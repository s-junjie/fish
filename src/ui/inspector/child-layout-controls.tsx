import type { AutoLayout, DesignElement } from "../../core/dsl/types";
import { alignSelfOf } from "../../core/dsl/layout-flat";
import { MoveHorizontal, MoveVertical } from "lucide-react";
import { t } from "../../i18n";
import { Button } from "../Button";
import { ScrubInput } from "../ScrubInput";
import { SUB_LABEL_CLASS } from "../label-tier";
import { ROW_SPREAD_CLASS } from "../row-style";
import { AlignmentPicker } from "./AlignmentPicker";
import { PadModeSegmented, PaddingFields, type PadMode } from "./pad-fields";
import { cellWith, effectiveMarginMode, marginTupleOf, withAlignSelf, withCell, withFlexGrow, withMargin } from "./layout-ops";

interface StackChildControlsProps {
  element: DesignElement;
  parentLayout: AutoLayout;
  marginMode: PadMode | null;
  setMarginMode: (mode: PadMode) => void;
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  compact?: boolean;
}

export function StackChildControls({
  element,
  parentLayout,
  marginMode,
  setMarginMode,
  onMutate,
  onDragStart,
  onDragEnd,
  compact = false
}: StackChildControlsProps) {
  const controlWidth = compact ? "w-28" : "w-36";
  const margin = marginTupleOf(element.margin);
  const cell = element["grid-area"];
  const pinned = cell?.column !== undefined || cell?.row !== undefined;
  const fillsMainAxis =
    parentLayout.mode === "flex" &&
    element.sizing?.[parentLayout.direction === "row" ? "width" : "height"] === "fill";
  const effMarginMode = effectiveMarginMode(margin, marginMode);
  const alignSelfOptions = [
    { value: "auto", label: t("stack.alignSelfAuto") },
    { value: "start", label: t("stack.alignStart") },
    { value: "center", label: t("stack.alignCenter") },
    { value: "end", label: t("stack.alignEnd") },
    { value: "stretch", label: t("stack.cellStretch") },
    ...(parentLayout.direction === "column"
      ? []
      : [{ value: "baseline", label: t("stack.alignBaseline") }])
  ];

  return (
    <div className="space-y-1.5 pt-1">
      <div className={ROW_SPREAD_CLASS}>
        <span className={SUB_LABEL_CLASS}>{t("stack.alignSelf")}</span>
        <AlignmentPicker
          kind="align-self"
          className={controlWidth}
          attrs={{ "data-stack-align-self": "true" }}
          label={t("stack.alignSelf")}
          value={alignSelfOf(element) ?? "auto"}
          options={alignSelfOptions}
          direction={parentLayout.direction === "column" ? "column" : "row"}
          onChange={(val) => onMutate((el) => withAlignSelf(el, val), true)}
        />
      </div>

      {(fillsMainAxis || (element["flex-grow"] ?? 0) > 0) && (
        <div className={ROW_SPREAD_CLASS}>
          <span className={SUB_LABEL_CLASS}>{t("stack.flexGrow")}</span>
          <div className={controlWidth} data-stack-flex-grow="true">
            <ScrubInput
              label=""
              value={element["flex-grow"] ?? 1}
              min={1}
              max={100}
              step={1}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onChange={(v) => onMutate((el) => withFlexGrow(el, v))}
            />
          </div>
        </div>
      )}

      <div className={ROW_SPREAD_CLASS} data-stack-margin="true">
        <span className={`${SUB_LABEL_CLASS} block`}>{t("stack.margin")}</span>
        <PadModeSegmented value={effMarginMode} onChange={setMarginMode} />
      </div>
      <div data-stack-spacing="margin">
        <PaddingFields
          pad={margin}
          mode={effMarginMode}
          elementId={element.id}
          kind="margin"
          min={-200}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={(next) => onMutate((el) => withMargin(el, next))}
        />
      </div>

      {parentLayout.mode === "grid" && (
        <div className="space-y-1.5 pt-1">
          <div className={ROW_SPREAD_CLASS}>
            <span className={SUB_LABEL_CLASS}>{t("stack.cellSpan")}</span>
            {pinned && (
              <Button
                size="text"
                type="button"
                data-stack-cell-auto="true"
                title={t("stack.cellAutoHint")}
                onClick={() => onMutate((el) => withCell(el, null), true)}
              >
                {t("stack.cellAuto")}
              </Button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-1">
            <div data-stack-cell-span="column" title={t("stack.cellSpanColumn")}>
              <ScrubInput
                label={<MoveHorizontal size={12} />}
                value={cell?.columnSpan ?? 1}
                min={1}
                max={24}
                onDragStart={onDragStart}
                onDragEnd={onDragEnd}
                onChange={(v) => onMutate((el) => cellWith(el, { columnSpan: v > 1 ? Math.round(v) : undefined }))}
              />
            </div>
            <div data-stack-cell-span="row" title={t("stack.cellSpanRow")}>
              <ScrubInput
                label={<MoveVertical size={12} />}
                value={cell?.rowSpan ?? 1}
                min={1}
                max={24}
                onDragStart={onDragStart}
                onDragEnd={onDragEnd}
                onChange={(v) => onMutate((el) => cellWith(el, { rowSpan: v > 1 ? Math.round(v) : undefined }))}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
