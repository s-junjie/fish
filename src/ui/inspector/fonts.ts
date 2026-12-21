import { cssFamilyName, isGenericFamily } from "../../core/font-stack";

export interface FontOption {
  id: string;
  label: string;
  isLocal: boolean;
  group: "local" | "web";
}

const SORTER = new Intl.Collator(undefined, { sensitivity: "base" });

export const PRESET_FONTS: FontOption[] = [
  { id: "Inter", label: "Inter", isLocal: false, group: "local" },
  { id: "Roboto", label: "Roboto", isLocal: false, group: "local" },
  { id: "system-ui", label: "System UI", isLocal: false, group: "local" },
  { id: "Helvetica Neue", label: "Helvetica", isLocal: false, group: "local" },
  { id: "Arial", label: "Arial", isLocal: false, group: "local" },
  { id: "Georgia", label: "Georgia", isLocal: false, group: "local" },
  { id: "Times New Roman", label: "Times New Roman", isLocal: false, group: "local" },
  { id: "Courier New", label: "Courier New", isLocal: false, group: "local" },
  { id: "Menlo", label: "Menlo", isLocal: false, group: "local" }
];

export function firstFamily(value: string): string {
  const raw = (value || "").split(",")[0].trim();
  return raw.replace(/^(["'])(.*)\1$/, "$2");
}

export function localFamilyOption(family: string): FontOption {
  return { id: cssFamilyName(family), label: family, isLocal: true, group: "local" };
}

export function buildFontOptions(
  current: string,
  localFamilies: string[] | null,
  webFamilies?: readonly string[] | null
): FontOption[] {
  const installed =
    localFamilies && localFamilies.length > 0
      ? new Set(localFamilies.map((family) => firstFamily(family).toLowerCase()))
      : null;

  const served = new Set((webFamilies ?? []).map((family) => family.toLowerCase()));

  const byFirst = new Map<string, FontOption>();
  for (const preset of PRESET_FONTS) {
    const name = firstFamily(preset.id);
    const lower = name.toLowerCase();
    const offline = installed && !isGenericFamily(lower) && !installed.has(lower);
    if (offline && served.size === 0) continue;
    if (offline && !served.has(lower)) continue;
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
    byFirst.set(currentFirst, { id: current, label: currentFirst, isLocal: false, group: "local" });
  }
  if (!webFamilies || webFamilies.length === 0) {
    return [...byFirst.values()].sort((a, b) => SORTER.compare(a.label, b.label));
  }

  const seen = new Set<string>();
  const push = (option: FontOption) => {
    if (seen.has(option.label)) return;
    seen.add(option.label);
    ordered.push(option);
  };
  const ordered: FontOption[] = [];

  const ownedHere = (option: FontOption) => {
    const lower = firstFamily(option.id).toLowerCase();
    if (installed?.has(lower) || isGenericFamily(lower)) return true;
    return !served.has(lower);
  };

  for (const preset of PRESET_FONTS) {
    const found = byFirst.get(firstFamily(preset.id));
    if (found && ownedHere(found)) push(found);
  }
  const local = [...byFirst.values()]
    .filter((option) => option.group === "local" && !seen.has(option.label) && ownedHere(option))
    .sort((a, b) => SORTER.compare(a.label, b.label));
  local.forEach(push);
  for (const family of webFamilies) {
    push({ id: cssFamilyName(family), label: family, isLocal: false, group: "web" });
  }
  return ordered;
}

export function isCurrentFontOption(option: FontOption, current: string): boolean {
  if (option.id === current || option.label === current) return true;
  const first = firstFamily(current);
  return first !== "" && firstFamily(option.id) === first;
}

export function currentLabel(options: FontOption[], current: string): string {
  const match = options.find((o) => isCurrentFontOption(o, current));
  return match ? match.label : firstFamily(current) || current;
}
