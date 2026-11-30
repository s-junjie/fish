import type { EdgeInsets, TearInput } from "../dsl/types";
import type { EdgeGeometry } from "./edge";
import { edgeProfileShape, edgeScaleOf, edgeStepOf, resolveEdge } from "./edge-profiles";
import type { EdgeEnv, EdgeRuns, EdgeSpec } from "./edge-profiles/types";
import { clamp, lattice } from "./edge-profiles/noise";
import { bandD, boxD, curveD, type Point } from "./edge-path";


const MAX_SAMPLES = 720;

export function holeInsetsOf(edge: TearInput, w: number, h: number): EdgeInsets {
  const spec = resolveEdge(edge);
  const amp = edgeProfileShape(spec.profile).amplitude(spec);
  const short = Math.min(Math.max(1, w), Math.max(1, h));
  const reachPct = ((amp * 1.7) / Math.max(1, short / 2)) * 100;
  const auto = Math.round(clamp(Math.max(reachPct, 32), 0, 100));
  const raw = spec.inset;
  const one = typeof raw === "number" ? raw : auto;
  const m = Array.isArray(raw) ? raw : [one, one, one, one];
  return [clamp(m[0], 0, 100), clamp(m[1], 0, 100), clamp(m[2], 0, 100), clamp(m[3], 0, 100)];
}

export function holeGeometry(w: number, h: number, edge: TearInput, ox = 0, oy = 0): EdgeGeometry {
  const spec = resolveEdge(edge);
  const shape = edgeProfileShape(spec.profile);

  const width = Math.max(1, w);
  const height = Math.max(1, h);
  const s = edgeScaleOf(spec.scale);
  const step = edgeStepOf(s);
  const amp = shape.amplitude(spec);
  const base = lattice(spec.seed);
  const fibre = lattice(spec.seed * 7919 + 13);

  const [topPct, rightPct, bottomPct, leftPct] = holeInsetsOf(edge, width, height);
  const x0 = ox + (leftPct / 100) * (width / 2);
  const y0 = oy + (topPct / 100) * (height / 2);
  const x1 = ox + width - (rightPct / 100) * (width / 2);
  const y1 = oy + height - (bottomPct / 100) * (height / 2);
  const hw = Math.max(2, x1 - x0);
  const hh = Math.max(2, y1 - y0);
  const P = 2 * (hw + hh);

  const u0 = hw / 2;

  const walk = (u: number): { x: number; y: number; nx: number; ny: number } => {
    let d = ((u % P) + P) % P;
    if (d < hw) return { x: x0 + d, y: y0, nx: 0, ny: -1 };
    d -= hw;
    if (d < hh) return { x: x1, y: y0 + d, nx: 1, ny: 0 };
    d -= hh;
    if (d < hw) return { x: x1 - d, y: y1, nx: 0, ny: 1 };
    d -= hw;
    return { x: x0, y: y1 - d, nx: -1, ny: 0 };
  };

  const away = spec.form === "scrap" ? -1 : 1;
  const dir = -away;

  const offsetAt = (which: EdgeSpec, u: number): number => {
    if (amp === 0) return 0;
    const m = ((u % P) + P) % P;
    const t = Math.min(m, P - m);
    return shape.offset(which, { t, base, away, outer: false });
  };

  const count = Math.round(clamp(P / step, 16, MAX_SAMPLES));
  const du = P / count;
  const inside = (p: Point): Point => ({
    x: clamp(p.x, ox + 0.5, ox + width - 0.5),
    y: clamp(p.y, oy + 0.5, oy + height - 0.5)
  });
  const runs: EdgeRuns = { t: [], offset: [] };
  for (let i = 0; i < count; i++) {
    runs.t.push(i * du);
    runs.offset.push(offsetAt(spec, i * du));
  }

  const pointAt = (i: number, extra = 0): Point => {
    const q = walk(u0 + i * du);
    const o = runs.offset[i] + extra;
    return inside({ x: q.x + q.nx * dir * o, y: q.y + q.ny * dir * o });
  };

  const seam = runs.t.map((_, i) => pointAt(i));

  const env: EdgeEnv = { fibre, away, maxAmp: amp, offsetOf: offsetAt };
  const plyRuns = shape.plies ? shape.plies(spec, runs, env) : null;
  const hasFibre = plyRuns !== null && spec.fiber > 0;

  const stepRun = (widths: number[] | null, extra = 0): Point[] => {
    const out: Point[] = [];
    for (let i = 0; i < count; i++) out.push(pointAt(i, (widths ? widths[i] : 0) + extra));
    return out;
  };
  const close = (ps: Point[]): Point[] => [...ps, ps[0]];

  const seamRun = close(seam);
  const contour = `${curveD(seamRun, shape.tension ?? 1 / 10)} Z`;

  const box = boxD(ox, oy, width, height);

  return {
    region: spec.form === "scrap" ? contour : `${box} ${contour}`,
    curve: contour,
    fringe: hasFibre ? bandD(close(stepRun(null, -0.45)), close(stepRun(plyRuns!.s1))) : "",
    ply: hasFibre ? bandD(close(stepRun(null, -0.45)), close(stepRun(plyRuns!.s2))) : "",
    veil: hasFibre ? bandD(close(stepRun(null, -0.45)), close(stepRun(plyRuns!.s3))) : "",
    points: seam,
    finish: shape.finish
  };
}
