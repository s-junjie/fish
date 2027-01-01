import type { DesignDocument } from "../../../core/dsl/types";
import { flattenElements, measureElement, resolvePageExportBounds } from "../../_host";
import { rememberedToolPageId } from "./page-memory";
import { resolvePageScope } from "./page-scope";
import { annotatePreviewDataUrl, collectPreviewAnnotationBoxes } from "./preview-annotate";
import { toolError } from "./tool-error";
import { waitForDomRender } from "./wait-dom-render";
import type { ToolExecContext } from "./tools";

const CANONICAL_KEYS = new Set([
  "elementId",
  "elementIds",
  "pageId",
  "scale",
  "crop",
  "crops",
  "annotations",
  "annotationDepth"
]);

const SINGLE_ID_ALIASES = ["nodeId", "id"] as const;
const MULTI_ID_ALIASES = ["nodeIds", "ids"] as const;
const ALIAS_KEYS = new Set<string>([...SINGLE_ID_ALIASES, ...MULTI_ID_ALIASES]);

const SUPPORTED_HINT =
  "Supported parameters: elementId (aliases: nodeId, id), elementIds (aliases: nodeIds, ids), pageId, scale, crop, crops, annotations, annotationDepth.";

interface NormalizedCaptureArgs {
  args: Record<string, unknown>;
  adapted: string[];
}

export function normalizeCapturePreviewArgs(
  rawArgs: Record<string, unknown>
): { ok: true; value: NormalizedCaptureArgs } | { ok: false; error: string; hint: string } {
  const unknownKeys: string[] = [];
  for (const [key, val] of Object.entries(rawArgs)) {
    if (val === undefined) continue;
    if (!CANONICAL_KEYS.has(key) && !ALIAS_KEYS.has(key)) {
      unknownKeys.push(key);
    }
  }
  if (unknownKeys.length > 0) {
    return {
      ok: false,
      error: `Unknown parameter(s) for capture_preview: ${unknownKeys.join(", ")}`,
      hint: SUPPORTED_HINT
    };
  }

  const out: Record<string, unknown> = { ...rawArgs };
  const adapted: string[] = [];

  for (const alias of SINGLE_ID_ALIASES) {
    const val = rawArgs[alias];
    if (val === undefined) continue;
    if (out.elementId === undefined) {
      out.elementId = val;
      adapted.push(`${alias} -> elementId`);
    } else if (out.elementId !== val) {
      return {
        ok: false,
        error: `Conflicting parameters: both "elementId" and alias "${alias}" were provided with different values`,
        hint: "Pass only `elementId`."
      };
    }
    delete out[alias];
  }

  for (const alias of MULTI_ID_ALIASES) {
    const val = rawArgs[alias];
    if (val === undefined) continue;
    if (out.elementIds === undefined) {
      out.elementIds = val;
      adapted.push(`${alias} -> elementIds`);
    } else if (JSON.stringify(out.elementIds) !== JSON.stringify(val)) {
      return {
        ok: false,
        error: `Conflicting parameters: both "elementIds" and alias "${alias}" were provided with different values`,
        hint: "Pass only `elementIds`."
      };
    }
    delete out[alias];
  }

  return { ok: true, value: { args: out, adapted } };
}

