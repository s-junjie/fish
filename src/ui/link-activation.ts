import { staticExportUrlOf } from "../core/dsl/interactions";
import { normalizeLink } from "../core/dsl/link";
import { interactionListAt } from "../core/prototype/session";

export function openLinkInNewTab(url: string): boolean {
  const href = normalizeLink(url);
  if (!href || typeof window === "undefined") return false;
  const opened = window.open(href, "_blank");
  if (opened) opened.opener = null;
  return true;
}

export function openLinkFromEvent(event: { target: EventTarget | null }): boolean {
  const list = interactionListAt(event.target);
  const url = list ? staticExportUrlOf(list) : undefined;
  return url ? openLinkInNewTab(url) : false;
}

