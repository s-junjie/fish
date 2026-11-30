const STORAGE_KEY = "fish.pixabay.api-key";

export function readApiKey(): string {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

export function saveApiKey(value: string): void {
  const clean = value.trim();
  try {
    if (clean) globalThis.localStorage?.setItem(STORAGE_KEY, clean);
    else globalThis.localStorage?.removeItem(STORAGE_KEY);
  } catch {
  }
}

export function clearApiKey(): void {
  try {
    globalThis.localStorage?.removeItem(STORAGE_KEY);
  } catch {
  }
}
