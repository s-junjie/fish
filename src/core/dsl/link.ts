import { SlideSpec } from "./types";

export interface FrameLink extends SlideSpec {
  frame: string;
}

export type ElementLink = string | FrameLink;

const LINK_SCHEMES: ReadonlySet<string> = new Set(["http:", "https:", "mailto:", "tel:"]);

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

function parseLink(raw: string): URL | null {
  if (HAS_SCHEME.test(raw)) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return null;
    }
    return LINK_SCHEMES.has(url.protocol) ? url : null;
  }
  if (!raw.includes(".")) return null;
  try {
    const url = new URL(`https://${raw}`);
    return url.hostname.includes(".") ? url : null;
  } catch {
    return null;
  }
}

export function normalizeLink(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return parseLink(trimmed)?.href;
}

export function isFrameLink(link: ElementLink | null | undefined): link is FrameLink {
  return typeof link === "object" && link !== null && typeof link.frame === "string";
}

export function sameLink(a: ElementLink | undefined, b: ElementLink | undefined): boolean {
  if (a === b) return true;
  if (!isFrameLink(a) || !isFrameLink(b)) return false;
  return (
    a.frame === b.frame &&
    a.transition === b.transition &&
    a.durationMs === b.durationMs &&
    a.easing === b.easing &&
    a.direction === b.direction
  );
}
