import { h, render } from "preact";
import type { DesignDocument } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import type { ExportBounds } from "../../core/export";
import { elementAABB } from "../../core/geometry/element-bounds";
import { transformBoundsToAABB } from "../../core/geometry/bounds";
import { worldMatrixOf } from "../../core/interactions/component-swap";
import { paintedElements } from "../inspector/export-units";
import { ExportMirror } from "./ExportMirror";

function escapeAttrValue(id: string): string {
  return typeof CSS !== "undefined" && typeof CSS.escape === "function"
    ? CSS.escape(id)
    : id.replace(/["\\]/g, "\\$&");
}

export function liveCanvasIsShort(
  doc: DesignDocument,
  liveContainer: HTMLElement | null,
  crops: readonly ExportBounds[]
): boolean {
  const live = liveContainer?.querySelector("svg");
  if (!live) return true;
  const probes = paintedElements(getActivePage(doc).children).map((el) => {
    const box = transformBoundsToAABB(elementAABB(el), worldMatrixOf(doc, el))!;
    return { id: el.id, x: box.x, y: box.y, width: box.width, height: box.height };
  });
  return crops.some((crop) =>
    probes.some(
      (p) =>
        p.x <= crop.x + crop.width &&
        p.x + p.width >= crop.x &&
        p.y <= crop.y + crop.height &&
        p.y + p.height >= crop.y &&
        !live.querySelector(`[data-element-id="${escapeAttrValue(p.id)}"]`)
    )
  );
}

export async function withExportSource<T>(
  doc: DesignDocument,
  docRef: { current: DesignDocument },
  liveContainer: HTMLElement | null,
  crops: readonly ExportBounds[],
  run: (source: HTMLElement | null) => Promise<T>
): Promise<T> {
  if (!liveCanvasIsShort(doc, liveContainer, crops)) {
    return run(liveContainer);
  }
  if (typeof document === "undefined" || !document.body) {
    return run(liveContainer);
  }
  const mount = document.createElement("div");
  document.body.appendChild(mount);
  const hostRef: { current: HTMLDivElement | null } = { current: null };
  try {
    render(h(ExportMirror, { doc, docRef, hostRef }), mount);
    return await run(hostRef.current ?? liveContainer);
  } finally {
    render(null, mount);
    mount.remove();
  }
}
