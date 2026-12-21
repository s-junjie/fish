import { PanelRight, X } from "lucide-react";
import { t } from "../../i18n";
import { Button } from "../Button";
import { PANEL_HEADER_CLASS } from "../panel-shell-style";
import { SegmentedControl, type SegmentedItem } from "../SegmentedControl";
import type { InspectorTab } from "./inspector-tab";

interface InspectorHeaderProps {
  tab: InspectorTab;
  agentDocked: boolean;
  isFloating: boolean;
  onChangeTab: (next: InspectorTab) => void;
  onPointerDown: (e: PointerEvent) => void;
  onTogglePlacement: () => void;
  onClose: () => void;
}

export function InspectorHeader({
  tab,
  agentDocked,
  isFloating,
  onChangeTab,
  onPointerDown,
  onTogglePlacement,
  onClose
}: InspectorHeaderProps) {
  const items: SegmentedItem<InspectorTab>[] = [
    {
      value: "design",
      label: t("properties.tabDesign"),
      title: t("properties.tabDesign"),
      grow: true,
      attrs: { "data-testid": "inspector-tab-design" }
    },
    {
      value: "prototype",
      label: t("prototype.tab"),
      title: t("prototype.tab"),
      grow: true,
      attrs: { "data-testid": "inspector-tab-prototype" }
    }
  ];
  if (agentDocked) {
    items.push({
      value: "agent",
      label: t("plugins.agentTitle"),
      title: t("plugins.agentTitle"),
      grow: true,
      attrs: { "data-testid": "inspector-tab-agent" }
    });
  }

  return (
    <div
      onPointerDown={onPointerDown}
      className={`${PANEL_HEADER_CLASS} ${isFloating ? "cursor-grab active:cursor-grabbing" : ""}`}
    >
      <SegmentedControl
        items={items}
        value={tab}
        onChange={(next) => onChangeTab(next)}
        className="flex-1 min-w-0"
      />
      <div className="flex items-center gap-0.5 shrink-0">
        <Button
          size="icon"
          type="button"
          data-right-dock-toggle="true"
          onClick={onTogglePlacement}
          title={isFloating ? t("workspace.dockPanel") : t("workspace.floatPanel")}
          aria-label={isFloating ? t("workspace.dockPanel") : t("workspace.floatPanel")}
        >
          <PanelRight size={13} />
        </Button>
        <Button
          size="icon"
          type="button"
          data-right-close="true"
          onClick={onClose}
          title={t("workspace.toggleRight")}
          aria-label={t("common.close")}
        >
          <X size={13} />
        </Button>
      </div>
    </div>
  );
}
