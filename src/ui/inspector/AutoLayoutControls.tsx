import type { AutoLayout, DesignDocument, FrameElement } from "../../core/dsl/types";
import { SegmentedControl } from "../SegmentedControl";
import { Columns3, LayoutGrid, Rows3, Ungroup } from "lucide-react";
import { t } from "../../i18n";
import { PadMode, PadTuple } from "./pad-fields";
import { layoutOf } from "../../core/dsl/layout-flat";
import type { LayoutMode } from "./layout-controls-shared";
import { FlexLayoutControls, type FlexLayoutControlsProps } from "./flex-layout-controls";
import { GridLayoutControls, type GridLayoutControlsProps } from "./grid-layout-controls";

export type { FlexLayoutControlsProps, GridLayoutControlsProps };
export type { LayoutMode, PadMode, PadTuple };

function LayoutModeSegmented({
  value,
  onChange
}: {
  value: LayoutMode;
  onChange: (m: LayoutMode) => void;
}) {
  return (
    <SegmentedControl<LayoutMode>
      className="w-full"
      value={value}
      onChange={onChange}
      items={[
        { value: "free", icon: <Ungroup size={13} />, title: t("stack.modeFree"), grow: true, attrs: { "data-stack-layout-mode": "free" } },
        { value: "vertical", icon: <Rows3 size={13} />, title: t("stack.modeVertical"), grow: true, attrs: { "data-stack-layout-mode": "vertical" } },
        { value: "horizontal", icon: <Columns3 size={13} />, title: t("stack.modeHorizontal"), grow: true, attrs: { "data-stack-layout-mode": "horizontal" } },
        { value: "grid", icon: <LayoutGrid size={13} />, title: t("stack.modeGrid"), grow: true, attrs: { "data-stack-layout-mode": "grid" } }
      ]}
    />
  );
}

export interface AutoLayoutControlsProps {
  frame: FrameElement;
  doc?: DesignDocument;
  docRef?: { current: DesignDocument };
  layoutMode: LayoutMode;
  switchLayoutMode: (m: LayoutMode) => void;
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
  onCommitSnapshot?: (newDoc: DesignDocument) => void;
  compact?: boolean;
}

export function AutoLayoutControls(props: AutoLayoutControlsProps) {
  const { frame, layoutMode } = props;
  const layout = layoutOf(frame);
  return (
    <>
      <LayoutModeSegmented value={layoutMode} onChange={props.switchLayoutMode} />

      {layout?.mode === "flex" && (
        <FlexLayoutControls
          frame={frame}
          doc={props.doc}
          docRef={props.docRef}
          pad={props.pad}
          padMode={props.padMode}
          setPaddingMode={props.setPaddingMode}
          onDragStart={props.onDragStart}
          onDragEnd={props.onDragEnd}
          onLayout={props.onLayout}
          onCommitSnapshot={props.onCommitSnapshot}
          compact={props.compact}
        />
      )}

      {layout?.mode === "grid" && (
        <GridLayoutControls
          frame={frame}
          pad={props.pad}
          padMode={props.padMode}
          setPaddingMode={props.setPaddingMode}
          onDragStart={props.onDragStart}
          onDragEnd={props.onDragEnd}
          onLayout={props.onLayout}
        />
      )}
    </>
  );
}
