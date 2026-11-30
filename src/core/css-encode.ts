import { resolveDynamicLineHeight } from "./compile";
import type { LineHeight } from "./dsl/types";


const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

export function cssBlurFilter(blur: number): string {
  return `blur(${Math.max(0, blur) / 2}px)`;
}

export function cssLineHeight(fontSize: number, lineHeight?: LineHeight): string {
  if (typeof lineHeight === "string") return lineHeight;
  if (typeof lineHeight === "number") return String(round6(lineHeight));
  return String(round6(resolveDynamicLineHeight(fontSize) / fontSize));
}
