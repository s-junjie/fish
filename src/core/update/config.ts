
declare const __FISH_UPDATE_MANIFEST_URL__: string;
declare const __FISH_UPDATE_PUBLIC_KEY__: string;

export const MANIFEST_URL_KEY = "fish:updateManifestUrl";
export const AUTO_CHECK_KEY = "fish:updateAutoCheck";
export const JUST_UPDATED_KEY = "fish:updateJustInstalled";

function builtInManifestUrl(): string {
  return typeof __FISH_UPDATE_MANIFEST_URL__ === "string" ? __FISH_UPDATE_MANIFEST_URL__ : "";
}

function builtInPublicKeyJson(): string {
  return typeof __FISH_UPDATE_PUBLIC_KEY__ === "string" ? __FISH_UPDATE_PUBLIC_KEY__ : "";
}

function readStorage(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, value);
  } catch {
  }
}

function readSessionStorage(key: string): string | null {
  try {
    return globalThis.sessionStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeSessionStorage(key: string, value: string | null): void {
  try {
    if (value === null) globalThis.sessionStorage?.removeItem(key);
    else globalThis.sessionStorage?.setItem(key, value);
  } catch {
  }
}

let cachedKey: { json: string; key: JsonWebKey | null } | null = null;

export function releasePublicKey(): JsonWebKey | null {
  const json = builtInPublicKeyJson();
  if (!json) return null;
  if (cachedKey?.json === json) return cachedKey.key;
  let key: JsonWebKey | null = null;
  try {
    const parsed = JSON.parse(json);
    if (parsed && typeof parsed === "object") key = parsed as JsonWebKey;
  } catch {
    key = null;
  }
  cachedKey = { json, key };
  return key;
}

export function manifestUrl(): string | null {
  const override = readStorage(MANIFEST_URL_KEY)?.trim();
  if (override) {
    try {
      if (/^https?:$/.test(new URL(override).protocol)) return override;
    } catch {
    }
  }
  const builtIn = builtInManifestUrl().trim();
  return builtIn || null;
}

export function isConfigured(): boolean {
  return manifestUrl() !== null && releasePublicKey() !== null;
}

export function autoCheckEnabled(): boolean {
  return readStorage(AUTO_CHECK_KEY) !== "off";
}

export function setAutoCheckEnabled(on: boolean): void {
  writeStorage(AUTO_CHECK_KEY, on ? null : "off");
}

export function consumeJustUpdated(): string | null {
  const sessionValue = readSessionStorage(JUST_UPDATED_KEY);
  const legacyValue = readStorage(JUST_UPDATED_KEY);
  if (sessionValue) writeSessionStorage(JUST_UPDATED_KEY, null);
  if (legacyValue) writeStorage(JUST_UPDATED_KEY, null);
  return sessionValue ?? legacyValue;
}

export function rememberJustUpdated(version: string): void {
  writeSessionStorage(JUST_UPDATED_KEY, version);
}

export function canVerify(): boolean {
  return typeof globalThis.crypto?.subtle?.importKey === "function";
}

export function isOpaqueOrigin(): boolean {
  try {
    if (typeof location !== "undefined" && location.protocol === "file:") return true;
    const origin =
      typeof self !== "undefined" && typeof self.origin === "string"
        ? self.origin
        : typeof location !== "undefined"
          ? location.origin
          : "null";
    return origin === "null";
  } catch {
    return true;
  }
}

export function isEmbedded(): boolean {
  try {
    return typeof self !== "undefined" && typeof top !== "undefined" && self !== top;
  } catch {
    return true;
  }
}