import type { EdgeFinish, TearInput, EdgeProfile } from "../../dsl/types";

export interface EdgeSample {
  t: number;
  base: (x: number) => number;
  away: number;
  outer: boolean;
}

export interface EdgeSpec extends TearInput {
  profile: EdgeProfile;
  roughness: number;
  fiber: number;
}

export interface EdgeRuns {
  t: number[];
  offset: number[];
}

export interface EdgeEnv {
  fibre: (x: number) => number;
  away: number;
  maxAmp: number;
  offsetOf(spec: EdgeSpec, t: number): number;
}

export interface EdgePlyRuns {
  s1: number[];
  s2: number[];
  s3: number[];
}

export interface EdgeProfileShape {
  offset(spec: EdgeSpec, s: EdgeSample): number;
  amplitude(spec: EdgeSpec): number;
  plies?(spec: EdgeSpec, runs: EdgeRuns, env: EdgeEnv): EdgePlyRuns;
  tension?: number;
  finish: EdgeFinish;
}
