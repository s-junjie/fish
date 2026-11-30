import {
  REGISTRY_CANONICAL_KEYS,
  REGISTRY_CSS_KEY_MAP,
  REGISTRY_INPUT_ONLY_KEYS
} from "./property-registry";
import { FLAT_STYLE_KEYS } from "./css-spelling";

export const INPUT_ONLY_KEYS: ReadonlySet<string> = REGISTRY_INPUT_ONLY_KEYS;

const GENERATED_KEYS = [
  "overflow", "overflow-x", "overflow-y", "scroll-x", "scroll-y",
  "min-width", "max-width", "min-height", "max-height", "visibility",
  "border-radius", "box-shadow", "rotate", "scale", "transform", ...Object.values(FLAT_STYLE_KEYS)
];

export const WRITTEN_ELEMENT_KEYS: ReadonlySet<string> = new Set(
  [...REGISTRY_CANONICAL_KEYS]
    .filter((key) => !INPUT_ONLY_KEYS.has(key))
    .map((key) => REGISTRY_CSS_KEY_MAP[key] ?? key)
    .filter((key) => key !== "(flattened)")
    .concat(GENERATED_KEYS)
);

export function isWrittenKey(key: string): boolean {
  return WRITTEN_ELEMENT_KEYS.has(key);
}

export function writtenKeyOf(key: string): string | null {
  if (isWrittenKey(key)) return key;
  const renamed = REGISTRY_CSS_KEY_MAP[key];
  if (renamed && renamed !== "(flattened)" && isWrittenKey(renamed)) return renamed;
  const twin = key.includes("-")
    ? key.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
    : key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  return isWrittenKey(twin) ? twin : null;
}
