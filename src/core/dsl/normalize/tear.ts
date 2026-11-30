import { EdgeInsets, EdgeProfile, EdgeSide, TearEffect, TearForm } from "../types";
import { EDGE_SIDES, EDGE_PROFILES, TEAR_FORMS } from "../schema-enums";
import { EDGE_DEFAULT } from "../../geometry/edge";
import { edgeScaleOf, profileDefaults } from "../../geometry/edge-profiles";
import { asBoolean, asNumber } from "./shared";

export function normalizeTear(raw: unknown): TearEffect | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const form = parseForm(r);
  const loop = form === "hole" || form === "scrap";

  const sideRaw = r.side;
  const side =
    typeof sideRaw === "string" && EDGE_SIDES.includes(sideRaw as EdgeSide) ? (sideRaw as EdgeSide) : undefined;
  if (!loop && side === undefined) return undefined;

  const profile =
    typeof r.profile === "string" && EDGE_PROFILES.includes(r.profile as EdgeProfile)
      ? (r.profile as EdgeProfile)
      : "torn";
  const defaults = profileDefaults(profile);

  const scaleNum = asNumber(r.scale);
  const roughnessNum = asNumber(r.roughness);
  const fiberNum = asNumber(r.fiber);
  const seedNum = asNumber(r.seed);
  const at = parseAt(r.at);
  const scale = scaleNum === undefined ? EDGE_DEFAULT.scale : edgeScaleOf(scaleNum);
  const seed = seedNum === undefined ? 1 : Math.round(seedNum);
  const enabled = asBoolean(r.enabled) ?? true;

  const sideField = side === undefined ? {} : { side };
  const atField = at === undefined ? {} : { at };
  const inset = parseInset(r.inset);
  const insetField = inset === undefined ? {} : { inset };
  const formField = form === undefined || form === "edge" ? {} : { form };

  switch (profile) {
    case "scallop":
    case "zigzag":
      return {
        type: "tear",
        profile,
        ...sideField,
        scale,
        seed,
        ...atField,
        ...insetField,
        ...formField,
        enabled
      };
    default:
      return {
        type: "tear",
        profile,
        ...sideField,
        scale,
        roughness: clamp(roughnessNum ?? defaults.roughness, 0, 1),
        fiber: clamp(fiberNum ?? defaults.fiber, 0, 1),
        seed,
        ...atField,
        ...insetField,
        ...formField,
        enabled
      };
  }
}

export function tearWithProfile(ef: TearEffect, profile: EdgeProfile): TearEffect {
  const defaults = profileDefaults(profile);
  const shared = {
    type: "tear" as const,
    scale: ef.scale,
    seed: ef.seed,
    ...(ef.side !== undefined ? { side: ef.side } : {}),
    ...(ef.at !== undefined ? { at: ef.at } : {}),
    ...(ef.form !== undefined ? { form: ef.form } : {}),
    ...(ef.inset !== undefined ? { inset: ef.inset } : {}),
    ...(ef.enabled !== undefined ? { enabled: ef.enabled } : {}),
    ...(ef.tokenId !== undefined ? { tokenId: ef.tokenId } : {}),
    ...(ef.tokenBindings !== undefined ? { tokenBindings: ef.tokenBindings } : {})
  };
  switch (profile) {
    case "scallop":
    case "zigzag":
      return { ...shared, profile };
    default:
      return {
        ...shared,
        profile,
        roughness: defaults.roughness,
        fiber: defaults.fiber
      };
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function parseInset(raw: unknown): number | EdgeInsets | undefined {
  if (Array.isArray(raw)) {
    if (raw.length !== 4) return undefined;
    const nums = raw.map((v) => asNumber(v));
    if (nums.some((v) => v === undefined)) return undefined;
    return (nums as number[]).map((v) => clamp(v, 0, 100)) as EdgeInsets;
  }
  const one = asNumber(raw);
  return one === undefined ? undefined : clamp(one, 0, 100);
}

function parseForm(r: Record<string, unknown>): TearForm | undefined {
  return typeof r.form === "string" && TEAR_FORMS.includes(r.form as TearForm)
    ? (r.form as TearForm)
    : undefined;
}

function parseAt(raw: unknown): number | [number, number] | undefined {
  if (Array.isArray(raw)) {
    if (raw.length !== 2) return undefined;
    const a = asNumber(raw[0]);
    const b = asNumber(raw[1]);
    if (a === undefined || b === undefined) return undefined;
    return [clamp(a, 0, 1), clamp(b, 0, 1)];
  }
  const one = asNumber(raw);
  return one === undefined ? undefined : clamp(one, 0, 1);
}
