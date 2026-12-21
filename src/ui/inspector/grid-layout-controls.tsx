import type { AutoLayout, FrameElement } from "../../core/dsl/types";
import { equalGridRowHeight, gridCellWidth, gridColumnCount, gridRowCount, inFlowChildren, resolveTracks, trackFr, trackPx } from "../../core/compile";
import type { TrackSize } from "../../core/dsl/types";
import { ScrubInput } from "../ScrubInput";
import { SegmentedControl } from "../SegmentedControl";
import { ArrowDown, ArrowRight, Check, ChevronDown, GapHorizontal, GapVertical } from "lucide-react";
import { useCallback, useRef, useState } from "preact/hooks";
import { t } from "../../i18n";
import { useDismiss } from "../hooks/useDismiss";
import { mergeRefs } from "../hooks/lifecycle";
import { usePickerFocus } from "../hooks/picker-focus";
import { PanelHeader } from "../PanelHeader";
import { ACTION_BUTTON_CLASS, ACTION_BAR_ON } from "./action-bar-style";
import { MENU_OPTION_CLASS, MENU_OPTION_NAME_CLASS, MENU_OPTION_NAME_ON_CLASS, MENU_OPTION_NOTE_CLASS, POPOVER_SURFACE_CLASS } from "../menu-style";
import { POPOVER_WIDTH } from "./StylePickerPopover";
import { useAnchoredPosition, placementStyle } from "../hooks/useAnchoredPosition";
import { createPortal } from "preact/compat";
import { spacingScrubHooks } from "../hooks/spacing-scrub";
import { FieldDropdown } from "./FieldDropdown";
import { PadMode, PadTuple } from "./pad-fields";
import { SUB_LABEL_CLASS } from "../label-tier";
import { ROW_SPREAD_CLASS } from "../row-style";
import { layoutOf } from "../../core/dsl/layout-flat";
import { LayoutPaddingBlock, StepperRow, pairs, refitTracks, round2 } from "./layout-controls-shared";