export async function runCapturePreviewTool(
  rawArgs: Record<string, unknown>,
  exec: ToolExecContext,
  doc: DesignDocument,
  pageParam: string | undefined
): Promise<{ output: string; ok: boolean; mutating?: boolean }> {
  const normalized = normalizeCapturePreviewArgs(rawArgs);
  if (!normalized.ok) {
    return { ok: false, output: toolError(normalized.error, normalized.hint) };
  }
  const { args, adapted } = normalized.value;
  const adaptedField = adapted.length > 0 ? { adapted } : {};

  if (!exec.host.exportCanvasPng) {
    return {
      ok: false,
      output: toolError(
        "exportCanvasPng is unavailable in this host",
        "Skip capture_preview; review through check_design results instead."
      )
    };
  }
  const pageScope = resolvePageScope(doc, pageParam);
  if (!pageScope.ok) return { ok: false, output: toolError(pageScope.error, pageScope.hint, { pages: pageScope.pages }) };
  await waitForDomRender();

  const elementId = typeof args.elementId === "string" && args.elementId.trim() ? args.elementId.trim() : undefined;
  const rememberedPageId = !pageParam && !elementId ? rememberedToolPageId(exec.host, doc) : undefined;
  const rememberedPage = rememberedPageId ? (doc.pages ?? []).find((page) => page.id === rememberedPageId) : undefined;
  let exportPage = rememberedPage ?? pageScope.page;

  if (elementId) {
    if (pageParam) {
      const onPage = flattenElements(exportPage.children ?? []).some((el) => el.id === elementId);
      if (!onPage) {
        return {
          ok: false,
          output: toolError(
            `No element with id "${elementId}" on page "${exportPage.name ?? exportPage.id}"`,
            "Pass the pageId that contains this element, or omit pageId to locate it."
          )
        };
      }
    } else {
      const owner = (doc.pages ?? []).find((p) =>
        flattenElements(p.children ?? []).some((el) => el.id === elementId)
      );
      if (owner) exportPage = owner;
    }
  }

  const parseCropRect = (raw: unknown): { x: number; y: number; width: number; height: number; label?: string } | null => {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    if (
      typeof r.x !== "number" || !Number.isFinite(r.x) ||
      typeof r.y !== "number" || !Number.isFinite(r.y) ||
      typeof r.width !== "number" || !Number.isFinite(r.width) || r.width <= 0 ||
      typeof r.height !== "number" || !Number.isFinite(r.height) || r.height <= 0
    ) {
      return null;
    }
    const label = typeof r.label === "string" && r.label.trim() ? r.label.trim() : undefined;
    return { x: r.x, y: r.y, width: r.width, height: r.height, ...(label ? { label } : {}) };
  };

  const wantAnnotations = Boolean(args.annotations);
  const annotationDepth =
    typeof args.annotationDepth === "number" && Number.isFinite(args.annotationDepth)
      ? Math.max(1, Math.min(4, Math.floor(args.annotationDepth)))
      : 1;

  const maybeAnnotate = async (
    rawImg: string,
    targetPage: typeof exportPage,
    targetBounds: { x: number; y: number; width: number; height: number },
    targetScale: number,
    targetElId?: string
  ) => {
    if (!wantAnnotations) return { dataUrl: rawImg, applied: false, count: 0 };
    const boxes = collectPreviewAnnotationBoxes(doc, targetPage, targetBounds, targetElId, annotationDepth);
    if (boxes.length === 0) return { dataUrl: rawImg, applied: false, count: 0 };
    const res = await annotatePreviewDataUrl(rawImg, boxes, targetBounds, targetScale);
    return { dataUrl: res.dataUrl, applied: res.applied, count: boxes.length };
  };

  const PREVIEW_MAX_EDGE_PX = 2048;
  const resolvePreviewScale = (
    targetBounds: { width: number; height: number },
    targetEdge: number,
    maxAutoScale: number
  ): number => {
    const longest = Math.max(1, targetBounds.width, targetBounds.height);
    const maxAllowedScale = PREVIEW_MAX_EDGE_PX / longest;
    const raw =
      typeof args.scale === "number" && Number.isFinite(args.scale) && args.scale > 0
        ? args.scale
        : Math.min(maxAutoScale, Math.max(0.1, Math.round((targetEdge / longest) * 100) / 100));
    return Math.min(raw, maxAllowedScale);
  };

  if (args.elementIds !== undefined && !elementId) {
    if (!Array.isArray(args.elementIds) || args.elementIds.length === 0) {
      return {
        ok: false,
        output: toolError("Invalid elementIds array", "Pass elementIds as a non-empty array of up to 6 element IDs.")
      };
    }
    const ids = args.elementIds
      .filter((x): x is string => typeof x === "string" && Boolean(x.trim()))
      .map((x) => x.trim())
      .slice(0, 6);
    const results: Array<{
      elementId: string;
      bytes: number;
      mimeType?: string;
      bounds: { width: number; height: number };
      annotated?: number;
      annotationsApplied?: boolean;
    }> = [];
    const missing: string[] = [];
    for (const eid of ids) {
      let elPage = exportPage;
      if (pageParam) {
        const onPage = flattenElements(elPage.children ?? []).some((el) => el.id === eid);
        if (!onPage) { missing.push(eid); continue; }
      } else {
        const owner = (doc.pages ?? []).find((p) => flattenElements(p.children ?? []).some((el) => el.id === eid));
        if (owner) elPage = owner;
      }
      const measured = measureElement(doc, eid);
      if (!measured) { missing.push(eid); continue; }
      const elBounds = { x: measured.x, y: measured.y, width: measured.width, height: measured.height };
      const elScale = resolvePreviewScale(elBounds, 1280, 1);
      const rawImg = await exec.host.exportCanvasPng({
        bounds: elBounds,
        pageId: elPage.id,
        scale: elScale,
        mimeType: "image/webp",
        quality: 0.85,
        doc
      });
      if (!rawImg) continue;
      const ann = await maybeAnnotate(rawImg, elPage, elBounds, elScale, eid);
      exec.onImageCaptured?.(ann.dataUrl, ann.applied);
      const mimeType = /^data:([^;,]+)/i.exec(ann.dataUrl)?.[1] ?? "image/png";
      results.push({
        elementId: eid,
        bytes: ann.dataUrl.length,
        mimeType,
        bounds: { width: Math.round(elBounds.width * 100) / 100, height: Math.round(elBounds.height * 100) / 100 },
        ...(wantAnnotations ? (ann.applied ? { annotated: ann.count } : { annotationsApplied: false }) : {})
      });
    }
    if (results.length === 0) {
      return {
        ok: false,
        output: toolError(
          missing.length > 0 ? `No elements found for elementIds: ${missing.join(", ")}` : "Canvas preview produced no images",
          "Use query_nodes to find valid element ids, or omit elementIds to capture the page."
        )
      };
    }
    return {
      ok: true,
      output: JSON.stringify({
        ok: true,
        captured: true,
        count: results.length,
        elements: results,
        ...(missing.length > 0 ? { missing } : {}),
        ...adaptedField
      })
    };
  }

  const measuredElement = elementId ? measureElement(doc, elementId) : null;
  if (elementId && !measuredElement) {
    return {
      ok: false,
      output: toolError(
        `No element with id "${elementId}"`,
        "Use query_nodes to find a valid element id, or omit elementId to capture the page."
      )
    };
  }

  if (args.crops !== undefined) {
    if (!Array.isArray(args.crops) || args.crops.length === 0) {
      return {
        ok: false,
        output: toolError("Invalid crops array", "Pass crops as a non-empty array of up to 6 { x, y, width, height, label? } objects.")
      };
    }
    const parsedCrops: Array<{ x: number; y: number; width: number; height: number; label?: string }> = [];
    for (const item of args.crops.slice(0, 6)) {
      const rect = parseCropRect(item);
      if (!rect) {
        return {
          ok: false,
          output: toolError("Invalid crop rectangle inside crops", "Each entry needs finite x, y and positive width/height.")
        };
      }
      parsedCrops.push(rect);
    }
    const results: Array<{
      label?: string;
      bytes: number;
      mimeType?: string;
      crop: { x: number; y: number; width: number; height: number };
      annotated?: number;
      annotationsApplied?: boolean;
    }> = [];
    for (const c of parsedCrops) {
      const cropBounds = measuredElement
        ? { x: measuredElement.x + c.x, y: measuredElement.y + c.y, width: c.width, height: c.height }
        : { x: c.x, y: c.y, width: c.width, height: c.height };
      const cropScale = resolvePreviewScale(cropBounds, 1280, 2);
      const rawImg = await exec.host.exportCanvasPng({
        bounds: cropBounds,
        pageId: exportPage.id,
        scale: cropScale,
        mimeType: "image/webp",
        quality: 0.85,
        doc
      });
      if (!rawImg) continue;
      const ann = await maybeAnnotate(rawImg, exportPage, cropBounds, cropScale, elementId);
      exec.onImageCaptured?.(ann.dataUrl, ann.applied);
      const mimeType = /^data:([^;,]+)/i.exec(ann.dataUrl)?.[1] ?? "image/png";
      results.push({
        ...(c.label ? { label: c.label } : {}),
        bytes: ann.dataUrl.length,
        mimeType,
        crop: { x: c.x, y: c.y, width: c.width, height: c.height },
        ...(wantAnnotations ? (ann.applied ? { annotated: ann.count } : { annotationsApplied: false }) : {})
      });
    }
    if (results.length === 0) {
      return { ok: false, output: toolError("Canvas preview produced no images", "Retry once; if it still fails, continue without a visual preview.") };
    }
    return {
      ok: true,
      output: JSON.stringify({ ok: true, captured: true, cropped: true, count: results.length, crops: results, ...adaptedField })
    };
  }

  let crop: { x: number; y: number; width: number; height: number } | undefined;
  if (args.crop !== undefined) {
    const parsed = parseCropRect(args.crop);
    if (!parsed) {
      return {
        ok: false,
        output: toolError(
          "Invalid crop rectangle",
          "Pass crop as { x, y, width, height } with finite numbers and positive width/height."
        )
      };
    }
    crop = { x: parsed.x, y: parsed.y, width: parsed.width, height: parsed.height };
  }

  const bounds = measuredElement
    ? crop
      ? { x: measuredElement.x + crop.x, y: measuredElement.y + crop.y, width: crop.width, height: crop.height }
      : { x: measuredElement.x, y: measuredElement.y, width: measuredElement.width, height: measuredElement.height }
    : (crop ?? resolvePageExportBounds(doc, exportPage));
  const effectiveScale = resolvePreviewScale(bounds, measuredElement || crop ? 1280 : 1440, crop ? 2 : 1);
  const rawDataUrl = await exec.host.exportCanvasPng({
    bounds,
    pageId: exportPage.id,
    scale: effectiveScale,
    mimeType: "image/webp",
    quality: 0.85,
    doc
  });
  if (!rawDataUrl) {
    return { ok: false, output: toolError("Canvas preview produced no image", "Retry once; if it still fails, continue without a visual preview.") };
  }
  const ann = await maybeAnnotate(rawDataUrl, exportPage, bounds, effectiveScale, elementId);
  exec.onImageCaptured?.(ann.dataUrl, ann.applied);
  const mimeType = /^data:([^;,]+)/i.exec(ann.dataUrl)?.[1] ?? "image/png";
  return {
    ok: true,
    output: JSON.stringify({
      ok: true,
      captured: true,
      bytes: ann.dataUrl.length,
      mimeType,
      bounds: { width: Math.round(bounds.width * 100) / 100, height: Math.round(bounds.height * 100) / 100 },
      ...(crop ? { cropped: true } : {}),
      ...(wantAnnotations
        ? ann.applied
          ? { annotated: ann.count }
          : { annotationsApplied: false }
        : {}),
      ...adaptedField
    })
  };
}
