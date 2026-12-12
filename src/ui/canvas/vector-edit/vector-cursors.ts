import { signal } from "@preact/signals";
import type { VectorEditTool } from "../../../core/tools";
import {
  CANVAS_CORAL,
  CANVAS_ON_SELECT,
  CANVAS_SECTION_INK,
  CANVAS_SELECT
} from "../canvas-colors";

export type PenCursorVariant = "default" | "add" | "remove" | "close";

export const vectorBendModSignal = signal(false);

const HALO = CANVAS_ON_SELECT;
const INK = CANVAS_SECTION_INK;

const haloFill = (d: string, hw = 2) =>
  `<path d="${d}" fill="${INK}" stroke="${HALO}" stroke-width="${hw}"/><path d="${d}" fill="${INK}"/>`;

const haloStroke = (d: string, hw: number, w: number, color = INK) =>
  `<path d="${d}" stroke="${HALO}" stroke-width="${hw}"/><path d="${d}" stroke="${color}" stroke-width="${w}"/>`;

const ARROW = haloFill("M4 3v10.8L6.9 11 9 15l1.6-.9-2.1-4h3.7Z");
const MOVE_CROSS = haloStroke(
  "M17 12.5v9M12.5 17h9M15.3 14.2L17 12.2l1.7 2M15.3 19.8L17 21.8l1.7-2M14.2 15.3L12.2 17l2 1.7M19.8 15.3L21.8 17l-2 1.7",
  2.6,
  1.3
);
const PEN_NIB =
  haloFill("M4 3l8.8 3.4 1.8 5.8-2.4 2.4-5.8-1.8Z") +
  `<path d="M4 3l5.4 5.4" stroke="${HALO}" stroke-width="1.1"/>` +
  `<circle cx="9.8" cy="9.8" r="1.35" fill="${HALO}"/>` +
  `<path d="M12.4 14.4l2-2 2.1 2.1-2 2Z" fill="${INK}" stroke="${HALO}" stroke-width="1.4"/>`;
const PEN_BADGE: Record<PenCursorVariant, string> = {
  default: "",
  add: haloStroke("M17.5 14.5v6M14.5 17.5h6", 2.8, 1.5, CANVAS_SELECT),
  remove: haloStroke("M14.5 17.5h6", 2.8, 1.5, CANVAS_CORAL),
  close: `<circle cx="17.5" cy="17.5" r="3" fill="${HALO}" stroke="${CANVAS_SELECT}" stroke-width="1.6"/>`
};
const BEND_CURVE =
  haloStroke("M11.5 20C13 14 19.5 14 21 20", 3, 1.5) +
  `<circle cx="16.25" cy="15.5" r="1.8" fill="${HALO}" stroke="${INK}" stroke-width="1.2"/>`;
const BUCKET_BODY =
  haloFill("M9 11.5L14.5 6 20 11.5 14.5 17Z") +
  haloStroke("M10.5 10C10.5 6.5 14.5 4.5 16.5 7.5", 2.2, 1.2) +
  `<path d="M8.5 12C6.2 13.8 5 16.2 5 18c0 1.4 1.2 2 2.2 1 .8-1 .6-3.2 1.3-7Z" fill="${CANVAS_SELECT}" stroke="${HALO}" stroke-width="1.3"/>`;

const cursorCache: Record<string, string> = {};

function encodeCursor(key: string, inner: string, hx: number, hy: number, fallback: string): string {
  return (
    cursorCache[key] ??
    (cursorCache[key] = `url("data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`
    )}") ${hx} ${hy}, ${fallback}`)
  );
}

export function vectorModeCursor(
  tool: VectorEditTool,
  penVariant: PenCursorVariant = "default"
): string {
  if (tool === "move") return encodeCursor("move", `${ARROW}${MOVE_CROSS}`, 5, 4, "default");
  if (tool === "bend") return encodeCursor("bend", `${ARROW}${BEND_CURVE}`, 5, 4, "default");
  if (tool === "bucket") return encodeCursor("bucket", BUCKET_BODY, 6, 24, "cell");
  return encodeCursor(`pen:${penVariant}`, `${PEN_NIB}${PEN_BADGE[penVariant]}`, 5, 4, "crosshair");
}
