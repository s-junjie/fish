import { APP_VERSION } from "../version";
import { autoCheckEnabled, canVerify, isEmbedded, manifestUrl, releasePublicKey } from "./config";
import { isNewer, UpdateError, verifyEnvelope, type ReleasePayload } from "./manifest";

export interface UpdateSources {
  url: string | null;
  key: JsonWebKey | null;
}

export function configuredSources(): UpdateSources {
  return { url: manifestUrl(), key: releasePublicKey() };
}

export type UpdateCheck =
  | { status: "disabled"; reason: DisabledReason }
  | { status: "current"; version: string }
  | { status: "update"; release: ReleasePayload }
  | { status: "error"; message: string };

export type DisabledReason =
  | "not-configured"
  | "no-webcrypto"
  | "embedded"
  | "auto-check-off";

export type FetchLike = (
  input: string,
  init?: { cache?: string; signal?: AbortSignal }
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export function disabledReason(sources: UpdateSources = configuredSources()): DisabledReason | null {
  if (!sources.url || !sources.key) return "not-configured";
  if (!canVerify()) return "no-webcrypto";
  if (isEmbedded()) return "embedded";
  return null;
}

async function fetchText(url: string, fetchImpl?: FetchLike): Promise<string> {
  const doFetch = fetchImpl ?? (globalThis.fetch as unknown as FetchLike | undefined);
  if (typeof doFetch !== "function") {
    throw new UpdateError("this browser cannot make network requests");
  }
  let response: { ok: boolean; status: number; text(): Promise<string> };
  try {
    response = await doFetch(url, { cache: "no-store" });
  } catch {
    throw new UpdateError(
      "the release server could not be reached from this file — it may not allow direct reads"
    );
  }
  if (!response.ok) throw new UpdateError(`the release server answered ${response.status}`);
  return response.text();
}

export async function checkForUpdate(
  opts: { manual?: boolean; fetchImpl?: FetchLike; sources?: UpdateSources } = {}
): Promise<UpdateCheck> {
  const sources = opts.sources ?? configuredSources();
  const blocked = disabledReason(sources);
  if (blocked) return { status: "disabled", reason: blocked };
  if (!opts.manual && !autoCheckEnabled()) return { status: "disabled", reason: "auto-check-off" };
  try {
    const release = await verifyEnvelope(
      await fetchText(sources.url!, opts.fetchImpl),
      sources.key!
    );
    if (!isNewer(release.version, APP_VERSION)) return { status: "current", version: APP_VERSION };
    return { status: "update", release };
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

export async function checkAtLaunch(
  opts: { fetchImpl?: FetchLike; sources?: UpdateSources } = {}
): Promise<UpdateCheck | null> {
  const blocked = disabledReason(opts.sources ?? configuredSources());
  if (blocked) return null;
  return checkForUpdate(opts);
}