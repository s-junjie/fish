import type { Paint } from "../dsl/types";

type ImagePaint = Extract<Paint, { type: "image" }>;

export interface FocalPointLike {
  x: number;
  y: number;
}

export interface FocalAnchor {
  x: 0 | 0.5 | 1;
  y: 0 | 0.5 | 1;
}

export function focalAnchor(fp: FocalPointLike | undefined): FocalAnchor {
  const axis = (v: number | undefined): 0 | 0.5 | 1 =>
    v === undefined ? 0.5 : v < 0.34 ? 0 : v > 0.66 ? 1 : 0.5;
  return { x: axis(fp?.x), y: axis(fp?.y) };
}

export function imagePreserveAspectRatio(img: Pick<ImagePaint, "fit" | "focalPoint">): string {
  if (img.fit === "fill") return "none";
  const anchor = focalAnchor(img.focalPoint);
  const x = anchor.x === 0 ? "xMin" : anchor.x === 1 ? "xMax" : "xMid";
  const y = anchor.y === 0 ? "YMin" : anchor.y === 1 ? "YMax" : "YMid";
  return `${x}${y} ${img.fit === "contain" ? "meet" : "slice"}`;
}
