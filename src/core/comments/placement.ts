
export interface PinPoint {
  x: number;
  y: number;
}

export interface PopoverSize {
  width: number;
  height: number;
}

export interface WindowBox {
  width: number;
  height: number;
}

export interface PopoverPlacement {
  left: number;
  top: number;
  attachment: "right" | "left";
}

const GAP = 20;
const MARGIN = 8;

export function placeCommentPopover(
  pin: PinPoint,
  size: PopoverSize,
  viewport: WindowBox
): PopoverPlacement {
  const maxLeft = Math.max(MARGIN, viewport.width - size.width - MARGIN);
  const maxTop = Math.max(MARGIN, viewport.height - size.height - MARGIN);

  const wantRight = pin.x + GAP;
  const attachment: "right" | "left" = wantRight > maxLeft ? "left" : "right";
  const rawLeft = attachment === "right" ? wantRight : pin.x - GAP - size.width;

  return {
    left: Math.min(Math.max(MARGIN, rawLeft), maxLeft),
    top: Math.min(Math.max(MARGIN, pin.y - 10), maxTop),
    attachment
  };
}
