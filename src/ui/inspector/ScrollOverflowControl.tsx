import type { JSX } from "preact";
import type { DesignDocument, DesignElement, InstanceElement } from "../../core/dsl/types";
import { resolveOverflow, type Overflow, type OverflowAxes, type OverflowFields } from "../../core/dsl/overflow";
import { Select } from "../Select";
import { SegmentedControl } from "../SegmentedControl";
import { t } from "../../i18n";
import { SUB_LABEL_CLASS } from "../label-tier";
import { ROW_SPREAD_CLASS } from "../row-style";
import { findMasterComponent } from "../../core/interactions/component-inventory";

interface ScrollOverflowControlProps {
  element: DesignElement;
  docRef?: { current: DesignDocument };
  onMutate: (updater: (el: DesignElement) => DesignElement, recordSnapshot?: boolean) => void;
}

export type ScrollDirection = "y" | "x" | "both";

const DIRECTION_AXES: Record<ScrollDirection, OverflowAxes> = {
  y: { x: "hidden", y: "auto" },
  x: { x: "auto", y: "hidden" },
  both: { x: "auto", y: "auto" }
};

export function scrollDirectionOf(axes: OverflowAxes): ScrollDirection | null {
  if (axes.x === "auto" && axes.y === "auto") return "both";
  if (axes.x === "auto") return "x";
  if (axes.y === "auto") return "y";
  return null;
}

export function overflowModeOf(axes: OverflowAxes): Overflow {
  if (axes.x === "auto" || axes.y === "auto") return "auto";
  if (axes.x === "hidden" || axes.y === "hidden") return "hidden";
  return "visible";
}

export function withOverflowAxes(el: DesignElement, axes: OverflowAxes): DesignElement {
  const next = { ...el } as Record<string, unknown>;
  if (axes.x === axes.y) {
    next.overflow = axes.x;
    delete next.overflowX;
    delete next.overflowY;
  } else {
    delete next.overflow;
    next.overflowX = axes.x;
    next.overflowY = axes.y;
  }
  if (axes.x !== "auto") next.scrollX = undefined;
  if (axes.y !== "auto") next.scrollY = undefined;
  return next as unknown as DesignElement;
}

export function withOverflow(el: DesignElement, value: Overflow): DesignElement {
  return withOverflowAxes(el, { x: value, y: value });
}

export function withScrollDirection(el: DesignElement, direction: ScrollDirection): DesignElement {
  return withOverflowAxes(el, DIRECTION_AXES[direction]);
}

export function ScrollOverflowControl({ element, docRef, onMutate }: ScrollOverflowControlProps): JSX.Element {
  const master =
    element.type === "instance" && docRef
      ? findMasterComponent(docRef.current, (element as InstanceElement).componentId)
      : null;

  const axes = resolveOverflow(element as OverflowFields, master as OverflowFields | null);
  const mode = overflowModeOf(axes);
  const direction = scrollDirectionOf(axes);

  return (
    <div className="space-y-1.5">
      <div className={ROW_SPREAD_CLASS}>
        <span className={`${SUB_LABEL_CLASS} shrink-0`}>{t("stack.overflow")}</span>
        <Select
          className="w-36"
          data-testid="overflow"
          value={mode}
          onChange={(next) => {
            onMutate((curr) => withOverflow(curr, next as Overflow), true);
          }}
        >
          <option value="visible">{t("stack.overflowVisible")}</option>
          <option value="hidden">{t("stack.overflowClip")}</option>
          <option value="auto">{t("stack.overflowScroll")}</option>
        </Select>
      </div>
      {direction !== null && (
        <div className={ROW_SPREAD_CLASS}>
          <span className={`${SUB_LABEL_CLASS} shrink-0`}>{t("stack.overflowDirection")}</span>
          <SegmentedControl<ScrollDirection>
            className="w-36"
            value={direction}
            onChange={(next) => onMutate((curr) => withScrollDirection(curr, next), true)}
            items={[
              {
                value: "y",
                label: t("stack.overflowDirectionY"),
                title: t("stack.overflowDirectionYTitle"),
                grow: true,
                attrs: { "data-testid": "overflow-dir-y" }
              },
              {
                value: "x",
                label: t("stack.overflowDirectionX"),
                title: t("stack.overflowDirectionXTitle"),
                grow: true,
                attrs: { "data-testid": "overflow-dir-x" }
              },
              {
                value: "both",
                label: t("stack.overflowDirectionBoth"),
                title: t("stack.overflowDirectionBothTitle"),
                grow: true,
                attrs: { "data-testid": "overflow-dir-both" }
              }
            ]}
          />
        </div>
      )}
    </div>
  );
}
