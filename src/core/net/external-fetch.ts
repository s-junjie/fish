
export const EXTERNAL_FETCH_TIMEOUT_MS = 15_000;

export interface ExternalFetchInit {
  headers?: HeadersInit;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export async function externalFetch(url: string, init: ExternalFetchInit = {}): Promise<Response> {
  const timeoutMs = init.timeoutMs ?? EXTERNAL_FETCH_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException("The request timed out", "TimeoutError")),
    timeoutMs
  );
  const relay = () => controller.abort(init.signal?.reason);
  if (init.signal) {
    if (init.signal.aborted) relay();
    else init.signal.addEventListener("abort", relay, { once: true });
  }
  try {
    return await fetch(url, { headers: init.headers, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener("abort", relay);
  }
}

export function timeoutSignal(ms = EXTERNAL_FETCH_TIMEOUT_MS): AbortSignal {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException("The request timed out", "TimeoutError")),
    ms
  );
  (timer as unknown as { unref?: () => void }).unref?.();
  return controller.signal;
}

export function isAbortFailure(err: unknown): boolean {
  const name = (err as { name?: unknown } | null)?.name;
  return name === "AbortError" || name === "TimeoutError";
}

const SIGNED_QUERY_KEY =
  /^(x-amz-signature|x-amz-credential|x-amz-security-token|x-goog-signature|x-goog-credential|sig|signature|sas|token|access_token|id_token|auth|key|api_key|apikey|password|secret|policy|expires)$/i;

const PRIVATE_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".intranet", ".corp", ".home.arpa"];

const LOCAL_HOSTNAMES = new Set(["localhost", "ip6-localhost", "ip6-loopback"]);

function isPrivateIpv4(host: string): boolean {
  const parts = host.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return a >= 224;
}

function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (LOCAL_HOSTNAMES.has(host)) return true;
  if (host.includes(":")) {
    return host === "::1" || /^f[cd]/.test(host) || /^fe[89ab]/.test(host);
  }
  if (isPrivateIpv4(host)) return true;
  if (PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  return !host.includes(".");
}

export function publicProxyUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (isPrivateHostname(parsed.hostname)) return null;
  for (const key of parsed.searchParams.keys()) {
    if (SIGNED_QUERY_KEY.test(key)) return null;
  }
  return `https://wsrv.nl/?url=${encodeURIComponent(url)}`;
}
