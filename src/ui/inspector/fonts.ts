import { cssFamilyName, isGenericFamily } from "../../core/font-stack";

export interface FontOption {
  id: string;
  label: string;
  isLocal: boolean;
}

const SORTER = new Intl.Collator(undefined, { sensitivity: "base" });

export const PRESET_FONTS: FontOption[] = [
  { id: "Inter", label: "Inter", isLocal: false },
  { id: "Roboto", label: "Roboto", isLocal: false },
  { id: "system-ui", label: "System UI", isLocal: false },
  { id: "Helvetica Neue", label: "Helvetica", isLocal: false },
  { id: "Arial", label: "Arial", isLocal: false },
  { id: "Georgia", label: "Georgia", isLocal: false },
  { id: "Times New Roman", label: "Times New Roman", isLocal: false },
  { id: "Courier New", label: "Courier New", isLocal: false },
  { id: "Menlo", label: "Menlo", isLocal: false }
];

export function firstFamily(value: string): string {
  const raw = (value || "").split(",")[0].trim();
  return raw.replace(/^(["'])(.*)\1$/, "$2");
}

export function localFamilyOption(family: string): FontOption {
  return { id: cssFamilyName(family), label: family, isLocal: true };
}

export function buildFontOptions(current: string, localFamilies: string[] | null): FontOption[] {
  const installed =
    localFamilies && localFamilies.length > 0
      ? new Set(localFamilies.map((family) => firstFamily(family).toLowerCase()))
      : null;

  const byFirst = new Map<string, FontOption>();
  for (const preset of PRESET_FONTS) {
    const name = firstFamily(preset.id);
    const lower = name.toLowerCase();
    if (installed && !isGenericFamily(lower) && !installed.has(lower)) continue;
    byFirst.set(name, preset);
  }
  if (localFamilies) {
    for (const fam of localFamilies) {
      const key = firstFamily(fam);
      if (!byFirst.has(key)) byFirst.set(key, localFamilyOption(fam));
    }
  }
  const currentFirst = firstFamily(current);
  if (currentFirst && !byFirst.has(currentFirst)) {
    byFirst.set(currentFirst, { id: current, label: currentFirst, isLocal: false });
  }
  return [...byFirst.values()].sort((a, b) => SORTER.compare(a.label, b.label));
}

export function currentLabel(options: FontOption[], current: string): string {
  const currentFirst = firstFamily(current);
  const match = options.find((o) => {
    if (o.id === current) return true;
    if (o.label === current) return true;
    return currentFirst !== "" && firstFamily(o.id) === currentFirst;
  });
  return match ? match.label : currentFirst || current;
}
