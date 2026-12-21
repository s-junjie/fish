import { MousePointerClick } from "lucide-react";
import type { ElementEditState } from "../../core/prototype/element-states";
import { t } from "../../i18n";
import { MODIFIED_DOT_CLASS } from "../modified-dot";

export interface ElementStateControlProps {
  state: ElementEditState;
  overridden: boolean;
  onChange: (state: ElementEditState) => void;
}

export function ElementStateControl({ state, overridden, onChange }: ElementStateControlProps) {
  const armed = state !== "default";
  const title = armed
    ? t("elementState.leaveState", { state: t("elementState.default") })
    : t("elementState.menuTitle");

  return (
    <button
      type="button"
      data-element-state-toggle="true"
      data-element-state={state}
      aria-pressed={armed}
      onClick={() => onChange(armed ? "default" : "hover")}
      title={title}
      className={`relative p-1.5 rounded-ctl transition-colors ${armed ? "bg-brand-wash text-brand-strong" : "text-ink-dim hover:bg-raised hover:text-ink"}`}
    >
      <MousePointerClick size={14} />
      {overridden && (
        <span data-element-state-dot="true" className={`${MODIFIED_DOT_CLASS} right-1 top-1`} />
      )}
    </button>
  );
}
