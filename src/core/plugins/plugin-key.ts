declare const __FISH_PLUGIN_PUBLIC_KEY__: string;

export function pluginPublicKey(): JsonWebKey | null {
  const raw = typeof __FISH_PLUGIN_PUBLIC_KEY__ === "string" ? __FISH_PLUGIN_PUBLIC_KEY__ : "";
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as JsonWebKey;
    return parsed?.kty === "EC" && parsed?.crv === "P-256" ? parsed : null;
  } catch {
    return null;
  }
}
