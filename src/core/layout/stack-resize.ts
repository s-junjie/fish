import type { ContainerElement, DesignElement, FrameElement } from "../dsl/types";
import { resizeContainerWithConstraints } from "../geometry/constraints";
import { applyAutoLayout } from "./auto-layout";

export function resizeStackWithPins(
  updated: DesignElement,
  dragStart: ContainerElement,
  from: { width: number; height: number },
  to: { width: number; height: number }
): DesignElement {
  const pinned = resizeContainerWithConstraints(dragStart, from, to);
  const withPins = pinned.children ? { ...updated, children: pinned.children } : updated;
  return applyAutoLayout(withPins as FrameElement);
}
