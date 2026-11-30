import { signal } from "@preact/signals";
import { SpacingScrub } from "../../core/geometry/spacing-bands";

export const spacingScrub = signal<SpacingScrub | null>(null);

export function beginSpacingScrub(scrub: SpacingScrub): void {
  spacingScrub.value = scrub;
}

export function endSpacingScrub(): void {
  if (!spacingScrub.peek()) return;
  spacingScrub.value = null;
}

export function spacingScrubHooks(
  scrub: SpacingScrub,
  onDragStart: () => void,
  onDragEnd: () => void
): { onDragStart: () => void; onDragEnd: () => void } {
  return {
    onDragStart: () => {
      beginSpacingScrub(scrub);
      onDragStart();
    },
    onDragEnd: () => {
      endSpacingScrub();
      onDragEnd();
    }
  };
}