import type { ComponentChildren } from "preact";
import { useSignalValue } from "../hooks/useSignalValue";
import { startPanelDrag } from "../panel-drag";
import {
  PANEL_DOCK_TOP,
  PANEL_FLOAT_INSET,
  PANEL_FLOAT_MAX_HEIGHT,
  PANEL_FLOAT_TOP,
  panelShellClass
} from "../panel-shell-style";
import {
  DEFAULT_RIGHT_WIDTH,
  rightPanelOpen,
  rightPanelPlacement,
  rightPanelPos,
  setRightPanelOpen,
  setRightPanelPos,
  toggleRightPanelPlacement
} from "../workspace-state";
import { InspectorHeader } from "./InspectorHeader";
import type { InspectorTab } from "./inspector-tab";

interface InspectorPanelShellProps {
  hidden: boolean;
  dragHidden: boolean;
  tab: InspectorTab;
  agentDocked: boolean;
  onChangeTab: (next: InspectorTab) => void;
  children: ComponentChildren;
}

export function InspectorPanelShell({
  hidden,
  dragHidden,
  tab,
  agentDocked,
  onChangeTab,
  children
}: InspectorPanelShellProps) {
  const panelOpen = useSignalValue(rightPanelOpen);
  const placement = useSignalValue(rightPanelPlacement);
  const floatPos = useSignalValue(rightPanelPos);
  const isFloating = placement === "floating";
  const isHidden = hidden || !panelOpen || (isFloating && dragHidden);

  const panelStyle = isFloating
    ? floatPos
      ? {
          left: `${floatPos.x}px`,
          top: `${floatPos.y}px`,
          width: `${DEFAULT_RIGHT_WIDTH}px`,
          maxHeight: PANEL_FLOAT_MAX_HEIGHT
        }
      : {
          right: `${PANEL_FLOAT_INSET}px`,
          top: `${PANEL_FLOAT_TOP}px`,
          width: `${DEFAULT_RIGHT_WIDTH}px`,
          maxHeight: PANEL_FLOAT_MAX_HEIGHT
        }
    : {
        top: 0,
        paddingTop: PANEL_DOCK_TOP,
        width: `${DEFAULT_RIGHT_WIDTH}px`
      };

  const handleHeaderPointerDown = (e: PointerEvent) => {
    startPanelDrag(e, {
      enabled: isFloating,
      getStartPos: () => {
        const stored = rightPanelPos.peek();
        if (stored) return stored;
        const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
        return { x: vw - DEFAULT_RIGHT_WIDTH - PANEL_FLOAT_INSET, y: PANEL_FLOAT_TOP };
      },
      onMove: (pos, persist) => setRightPanelPos(pos, persist),
      minY: PANEL_FLOAT_TOP - 4
    });
  };

  return (
    <div
      data-ui-panel={isHidden ? undefined : "right"}
      data-panel-placement={placement}
      data-field-tab-scope="inspector"
      data-inspector-activity="true"
      style={panelStyle}
      className={`${panelShellClass(isFloating, "right", isHidden)} overflow-hidden text-ui`}
    >
      <InspectorHeader
        tab={tab}
        agentDocked={agentDocked}
        isFloating={isFloating}
        onChangeTab={onChangeTab}
        onPointerDown={handleHeaderPointerDown}
        onTogglePlacement={toggleRightPanelPlacement}
        onClose={() => setRightPanelOpen(false)}
      />
      {children}
    </div>
  );
}
