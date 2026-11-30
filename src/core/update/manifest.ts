
export const RELEASE_APP_ID = "fish";

export interface ReleasePayload {
  app: string;
  version: string;
  url: string;
  sha256: string;
}

interface SignedEnvelope {
  payload: string;
  sig: string;
}

export class UpdateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UpdateError";
  }
}

function isHex256(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/i.test(value);
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return /^https?:$/.test(new URL(value).protocol);
  } catch {
    return false;
  }
}

export function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

export function isNewer(remote: string, local: string): boolean {
  return compareVersions(remote, local) > 0;
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function toHex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = "";
  for (const byte of view) out += byte.toString(16).padStart(2, "0");
  return out;
}

export async function sha256Hex(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new UpdateError("this browser cannot verify downloads (no WebCrypto)");
  const source = bytes instanceof Uint8Array ? Uint8Array.from(bytes) : new Uint8Array(bytes);
  return toHex(await subtle.digest("SHA-256", source));
}

export async function verifyDigest(
  bytes: ArrayBuffer | Uint8Array,
  expected: string
): Promise<void> {
  const actual = await sha256Hex(bytes);
  if (actual !== expected.toLowerCase()) {
    throw new UpdateError("the downloaded shell does not match the release hash — refusing it");
  }
}

export async function verifyEnvelope(text: string, publicKey: JsonWebKey): Promise<ReleasePayload> {
  let envelope: SignedEnvelope;
  try {
    envelope = JSON.parse(text) as SignedEnvelope;
  } catch {
    throw new UpdateError("the release manifest is not valid JSON");
  }
  if (typeof envelope?.payload !== "string" || typeof envelope?.sig !== "string") {
    throw new UpdateError("the release manifest is malformed");
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new UpdateError("this browser cannot verify the manifest (no WebCrypto)");
  let key: CryptoKey;
  try {
    key = await subtle.importKey("jwk", publicKey, { name: "ECDSA", namedCurve: "P-256" }, false, [
      "verify"
    ]);
  } catch {
    throw new UpdateError("the built-in release key is not a usable P-256 JWK");
  }
  const valid = await subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    base64ToBytes(envelope.sig),
    new TextEncoder().encode(envelope.payload)
  );
  if (!valid) throw new UpdateError("the release manifest signature is INVALID — refusing it");

  let payload: ReleasePayload;
  try {
    payload = JSON.parse(envelope.payload) as ReleasePayload;
  } catch {
    throw new UpdateError("the release manifest payload is not valid JSON");
  }
  if (payload?.app !== RELEASE_APP_ID) {
    throw new UpdateError(`the release manifest is for "${String(payload?.app)}", not fish`);
  }
  if (typeof payload.version !== "string" || !payload.version) {
    throw new UpdateError("the release manifest has no version");
  }
  if (!isHttpUrl(payload.url)) {
    throw new UpdateError("the release manifest has no downloadable url");
  }
  if (!isHex256(payload.sha256)) {
    throw new UpdateError("the release manifest has no usable sha256");
  }
  return { ...payload, sha256: payload.sha256.toLowerCase() };
}