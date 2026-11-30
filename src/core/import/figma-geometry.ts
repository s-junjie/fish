
import type { FigmaVectorPath } from "./figma-types";

export interface FigmaGeometry {
  d: string;
  fillRule?: "evenodd";
  mixedWinding: boolean;
}

export function figmaGeometry(paths: FigmaVectorPath[] | undefined): FigmaGeometry | undefined {
  const regions = (paths ?? []).filter((p) => p && typeof p.path === "string" && p.path);
  if (regions.length === 0) return undefined;
  const evenodd = regions.filter((p) => p.windingRule === "EVENODD").length;
  return {
    d: regions.map((p) => p.path).join(" "),
    ...(evenodd > 0 ? { fillRule: "evenodd" as const } : {}),
    mixedWinding: evenodd > 0 && evenodd < regions.length
  };
}