function TrackAxis({
  axis,
  sizes,
  equalTracks,
  resolved,
  onDragStart,
  onDragEnd,
  onChange
}: {
  axis: "column" | "row";
  sizes?: TrackSize[];
  equalTracks: number[];
  resolved: number[];
  onDragStart: () => void;
  onDragEnd: () => void;
  onChange: (sizes: TrackSize[] | undefined, discrete?: boolean) => void;
}) {
  const explicit = Array.isArray(sizes) && sizes.length > 0;
  const list = sizes as TrackSize[];
  const replace = (index: number, track: TrackSize, discrete?: boolean) =>
    onChange(list.map((s, i) => (i === index ? track : s)), discrete);
  const [openUnit, setOpenUnit] = useState<number | null>(null);
  const pickerHost = usePickerFocus();
  const menuHost = useRef<HTMLDivElement>(null);
  const unitMenuHost = useDismiss(useCallback(() => setOpenUnit(null), []), menuHost);
  return (
    <div className="space-y-1.5" data-stack-tracks={axis}>
      <div className={ROW_SPREAD_CLASS}>
        <span className={`${SUB_LABEL_CLASS} block`}>
          {axis === "column" ? t("stack.tracksColumns") : t("stack.tracksRows")}
        </span>
        <SegmentedControl<"equal" | "custom">
          value={explicit ? "custom" : "equal"}
          onChange={(mode) => onChange(mode === "custom" ? equalTracks.map(() => ({ fr: 1 })) : undefined, true)}
          items={[
            { value: "equal", label: t("stack.tracksEqual"), attrs: { "data-stack-tracks-mode": `${axis}-equal` } },
            { value: "custom", label: t("stack.tracksCustom"), attrs: { "data-stack-tracks-mode": `${axis}-custom` } }
          ]}
        />
      </div>
      {explicit && (
        <div className="space-y-1">
          {pairs(list).map((pair) => (
            <div className="relative grid grid-cols-2 gap-1" key={pair[0].index}>
              {pair.map(({ track, index }) => {
                const weight = trackFr(track);
                const isFr = weight > 0 || typeof track !== "number";
                return (
                  <ScrubInput
                    key={index}
                    label={String(index + 1)}
                    value={isFr ? weight : (trackPx(track) ?? 0)}
                    step={isFr ? 0.1 : 1}
                    min={isFr ? 0.1 : 1}
                    max={isFr ? 24 : 4000}
                    onDragStart={onDragStart}
                    onDragEnd={onDragEnd}
                    onChange={(v) => replace(index, isFr ? { fr: Math.max(0.1, v) } : Math.max(1, v))}
                    title={
                      isFr
                        ? t("stack.trackWeightHint", { weight, px: Math.round(resolved[index] ?? 0) })
                        : t("stack.trackFixedHint", { px: Math.round(trackPx(track) ?? 0) })
                    }
                    trailing={
                      <span className="flex-none flex items-center">
                        <button
                          type="button"
                          data-stack-track-unit={isFr ? "fr" : "px"}
                          aria-expanded={openUnit === index}
                          onClick={() => setOpenUnit(openUnit === index ? null : index)}
                          className="pl-[2px] pr-[6px] flex items-center gap-px text-meta text-ink-muted hover:text-brand-strong cursor-default select-none"
                        >
                          {isFr ? "fr" : "px"}
                          <ChevronDown size={9} />
                        </button>
                      </span>
                    }
                  />
                );
              })}
              {pair.some((p) => p.index === openUnit) && (() => {
                const open = pair.find((p) => p.index === openUnit)!;
                const isFr = trackFr(open.track) > 0 || typeof open.track !== "number";
                return (
                  <FieldDropdown hostRef={mergeRefs(unitMenuHost, pickerHost)} data-track-unit-menu={axis}>
                    {(["px", "fr"] as const).map((unit) => {
                      const on = unit === "fr" ? isFr : !isFr;
                      return (
                        <button
                          key={unit}
                          type="button"
                          data-track-unit-option={unit}
                          onClick={() => {
                            if (unit !== (isFr ? "fr" : "px")) {
                              replace(open.index, unit === "fr" ? { fr: 1 } : round2(resolved[open.index] ?? 0), true);
                            }
                            setOpenUnit(null);
                          }}
                          className={MENU_OPTION_CLASS}
                        >
                          <span className="flex items-center gap-2 w-full">
                            <span className={on ? MENU_OPTION_NAME_ON_CLASS : MENU_OPTION_NAME_CLASS}>
                              {unit}
                            </span>
                            {on && <Check size={11} className={`${MENU_OPTION_NAME_ON_CLASS} flex-none`} />}
                          </span>
                          <span className={MENU_OPTION_NOTE_CLASS}>
                            {t(unit === "fr" ? "stack.trackUnitFr" : "stack.trackUnitPx")}
                          </span>
                        </button>
                      );
                    })}
                  </FieldDropdown>
                );
              })()}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export interface GridLayoutControlsProps {
  frame: FrameElement;
  pad: PadTuple;
  padMode: PadMode;
  setPaddingMode: (m: PadMode) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onLayout: (
    patch: Partial<AutoLayout>,
    commit?: boolean,
    tokenBindingsPatch?: Record<string, string | undefined>
  ) => void;
}

export function GridLayoutControls({
  frame,
  pad,
  padMode,
  setPaddingMode,
  onDragStart,
  onDragEnd,
  onLayout
}: GridLayoutControlsProps) {
  const layout = layoutOf(frame)!;
  const [pt, pr] = pad;
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const advancedRef = useRef<HTMLDivElement | null>(null);
  const advancedTrigger = useRef<HTMLButtonElement | null>(null);
  const advancedHost = useDismiss(useCallback(() => setAdvancedOpen(false), []), advancedRef, advancedTrigger);

  const advancedPos = useAnchoredPosition({
    anchorRef: advancedTrigger,
    panelRef: advancedRef,
    deps: [advancedOpen],
    compute: (anchor, panel) => {
      const a = anchor.getBoundingClientRect();
      let left = a.left - POPOVER_WIDTH - 10;
      if (left < 8) left = Math.min(a.right + 10, window.innerWidth - POPOVER_WIDTH - 8);
      left = Math.max(8, left);
      const height = panel.offsetHeight || 220;
      const top = Math.max(8, Math.min(a.top, window.innerHeight - height - 20));
      return { left, top };
    }
  });

  const isMasonry = layout.masonry === true;
  const authoredW = frame.width ?? 0;
  const authoredH = frame.height ?? 0;
  const contentW = Math.max(0, authoredW - pr - pad[3]);
  const contentH = Math.max(0, authoredH - pad[0] - pad[2]);
  const rowInfo = gridRowCount(layout, contentW, inFlowChildren(frame.children ?? []).length);
  const columnTracks = new Array(gridColumnCount(layout, contentW)).fill(gridCellWidth(layout, contentW));
  const rowTracks = new Array(rowInfo.rows).fill(equalGridRowHeight(layout, contentH, rowInfo.rows));
  const isAuto = (layout.columnsMode ?? "fixed") === "auto";
  const colGap = layout.columnGap ?? layout.gap ?? 0;
  const rowGap = layout.rowGap ?? layout.gap ?? 0;
  const scrub = { onDragStart, onDragEnd } as const;

  const columns = layout.columnSizes?.length || Math.round(layout.columns ?? 2) || 2;
  const rows = layout.rowSizes?.length || Math.round(layout.rows ?? 0);

  const setColumnCount = (n: number, discrete?: boolean) => {
    const count = Math.max(1, Math.round(n));
    if (!layout.columnSizes?.length) return onLayout({ columns: count }, discrete);
    onLayout({ columns: count, columnSizes: refitTracks(layout.columnSizes, count, contentW, colGap) }, discrete);
  };

  const setRowCount = (n: number, discrete?: boolean) => {
    const count = Math.max(0, Math.round(n));
    if (!layout.rowSizes?.length) return onLayout({ rows: count > 0 ? count : undefined }, discrete);
    const tracks = refitTracks(layout.rowSizes, Math.max(1, count), contentH, rowGap);
    onLayout({ rows: tracks.length, rowSizes: tracks }, discrete);
  };

  return (
    <div className="relative space-y-2.5 pt-1">
      <div className={ROW_SPREAD_CLASS}>
        <span className={SUB_LABEL_CLASS}>{t("stack.masonry")}</span>
        <SegmentedControl<boolean>
          value={isMasonry}
          onChange={(v) =>
            onLayout({ masonry: v || undefined, rows: v ? undefined : layout.rows }, true)
          }
          items={[
            { value: true, label: t("stack.yes") },
            { value: false, label: t("stack.no") }
          ]}
        />
      </div>

      {!isAuto && (
        <StepperRow
          label={t("stack.columns")}
          value={columns}
          min={1}
          max={12}
          axis="columns"
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={setColumnCount}
        />
      )}

      {!isMasonry && (
        <TrackAxis
          axis="column"
          sizes={layout.columnSizes}
          equalTracks={columnTracks}
          resolved={resolveTracks(layout.columnSizes ?? [], contentW, colGap)}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={(sizes, discrete) =>
            onLayout(
              sizes
                ? { columnSizes: sizes, columns: sizes.length }
                : { columnSizes: undefined, columns: layout.columnSizes?.length },
              discrete
            )
          }
        />
      )}

      {!isMasonry && (
        <StepperRow
          label={t("stack.rows")}
          value={rows}
          min={layout.rowSizes?.length ? 1 : 0}
          max={24}
          axis="rows"
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={setRowCount}
        />
      )}

      {!isMasonry && (
        <TrackAxis
          axis="row"
          sizes={layout.rowSizes}
          equalTracks={rowTracks}
          resolved={resolveTracks(layout.rowSizes ?? [], contentH, rowGap)}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={(sizes, discrete) =>
            onLayout(
              sizes
                ? { rowSizes: sizes, rows: sizes.length }
                : { rowSizes: undefined, rows: layout.rowSizes?.length },
              discrete
            )
          }
        />
      )}

      <div className="flex items-center justify-between gap-1">
        <span className={`${SUB_LABEL_CLASS} shrink-0`}>{t("stack.gap")}</span>
        <div className="flex items-center gap-1 flex-1 justify-end">
          <ScrubInput label={<GapHorizontal size={12} />} title={t("stack.gap")} value={colGap}
            {...spacingScrubHooks({ elementId: frame.id, kind: "gap", sides: [], axis: "x" }, onDragStart, onDragEnd)}
            onChange={(v) => onLayout({ columnGap: v })} />
          <ScrubInput label={<GapVertical size={12} />} title={t("stack.gap")} value={rowGap}
            {...spacingScrubHooks({ elementId: frame.id, kind: "gap", sides: [], axis: "y" }, onDragStart, onDragEnd)}
            onChange={(v) => onLayout({ rowGap: v })} />
        </div>
      </div>

      <LayoutPaddingBlock
        frame={frame}
        pad={pad}
        padMode={padMode}
        setPaddingMode={setPaddingMode}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onLayout={onLayout}
      />

      <button
        type="button"
        ref={advancedTrigger}
        onClick={() => setAdvancedOpen((p) => !p)}
        aria-expanded={advancedOpen}
        aria-label={t("stack.advancedLayout")}
        className={`${ACTION_BUTTON_CLASS} ${ACTION_BAR_ON} w-full`}
      >
        {t("stack.advanced")}
      </button>

      {advancedOpen &&
        createPortal(
          <div
            ref={advancedHost}
            role="dialog"
            aria-label={t("stack.advancedLayout")}
            style={placementStyle(advancedPos, POPOVER_WIDTH)}
            className={`fixed px-3 py-3 flex flex-col space-y-2.5 select-none overflow-y-auto ${POPOVER_SURFACE_CLASS}`}
          >
          <PanelHeader title={t("stack.advancedLayout")} onClose={() => setAdvancedOpen(false)} />

          <div className={ROW_SPREAD_CLASS}>
            <span className={SUB_LABEL_CLASS}>{t("stack.columns")}</span>
            <SegmentedControl<boolean>
              value={isAuto}
              onChange={(auto) => onLayout({ columnsMode: auto ? "auto" : "fixed" }, true)}
              items={[
                { value: false, label: t("stack.columnsFixed") },
                { value: true, label: t("stack.columnsAuto") }
              ]}
            />
          </div>

          {isAuto && (
            <ScrubInput
              label={t("stack.widthMin")}
              value={layout.columnWidthMin ?? 100}
              min={20}
              {...scrub}
              onChange={(v) => onLayout({ columnWidthMin: Math.max(1, v) })}
            />
          )}

          <div className={ROW_SPREAD_CLASS}>
            <span className={SUB_LABEL_CLASS}>{t("stack.placement")}</span>
            <div className="flex bg-raised p-0.5 rounded-ctl border border-rule-strong">
              <button
                type="button"
                onClick={() => onLayout({ placement: "row" }, true)}
                aria-pressed={(layout.placement ?? "row") === "row"}
                className={`px-2 py-0.5 rounded-ctl text-ui transition-colors ${(layout.placement ?? "row") === "row" ? "bg-raised text-ink" : "text-ink-dim hover:text-ink"}`}
                title={t("stack.placementRow")}
              >
                <ArrowRight size={13} />
              </button>
              <button
                type="button"
                onClick={() => onLayout({ placement: "column" }, true)}
                aria-pressed={layout.placement === "column"}
                className={`px-2 py-0.5 rounded-ctl text-ui transition-colors ${layout.placement === "column" ? "bg-raised text-ink" : "text-ink-dim hover:text-ink"}`}
                title={t("stack.placementColumn")}
              >
                <ArrowDown size={13} />
              </button>
            </div>
          </div>

          <div className={ROW_SPREAD_CLASS}>
            <span className={SUB_LABEL_CLASS}>{t("stack.cellAlign")}</span>
            <SegmentedControl<string>
              value={layout.cellAlign ?? "stretch"}
              onChange={(v) => onLayout({ cellAlign: v as typeof layout.cellAlign }, true)}
              items={[
                { value: "stretch", label: t("stack.cellStretch") },
                { value: "start", label: t("stack.alignStart") },
                { value: "center", label: t("stack.alignCenter") },
                { value: "end", label: t("stack.alignEnd") }
              ]}
            />
          </div>
          </div>,
          document.body
        )}
    </div>
  );
}
