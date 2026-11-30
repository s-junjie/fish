import type { EdgeProfileShape, EdgeSample, EdgeSpec } from "./types";
import { clamp } from "./noise";


const DEPTH = 0.22;

function amp(spec: EdgeSpec): number {
  return clamp(spec.scale, 0, 900) * DEPTH;
}

function phase(spec: EdgeSpec, t: number): number {
  const pitch = Math.max(4, clamp(spec.scale, 0, 900));
  return (t / pitch) % 1;
}

export const scallopProfile: EdgeProfileShape = {
  offset: (spec: EdgeSpec, s: EdgeSample) => Math.sin(phase(spec, s.t) * Math.PI * 2) * amp(spec),
  amplitude: amp,
  finish: "none"
};

export const zigzagProfile: EdgeProfileShape = {
  offset: (spec: EdgeSpec, s: EdgeSample) => (4 * Math.abs(phase(spec, s.t) - 0.5) - 1) * amp(spec),
  amplitude: amp,
  tension: 0,
  finish: "none"
};
