import type { CodeElement, DesignDocument, DesignElement } from "../dsl/types";
import { getActivePage } from "../dsl/document-ops";
import { collectDescendantIds } from "../geometry/tree-query";
import type { PluginHandoffPlacement } from "../plugins/plugin-contract";

export const CODE_TO_EDITABLE_GAP = 40;

function resolveViewportUnits(css: string, w: number, h: number): string {
  return css.replace(/(-?\d+(?:\.\d+)?)(vw|vh)\b/gi, (_full, numStr: string, unit: string) => {
    const num = Number.parseFloat(numStr);
    if (!Number.isFinite(num)) return _full;
    const base = unit.toLowerCase() === "vw" ? w : h;
    return `${Math.round(((num * base) / 100) * 100) / 100}px`;
  });
}

export function pinSnapshotViewport(html: string, width: number, height: number): string {
  const w = Math.max(24, Math.round(width));
  const h = Math.max(24, Math.round(height));
  const withoutOld = html.replace(/<style\b[^>]*\bdata-fish-pin-size\b[^>]*>[\s\S]*?<\/style>/gi, "");
  const normalized = withoutOld
    .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_m, open: string, body: string, close: string) => {
      return `${open}${resolveViewportUnits(body, w, h)}${close}`;
    })
    .replace(/(\bstyle\s*=\s*")([^"]*)(")/gi, (_m, open: string, val: string, close: string) => {
      return `${open}${resolveViewportUnits(val, w, h)}${close}`;
    })
    .replace(/(\bstyle\s*=\s*')([^']*)(')/gi, (_m, open: string, val: string, close: string) => {
      return `${open}${resolveViewportUnits(val, w, h)}${close}`;
    });

  const rule =
    `<style data-fish-pin-size>` +
    `html,body{width:${w}px!important;height:${h}px!important;min-width:0!important;max-width:${w}px!important;min-height:0!important;max-height:${h}px!important;box-sizing:border-box!important;margin:0!important;}` +
    `</style>`;

  if (/<\/head\s*>/i.test(normalized)) {
    return normalized.replace(/<\/head\s*>/i, (m) => `${rule}${m}`);
  }
  if (/<head\b[^>]*>/i.test(normalized)) {
    return normalized.replace(/<head\b[^>]*>/i, (m) => `${m}${rule}`);
  }
  if (/<html\b[^>]*>/i.test(normalized)) {
    return normalized.replace(/<html\b[^>]*>/i, (m) => `${m}<head>${rule}</head>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8">${rule}</head><body>${normalized}</body></html>`;
}

export function computeEditableFramePlacement(
  doc: DesignDocument,
  el: Pick<CodeElement, "id" | "x" | "y" | "width" | "height">
): PluginHandoffPlacement {
  const active = getActivePage(doc);
  let anchor: DesignElement = el as DesignElement;
  for (const root of active.children ?? []) {
    if (root.id === el.id) {
      anchor = root;
      break;
    }
    if (collectDescendantIds(root).includes(el.id)) {
      anchor = root;
      break;
    }
  }
  return {
    x: Math.round(anchor.x + anchor.width + CODE_TO_EDITABLE_GAP),
    y: Math.round(anchor.y),
    layoutWidth: Math.max(24, Math.round(el.width)),
    layoutHeight: Math.max(24, Math.round(el.height)),
    skipTokens: true,
    focus: true,
    containerId: null
  };
}
