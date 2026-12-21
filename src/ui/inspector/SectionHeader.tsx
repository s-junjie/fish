import { signal } from "@preact/signals";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { ComponentChildren, JSX } from "preact";
import { t } from "../../i18n";
import { MODIFIED_DOT_BASE_CLASS } from "../modified-dot";
import { useSignalValue } from "../hooks/useSignalValue";

export const LEADER_RULE_CLASS = "flex-1";

export const MICRO_LABEL_AXIS_CLASS = "translate-y-px";

const collapsedOverrides = signal<ReadonlyMap<string, boolean>>(new Map());

export function setCollapsed(id: string, collapsed: boolean) {
  const next = new Map(collapsedOverrides.peek());
  next.set(id, collapsed);
  collapsedOverrides.value = next;
}

function useSectionCollapsed(id: string, defaultCollapsed: boolean): [boolean, () => void] {
  const collapsed = useSignalValue(collapsedOverrides).get(id) ?? defaultCollapsed;
  return [collapsed, () => setCollapsed(id, !collapsed)];
}

export function SectionHeaderLabel({
  label,
  headerId,
  collapsed,
  onToggle
}: {
  label: ComponentChildren;
  headerId?: string;
  collapsed: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={!collapsed}
      data-inspector-header={headerId}
      data-collapsed={collapsed ? "true" : undefined}
      className="group relative flex items-center shrink-0 text-ink-muted hover:text-ink transition-colors duration-micro ease-snap cursor-default"
    >
      <span
        aria-hidden="true"
        className={`absolute -left-3 flex h-4 w-3 items-center justify-center transition-opacity duration-micro ease-snap ${
          collapsed
            ? "opacity-100"
            : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
        }`}
      >
        {collapsed ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
      </span>
      <span className={`font-sans text-tab font-semibold text-ink ${MICRO_LABEL_AXIS_CLASS}`}>{label}</span>
    </button>
  );
}

function SectionHeaderRow({
  label,
  headerId,
  collapsed,
  onToggle,
  trailing,
  modified = false,
  className = ""
}: {
  label: ComponentChildren;
  headerId: string;
  collapsed: boolean;
  onToggle: () => void;
  trailing?: ComponentChildren;
  modified?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`relative flex items-center gap-2 pt-3 pb-1.5 select-none ${className}`.trim()}
    >
      <SectionHeaderLabel
        label={label}
        headerId={headerId}
        collapsed={collapsed}
        onToggle={onToggle}
      />
      {modified && (
        <span
          aria-hidden="true"
          data-inspector-modified={headerId}
          title={t("elementState.differsFromDefault")}
          className={`-ml-1.5 shrink-0 ${MODIFIED_DOT_BASE_CLASS}`}
        />
      )}
      <span aria-hidden="true" className={LEADER_RULE_CLASS} />
      {}
      {trailing ? <span className="flex h-0 shrink-0 items-center">{trailing}</span> : null}
    </div>
  );
}

export function Section({
  id,
  title,
  trailing,
  modified = false,
  className = "space-y-2",
  header = true,
  defaultCollapsed = false,
  hostRef,
  children,
  ...rest
}: {
  id: string;
  title: ComponentChildren;
  trailing?: ComponentChildren;
  modified?: boolean;
  className?: string;
  header?: boolean;
  defaultCollapsed?: boolean;
  hostRef?: (el: HTMLDivElement | null) => void;
  children: ComponentChildren;
} & Omit<JSX.HTMLAttributes<HTMLDivElement>, "id" | "title" | "children" | "className">) {
  const [collapsed, toggle] = useSectionCollapsed(id, defaultCollapsed);
  return (
    <div ref={hostRef} className={`${header ? "border-t border-rule first:border-t-0 pb-2.5 " : ""}${className}`.trim()} {...rest}>
      {header && (
        <SectionHeaderRow
          label={title}
          headerId={id}
          collapsed={collapsed}
          onToggle={toggle}
          trailing={trailing}
          modified={modified}
        />
      )}
      {header && collapsed ? null : children}
    </div>
  );
}
