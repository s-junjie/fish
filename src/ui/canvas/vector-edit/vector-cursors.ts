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

function encodeCursor(inner: string, hx: number, hy: number, fallback: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 24 24" fill="none">${inner}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hx} ${hy}, ${fallback}`;
}

const ARROW_SHADOW =
  `<path d="M 4 3 L 4 13.8 L 6.9 11 L 9 15 L 10.6 14.1 L 8.5 10.1 L 12.2 10.1 Z" fill="${INK}" stroke="${HALO}" stroke-width="2" stroke-linejoin="round"/>`;
const ARROW_CORE =
  `<path d="M 4 3 L 4 13.8 L 6.9 11 L 9 15 L 10.6 14.1 L 8.5 10.1 L 12.2 10.1 Z" fill="${INK}"/>`;

const MOVE_CROSS =
  `<path d="M 17 12.5 L 17 21.5 M 12.5 17 L 21.5 17 M 15.3 14.2 L 17 12.2 L 18.7 14.2 M 15.3 19.8 L 17 21.8 L 18.7 19.8 M 14.2 15.3 L 12.2 17 L 14.2 18.7 M 19.8 15.3 L 21.8 17 L 19.8 18.7" stroke="${HALO}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>` +
  `<path d="M 17 12.5 L 17 21.5 M 12.5 17 L 21.5 17 M 15.3 14.2 L 17 12.2 L 18.7 14.2 M 15.3 19.8 L 17 21.8 L 18.7 19.8 M 14.2 15.3 L 12.2 17 L 14.2 18.7 M 19.8 15.3 L 21.8 17 L 19.8 18.7" stroke="${INK}" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>`;

const PEN_NIB =
  `<path d="M 4 3 L 12.8 6.4 L 14.6 12.2 L 12.2 14.6 L 6.4 12.8 Z" fill="${INK}" stroke="${HALO}" stroke-width="2" stroke-linejoin="round"/>` +
  `<path d="M 4 3 L 12.8 6.4 L 14.6 12.2 L 12.2 14.6 L 6.4 12.8 Z" fill="${INK}"/>` +
  `<path d="M 4 3 L 9.4 8.4" stroke="${HALO}" stroke-width="1.1" stroke-linecap="round"/>` +
  `<circle cx="9.8" cy="9.8" r="1.35" fill="${HALO}"/>` +
  `<path d="M 12.4 14.4 L 14.4 12.4 L 16.5 14.5 L 14.5 16.5 Z" fill="${INK}" stroke="${HALO}" stroke-width="1.4" stroke-linejoin="round"/>`;

const PEN_BADGE: Record<PenCursorVariant, string> = {
  default: "",
  add:
    `<path d="M 17.5 14.5 L 17.5 20.5 M 14.5 17.5 L 20.5 17.5" stroke="${HALO}" stroke-width="2.8" stroke-linecap="round"/>` +
    `<path d="M 17.5 14.5 L 17.5 20.5 M 14.5 17.5 L 20.5 17.5" stroke="${CANVAS_SELECT}" stroke-width="1.5" stroke-linecap="round"/>`,
  remove:
    `<path d="M 14.5 17.5 L 20.5 17.5" stroke="${HALO}" stroke-width="2.8" stroke-linecap="round"/>` +
    `<path d="M 14.5 17.5 L 20.5 17.5" stroke="${CANVAS_CORAL}" stroke-width="1.5" stroke-linecap="round"/>`,
  close:
    `<circle cx="17.5" cy="17.5" r="3" fill="${HALO}" stroke="${CANVAS_SELECT}" stroke-width="1.6"/>`
};

const BEND_CURVE =
  `<path d="M 11.5 20 C 13 14, 19.5 14, 21 20" stroke="${HALO}" stroke-width="3" stroke-linecap="round"/>` +
  `<path d="M 11.5 20 C 13 14, 19.5 14, 21 20" stroke="${INK}" stroke-width="1.5" stroke-linecap="round"/>` +
  `<circle cx="16.25" cy="15.5" r="1.8" fill="${HALO}" stroke="${INK}" stroke-width="1.2"/>`;

const BUCKET_BODY =
  `<path d="M 9 11.5 L 14.5 6 L 20 11.5 L 14.5 17 Z" fill="${INK}" stroke="${HALO}" stroke-width="2" stroke-linejoin="round"/>` +
  `<path d="M 9 11.5 L 14.5 6 L 20 11.5 L 14.5 17 Z" fill="${INK}"/>` +
  `<path d="M 10.5 10 C 10.5 6.5, 14.5 4.5, 16.5 7.5" stroke="${HALO}" stroke-width="2.2" stroke-linecap="round"/>` +
  `<path d="M 10.5 10 C 10.5 6.5, 14.5 4.5, 16.5 7.5" stroke="${INK}" stroke-width="1.2" stroke-linecap="round"/>` +
  `<path d="M 8.5 12 C 6.2 13.8, 5 16.2, 5 18 C 5 19.4, 6.2 20, 7.2 19 C 8 18, 7.8 15.8, 8.5 12 Z" fill="${CANVAS_SELECT}" stroke="${HALO}" stroke-width="1.3"/>`;

const CURSOR_MOVE = encodeCursor(`${ARROW_SHADOW}${ARROW_CORE}${MOVE_CROSS}`, 5, 4, "default");
const CURSOR_BEND = encodeCursor(`${ARROW_SHADOW}${ARROW_CORE}${BEND_CURVE}`, 5, 4, "default");
const CURSOR_BUCKET = encodeCursor(BUCKET_BODY, 6, 24, "cell");
const CURSOR_PEN: Record<PenCursorVariant, string> = {
  default: encodeCursor(PEN_NIB, 5, 4, "crosshair"),
  add: encodeCursor(`${PEN_NIB}${PEN_BADGE.add}`, 5, 4, "crosshair"),
  remove: encodeCursor(`${PEN_NIB}${PEN_BADGE.remove}`, 5, 4, "crosshair"),
  close: encodeCursor(`${PEN_NIB}${PEN_BADGE.close}`, 5, 4, "crosshair")
};

export function vectorModeCursor(
  tool: VectorEditTool,
  penVariant: PenCursorVariant = "default"
): string {
  switch (tool) {
    case "move":
      return CURSOR_MOVE;
    case "bend":
      return CURSOR_BEND;
    case "bucket":
      return CURSOR_BUCKET;
    case "pen":
    default:
      return CURSOR_PEN[penVariant];
  }
}
