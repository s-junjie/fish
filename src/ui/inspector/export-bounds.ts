import { type DesignDocument, type DesignElement } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { elementAABB } from "../../core/geometry/element-bounds";
import { transformBoundsToAABB, type Rect } from "../../core/geometry/bounds";
import { effectsReach, resolvePageExportBounds } from "../../core/geometry/page-bounds";
import { worldMatrixOf } from "../../core/interactions/component-swap";
import { measureElement } from "../../core/measure";
import type { ExportBounds } from "../../core/export";

export function exportBounds(
  doc: DesignDocument,
  selected: readonly DesignElement[]
): ExportBounds {
  if (selected.length === 0) {
    const resolved = resolvePageExportBounds(doc, getActivePage(doc), { includeEffects: true });
    return {
      x: resolved.x,
      y: resolved.y,
      width: Math.max(1, Math.round(resolved.width)),
      height: Math.max(1, Math.round(resolved.height))
    };
  }

  const boxes = selected
    .map((el) => measureElement(doc, el.id) ?? localBoxOf(doc, el))
    .map((b) => ({
      minX: b.x,
      minY: b.y,
      maxX: b.x + b.width,
      maxY: b.y + b.height
    }));

  for (const [i, el] of selected.entries()) {
    const b = boxes[i];
    const reach = effectsReach(doc, el);
    if (reach > 0) {
      b.minX -= reach;
      b.maxX += reach;
      b.minY -= reach;
      b.maxY += reach;
    }
    if (!el.rotateX && !el.rotateY) continue;
    const tilt = tiltProjectedSize(el);
    if (!tilt) continue;
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    b.minX = Math.min(b.minX, cx - tilt.w / 2);
    b.maxX = Math.max(b.maxX, cx + tilt.w / 2);
    b.minY = Math.min(b.minY, cy - tilt.h / 2);
    b.maxY = Math.max(b.maxY, cy + tilt.h / 2);
  }

  const minX = Math.min(...boxes.map((b) => b.minX));
  const minY = Math.min(...boxes.map((b) => b.minY));
  const maxX = Math.max(...boxes.map((b) => b.maxX));
  const maxY = Math.max(...boxes.map((b) => b.maxY));
  return {
    x: minX,
    y: minY,
    width: Math.max(1, Math.round(maxX - minX)),
    height: Math.max(1, Math.round(maxY - minY))
  };
}

function tiltProjectedSize(el: DesignElement): { w: number; h: number } | null {
  const rx = ((el.rotateX || 0) * Math.PI) / 180;
  const ry = ((el.rotateY || 0) * Math.PI) / 180;
  if (!el.rotateX && !el.rotateY) return null;
  const d = el.perspective && el.perspective > 0 ? el.perspective : 800;
  const cosY = Math.cos(ry), sinY = Math.sin(ry);
  const cosX = Math.cos(rx), sinX = Math.sin(rx);
  const project = (lx: number, ly: number): [number, number] | null => {
    const x1 = lx * cosY;
    const z1 = -lx * sinY;
    const y1 = ly * cosX - z1 * sinX;
    const z2 = ly * sinX + z1 * cosX;
    const denom = d - z2;
    if (denom < 1) return null;
    const s = d / denom;
    return [x1 * s, y1 * s];
  };
  const hw = Math.max(1, el.width) / 2;
  const hh = Math.max(1, el.height) / 2;
  const corners = [
    project(-hw, -hh), project(hw, -hh), project(hw, hh), project(-hw, hh)
  ];
  if (corners.some((p) => p === null || !isFinite(p[0]) || !isFinite(p[1]))) return null;
  const xs = corners.map((p) => p![0]);
  const ys = corners.map((p) => p![1]);
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

function localBoxOf(doc: DesignDocument, el: DesignElement): Rect {
  return transformBoundsToAABB(elementAABB(el), worldMatrixOf(doc, el))!;
}
