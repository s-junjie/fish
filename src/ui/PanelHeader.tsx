import type { ComponentChildren } from "preact";
import { X } from "lucide-react";
import { Button } from "./Button";
import { t } from "../i18n";
import { ROW_DENSE_CLASS, ROW_SPREAD_CLASS } from "./row-style";

export function PanelHeader({
  title,
  onClose,
  actions,
  onPointerDown,
  className = "",
  titleClassName = ""
}: {
  title: ComponentChildren;
  onClose?: () => void;
  actions?: ComponentChildren;
  onPointerDown?: (e: PointerEvent) => void;
  className?: string;
  titleClassName?: string;
}) {
  return (
    <div
      onPointerDown={onPointerDown}
      className={`${ROW_SPREAD_CLASS} ${onPointerDown ? "cursor-grab active:cursor-grabbing" : ""} ${className}`.trim()}
    >
      <span className={`font-sans text-displaySm text-ink ${titleClassName}`.trim()}>{title}</span>
      {(actions || onClose) && (
        <div className={`${ROW_DENSE_CLASS} shrink-0`}>
          {actions}
          {onClose && (
            <Button
              size="icon"
              type="button"
              onClick={onClose}
              title={t("common.close")}
              aria-label={t("common.close")}
            >
              <X size={13} />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
