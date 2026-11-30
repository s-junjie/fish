import type { ThumbnailArt } from "./thumbnail-svg";
import {
  WORDMARK_CELL,
  WORDMARK_CLOSE,
  WORDMARK_LETTERS,
  WORDMARK_OPEN,
  WORDMARK_UNITS
} from "./fish-wordmark";

const PAPER = "#101010";
const INK = "#ECF3F8";
const BRAND = "#E8A33D";
const INK_MUTED = "#666C70";

const WIDTH = 1600;
const HEIGHT = 1000;

const WORDMARK_WIDTH = 740;
const WORDMARK_CENTRE_Y = 470;
const CAPTION_Y = WORDMARK_CENTRE_Y + 170;

export function buildDefaultCover(): ThumbnailArt {
  const k = WORDMARK_WIDTH / WORDMARK_UNITS.width;
  const originX = WIDTH / 2 - (WORDMARK_UNITS.width / 2) * k;
  const originY = WORDMARK_CENTRE_Y - (WORDMARK_UNITS.height / 2) * k;
  const box = (x: number, y: number, size: number, rx: number, fill: string) =>
    `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${rx}" fill="${fill}" />`;

  return {
    svg:
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="xMidYMid meet" style="display:block;width:100%;height:100%">` +
      `<rect width="${WIDTH}" height="${HEIGHT}" fill="${PAPER}" />` +
      `<g transform="translate(${originX} ${originY}) scale(${k})">` +
      `<path d="${WORDMARK_LETTERS}" fill="${INK}" />` +
      `<path d="${WORDMARK_OPEN}" fill="${BRAND}" />` +
      `<path d="${WORDMARK_CLOSE}" fill="${BRAND}" />` +
      box(WORDMARK_CELL.x, WORDMARK_CELL.y, WORDMARK_CELL.size, WORDMARK_CELL.rx, BRAND) +
      `</g>` +
      `<text x="${WIDTH / 2}" y="${CAPTION_Y}" text-anchor="middle" fill="${INK_MUTED}" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="26" letter-spacing="9">SINGLE-FILE DESIGN DOCUMENT</text>` +
      `</svg>`,
    width: WIDTH,
    height: HEIGHT,
    background: PAPER
  };
}
