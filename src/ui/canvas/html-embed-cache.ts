import { injectSnapshotHelper, injectZoomGuard } from "../../core/interactions/html-embed-snapshot";
import { isHtmlSourceRef } from "../../core/interactions/html-embed-loader";
import type { HtmlEmbedElement } from "../../core/dsl/types";

const MAX_INJECTED = 4;
const MAX_PROBES = 32;

const injected = new Map<string, string>();
const zoomGuarded = new Map<string, string>();
const probes = new Map<string, boolean>();

export function embedSourceKey(el: Pick<HtmlEmbedElement, "srcdoc">): string | null {
  const value = el.srcdoc;
  return value && isHtmlSourceRef(value) ? value : null;
}

export function drawsCanvas(source: string, key: string | null): boolean {
  if (!key) return /<canvas\b/i.test(source);
  const known = probes.get(key);
  if (known !== undefined) return known;
  const hasCanvas = /<canvas\b/i.test(source);
  if (probes.size >= MAX_PROBES) probes.clear();
  probes.set(key, hasCanvas);
  return hasCanvas;
}

export function injectedSrcdoc(id: string, source: string, key: string | null): string {
  const cacheKey = key ? `${id}\u0000${key}` : "";
  const cached = cacheKey ? injected.get(cacheKey) : undefined;
  if (cached !== undefined) return cached;
  const out = injectSnapshotHelper(source, id);
  if (!cacheKey) return out;
  if (injected.size >= MAX_INJECTED) {
    const oldest = injected.keys().next().value;
    if (oldest !== undefined) injected.delete(oldest);
  }
  injected.set(cacheKey, out);
  return out;
}

export function zoomGuardedSrcdoc(id: string, source: string, key: string | null): string {
  const cacheKey = key ? `${id}\u0000${key}` : "";
  const cached = cacheKey ? zoomGuarded.get(cacheKey) : undefined;
  if (cached !== undefined) return cached;
  const out = injectZoomGuard(source, id);
  if (!cacheKey) return out;
  if (zoomGuarded.size >= MAX_INJECTED) {
    const oldest = zoomGuarded.keys().next().value;
    if (oldest !== undefined) zoomGuarded.delete(oldest);
  }
  zoomGuarded.set(cacheKey, out);
  return out;
}

export function clearHtmlEmbedCaches(): void {
  injected.clear();
  zoomGuarded.clear();
  probes.clear();
}
