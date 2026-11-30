import { signal } from "@preact/signals";

export interface InteractionEditRequest {
  elementId: string;
  index: number;
}

export const interactionEditRequest = signal<InteractionEditRequest | null>(null);

export function requestInteractionEdit(elementId: string, index: number): void {
  interactionEditRequest.value = { elementId, index };
}

export function consumeInteractionEditRequest(request: InteractionEditRequest): void {
  if (interactionEditRequest.peek() !== request) return;
  interactionEditRequest.value = null;
}
