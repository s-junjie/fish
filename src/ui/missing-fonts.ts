import { signal } from "@preact/signals";

export interface MissingFontBlockedEdit {
  elementId: string;
  name: string;
  family: string;
}

export interface MissingFontsState {
  open: boolean;
  blocked: MissingFontBlockedEdit | null;
}

export const missingFontsState = signal<MissingFontsState>({ open: false, blocked: null });

function publish(next: MissingFontsState): void {
  const state = missingFontsState.peek();
  if (next.open === state.open && next.blocked === state.blocked) return;
  missingFontsState.value = next;
}

export function openMissingFonts(blocked: MissingFontBlockedEdit | null = null): void {
  publish({ open: true, blocked });
}

export function closeMissingFonts(): void {
  publish({ open: false, blocked: null });
}
