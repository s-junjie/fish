import { signal } from "@preact/signals";

export interface LineEndpointHudState {
  elId: string;
  which: "start" | "end";
  showHud: boolean;
  x: number;
  y: number;
  length: number;
  angleDeg: number;
}

export const lineEndpointHud = signal<LineEndpointHudState | null>(null);

export function setLineEndpointHud(next: LineEndpointHudState | null) {
  const cur = lineEndpointHud.peek();
  if (
    cur === next ||
    (cur &&
      next &&
      cur.elId === next.elId &&
      cur.which === next.which &&
      cur.showHud === next.showHud &&
      cur.x === next.x &&
      cur.y === next.y &&
      cur.length === next.length &&
      cur.angleDeg === next.angleDeg)
  ) {
    return;
  }
  lineEndpointHud.value = next;
}
