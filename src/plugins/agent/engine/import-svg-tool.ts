import type { DesignDocument, DesignElement } from "../../../core/dsl/types";
import { findElementById, getActivePage, insertElementIntoContainer } from "../../_host";
import { placeElement } from "../../_shared/agent-core/ops/placement";
import { convertSvgToFrame } from "../../_shared/html-import/svg-import";
import { buildScopedPageNotice, rememberedToolPageId, rememberToolPage } from "./page-memory";
import { resolvePageScope } from "./page-scope";
import { toolError } from "./tool-error";
import type { ToolExecContext } from "./tools";

export { convertSvgToFrame };

const CONTAINER_TYPES = new Set(["frame", "group", "component", "section", "componentSet"]);
const r2 = (n: number): number => Math.round(n * 100) / 100;

export function runImportSvgTool(
  args: Record<string, unknown>,
  exec: ToolExecContext,
  doc: DesignDocument,
  pageParam: string | undefined
): { output: string; ok: boolean; mutating?: boolean } {
  const rawSvg = typeof args.svg === "string" ? args.svg : "";
  if (!rawSvg.trim()) {
    return {
      ok: false,
      mutating: false,
      output: toolError(
        "import_svg requires a non-empty `svg` string",
        "Pass `<svg ...>...</svg>` markup in `svg` (or `filePath` when calling via MCP)."
      )
    };
  }

  const pageScope = resolvePageScope(doc, pageParam ?? rememberedToolPageId(exec.host, doc));
  if (!pageScope.ok) {
    return {
      ok: false,
      mutating: false,
      output: toolError(pageScope.error, pageScope.hint, { pages: pageScope.pages })
    };
  }

  const scopedDoc = pageScope.scoped;
  const targetPage = getActivePage(scopedDoc);
  const customId = typeof args.id === "string" && args.id.trim() ? args.id.trim() : undefined;
  if (customId && findElementById(targetPage.children ?? [], customId)) {
    return {
      ok: false,
      mutating: false,
      output: toolError(
        `Element with id "${customId}" already exists on page "${targetPage.name ?? targetPage.id}"`,
        "Choose a unique `id` or omit `id` to auto-generate one."
      )
    };
  }

  const parentId = typeof args.parentId === "string" && args.parentId.trim() ? args.parentId.trim() : undefined;
  if (parentId) {
    const parentEl = findElementById(targetPage.children ?? [], parentId);
    if (!parentEl) {
      return {
        ok: false,
        mutating: false,
        output: toolError(
          `No parent container with id "${parentId}" on page "${targetPage.name ?? targetPage.id}"`,
          "Use query_nodes to locate a valid container id, or omit parentId to place on the page root."
        )
      };
    }
    if (!CONTAINER_TYPES.has(parentEl.type)) {
      return {
        ok: false,
        mutating: false,
        output: toolError(
          `Target parent "${parentId}" has type "${parentEl.type}", which cannot hold child elements`,
          "Pass a frame, group, section, or component id as parentId."
        )
      };
    }
  }

  const readPosNum = (v: unknown): number | undefined =>
    typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;
  const readCoord = (v: unknown): number | undefined =>
    typeof v === "number" && Number.isFinite(v) ? v : undefined;

  const converted = convertSvgToFrame({
    svg: rawSvg,
    id: customId,
    name: typeof args.name === "string" ? args.name : undefined,
    width: readPosNum(args.width),
    height: readPosNum(args.height)
  });
  if (!converted.ok) {
    return {
      ok: false,
      mutating: false,
      output: toolError(converted.error, converted.hint)
    };
  }

  const reqX = readCoord(args.x);
  const reqY = readCoord(args.y);
  let placed: DesignElement;
  if (reqX !== undefined || reqY !== undefined) {
    placed = { ...converted.frame, x: reqX ?? 0, y: reqY ?? 0 };
  } else if (parentId) {
    placed = converted.frame;
  } else {
    const position = args.position === "side-by-side" || args.position === undefined ? "side-by-side" : args.position;
    placed = placeElement(targetPage.children ?? [], converted.frame, position) ?? converted.frame;
  }

  const index = typeof args.index === "number" && Number.isFinite(args.index) ? Math.floor(args.index) : undefined;
  const nextChildren = insertElementIntoContainer(targetPage.children ?? [], placed, parentId, index);
  const nextScopedDoc: DesignDocument = {
    ...scopedDoc,
    pages: (scopedDoc.pages ?? []).map((p) => (p.id === targetPage.id ? { ...p, children: nextChildren } : p))
  };
  const restored = pageScope.restore(nextScopedDoc);
  exec.setDoc(restored);
  exec.tx.preview(restored);
  exec.markDirty();
  exec.recordTouchedIds?.([placed.id]);
  if (pageParam) rememberToolPage(exec.host, targetPage.id, restored);

  const scopedPageNotice = buildScopedPageNotice(restored, pageParam, targetPage.id);
  return {
    ok: true,
    mutating: true,
    output: JSON.stringify({
      ok: true,
      id: placed.id,
      name: placed.name,
      childCount: converted.childCount,
      bounds: {
        x: r2(placed.x),
        y: r2(placed.y),
        width: r2(placed.width),
        height: r2(placed.height)
      },
      page: { id: targetPage.id, name: targetPage.name ?? targetPage.id },
      ...(scopedPageNotice ? { scopedPageNotice } : {}),
      ...(converted.warnings.length > 0 ? { warnings: converted.warnings.slice(0, 8) } : {})
    })
  };
}
