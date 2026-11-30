import type { ComponentChildren } from "preact";
import { LEADER_RULE_CLASS, SectionHeaderLabel } from "../inspector/SectionHeader";

export function RailSectionHeader({
  label,
  collapsed,
  onToggle,
  trailing,
}: {
  label: string;
  collapsed: boolean;
  onToggle: () => void;
  trailing?: ComponentChildren;
}) {
  return (
    <div className="relative flex items-center gap-2.5 pl-3 pr-2.5 pb-2 pt-3 shrink-0">
      <SectionHeaderLabel label={label} collapsed={collapsed} onToggle={onToggle} />
      <span aria-hidden="true" className={LEADER_RULE_CLASS} />
      {trailing}
    </div>
  );
}
