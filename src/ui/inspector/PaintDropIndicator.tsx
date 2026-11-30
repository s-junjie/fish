import { PAINT_DROP_INDICATOR_CLASS } from "./paint-row-style";

interface PaintDropIndicatorProps {
  active: boolean;
  isLast: boolean;
  testId?: string;
}

export function PaintDropIndicator({ active, isLast, testId = "paint-drop-indicator" }: PaintDropIndicatorProps) {
  if (!active) return null;
  return (
    <div
      data-testid={testId}
      className={`${PAINT_DROP_INDICATOR_CLASS} ${isLast ? "-bottom-[3px]" : "-top-[3px]"}`}
    />
  );
}
