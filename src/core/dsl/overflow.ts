export type Overflow = "visible" | "hidden" | "auto";

export interface OverflowFields {
  overflow?: Overflow;
  overflowX?: Overflow;
  overflowY?: Overflow;
}

export interface OverflowAxes {
  x: Overflow;
  y: Overflow;
}

export function overflowAxes(el: OverflowFields | null | undefined): OverflowAxes {
  const shorthand = el?.overflow ?? "visible";
  return { x: el?.overflowX ?? shorthand, y: el?.overflowY ?? shorthand };
}

export function resolveOverflow(
  el: OverflowFields | null | undefined,
  host?: OverflowFields | null
): OverflowAxes {
  const inherited = overflowAxes(host);
  return {
    x: el?.overflowX ?? el?.overflow ?? inherited.x,
    y: el?.overflowY ?? el?.overflow ?? inherited.y
  };
}

export function clipsContent(el: OverflowFields | null | undefined): boolean {
  return clipsAxes(overflowAxes(el));
}

export function clipsAxes(axes: OverflowAxes): boolean {
  return axes.x !== "visible" || axes.y !== "visible";
}

export function scrollsAxis(el: OverflowFields | null | undefined, axis: "x" | "y"): boolean {
  return overflowAxes(el)[axis] === "auto";
}

export function overflowFields(axes: OverflowAxes): OverflowFields {
  if (axes.x === axes.y) return axes.x === "visible" ? {} : { overflow: axes.x };
  return { overflowX: axes.x, overflowY: axes.y };
}
