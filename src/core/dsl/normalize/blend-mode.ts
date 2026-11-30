import type { BlendMode } from "../types";
import { BLEND_MODES } from "../schema-enums";
import { canonicalKey, isPlainObject, NormalizationRepair, RepairKind } from "./shared";

const CANONICAL_BLEND_MODES: ReadonlySet<string> = new Set(BLEND_MODES);

export const BLEND_MODE_ALIASES: Record<string, BlendMode> = {
  "source-over": "normal",
  passthrough: "normal",
  "pass-through": "normal",
  "multiply-blend": "multiply",
  "linear-burn": "color-burn",
  "linear-dodge": "plus-lighter"
};

const BLEND_KEYS: readonly string[] = ["blendMode", "blend", "mix-blend-mode"];

export interface BlendModeReading {
  mode?: BlendMode;
  refused?: string;
}

export function reportRefusedBlendMode(
  reading: BlendModeReading,
  kind: RepairKind,
  path: string,
  repairs: NormalizationRepair[]
): void {
  if (!reading.refused) return;
  repairs.push({
    kind,
    path,
    message: `blendMode "${reading.refused}" is unsupported`
  });
}

export function readBlendMode(raw: unknown): BlendModeReading {
  if (!isPlainObject(raw)) return {};
  for (const key of BLEND_KEYS) {
    const value = raw[key];
    if (value === undefined || value === null) continue;
    if (typeof value === "string") {
      const written = canonicalKey(value);
      if (CANONICAL_BLEND_MODES.has(written)) return { mode: written as BlendMode };
      const alias = BLEND_MODE_ALIASES[written];
      if (alias) return { mode: alias };
    }
    const refused = String(value).trim();
    if (refused) return { refused };
  }
  return {};
}
