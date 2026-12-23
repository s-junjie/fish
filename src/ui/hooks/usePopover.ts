import { useRef } from "preact/hooks";
import type { RefObject } from "preact";
import { useAnchoredPosition, placementStyle, sidePanelCompute } from "./useAnchoredPosition";
import { useDismiss } from "./useDismiss";

export interface PopoverOptions {
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  width: number;
  fallbackHeight: number;
  deps?: unknown[];
  hostSelector?: string | null;
  keepInside?: readonly string[];
  pickerAbove?: () => boolean;
  ignorePress?: () => boolean;
  swallowWhen?: () => boolean;
}

export function usePopover({
  anchorRef,
  onClose,
  width,
  fallbackHeight,
  deps,
  hostSelector,
  keepInside,
  pickerAbove,
  ignorePress,
  swallowWhen
}: PopoverOptions) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const pos = useAnchoredPosition({
    anchorRef,
    panelRef,
    deps,
    compute: sidePanelCompute(width, fallbackHeight, hostSelector)
  });
  const host = useDismiss(onClose, panelRef, anchorRef, keepInside, pickerAbove, ignorePress, swallowWhen);
  return { panelRef, host, style: placementStyle(pos, width) };
}
