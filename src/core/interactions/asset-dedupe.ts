import type { AssetRef, DesignDocument, DesignElement } from "../dsl/types";
import { isContainer } from "../geometry/tree-query";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function remapPaint(paint: unknown, from: string, to: string): unknown {
  return isRecord(paint) && paint.assetId === from ? { ...paint, assetId: to } : paint;
}

function remapAssetRefs(el: DesignElement, from: string, to: string): DesignElement {
  const next = { ...el } as DesignElement;
  const loose = next as unknown as Record<string, unknown>;
  if (loose.assetId === from) loose.assetId = to;
  if (loose.posterAssetId === from) loose.posterAssetId = to;
  if (Array.isArray(loose.fills)) {
    loose.fills = (loose.fills as unknown[]).map((p) => remapPaint(p, from, to));
  }
  if (Array.isArray(loose.strokes)) {
    loose.strokes = (loose.strokes as unknown[]).map((row) => {
      if (!isRecord(row)) return row;
      const paint = remapPaint(row.paint, from, to);
      return paint === row.paint ? row : { ...row, paint };
    });
  }
  if (isContainer(next) && next.children) {
    loose.children = (next.children as DesignElement[]).map((c) => remapAssetRefs(c, from, to));
  }
  return next;
}

export function dedupeAssetForInsert(
  doc: DesignDocument,
  element: DesignElement,
  asset?: AssetRef
): { element: DesignElement; asset?: AssetRef } {
  if (!asset?.uri) return { element, asset };
  const existing = doc.assets?.find((a) => a.uri === asset.uri);
  if (!existing) return { element, asset };
  return { element: remapAssetRefs(element, asset.id, existing.id) };
}
