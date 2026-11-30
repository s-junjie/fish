import type { TearInput, EdgeProfile } from "../../dsl/types";
import type { EdgeProfileShape, EdgeSpec } from "./types";
import { clamp } from "./noise";
import { tornProfile } from "./torn";
import { scallopProfile, zigzagProfile } from "./periodic";

export const EDGE_PROFILE_SHAPES: Record<EdgeProfile, EdgeProfileShape> = {
  torn: tornProfile,
  scallop: scallopProfile,
  zigzag: zigzagProfile
};

export const EDGE_SCALE_FLOOR = 16;
export const EDGE_SCALE_CEILING = 900;

export function edgeScaleOf(scale: number): number {
  return scale <= 0 ? 0 : Math.min(EDGE_SCALE_CEILING, Math.max(EDGE_SCALE_FLOOR, scale));
}

export const EDGE_SAMPLE_MIN = 3.0;
export const EDGE_SAMPLE_MAX = 4.5;

export function edgeStepOf(scale: number): number {
  return clamp(scale / 38, EDGE_SAMPLE_MIN, EDGE_SAMPLE_MAX);
}

export function profileDefaults(profile: EdgeProfile): Pick<EdgeSpec, "roughness" | "fiber"> {
  switch (profile) {
    case "scallop":
    case "zigzag":
      return { roughness: 0, fiber: 0 };
    default:
      return { roughness: 0.6, fiber: 0 };
  }
}

export function edgeProfileShape(profile: EdgeProfile): EdgeProfileShape {
  return EDGE_PROFILE_SHAPES[profile] ?? EDGE_PROFILE_SHAPES.torn;
}

export function resolveEdge(input: TearInput): EdgeSpec {
  const profile = input.profile ?? "torn";
  const defaults = profileDefaults(profile);
  return {
    ...input,
    profile,
    scale: edgeScaleOf(input.scale),
    roughness: input.roughness ?? defaults.roughness,
    fiber: input.fiber ?? defaults.fiber
  };
}
