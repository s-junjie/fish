import type { PluginHostContext, PluginTransactionHandle } from "../../../core/plugins/plugin-contract";
import type { DesignDocument } from "../../../core/dsl/types";
import type { DeclaredParentMap } from "../../_shared/agent-core/flat-dsl";
import {
  createId,
  findPage,
  getActivePage,
  measureElement,
  resolvePageExportBounds
} from "../../_host";
import { executeAgentTool, type ToolExecContext } from "../engine/tools";
import { clearRememberedToolPage } from "../engine/page-memory";

const pageMemoryAgentByDocRef = new WeakMap<object, string | undefined>();

function resetPageMemoryOnAgentSwitch(ctx: PluginHostContext, agent: string | undefined): void {
  const ref = ctx.docRef;
  if (pageMemoryAgentByDocRef.has(ref) && pageMemoryAgentByDocRef.get(ref) !== agent) {
    clearRememberedToolPage(ctx);
  }
  pageMemoryAgentByDocRef.set(ref, agent);
}

export interface ToolCallResult {
  ok: boolean;
  output: string;
  images?: string[];
  mutating?: boolean;
}

function selectionOf(ctx: PluginHostContext): string[] {
  return [...(ctx.selectedIds ?? [])];
}

function waitWhileDragging(ctx: PluginHostContext): Promise<void> {
  if (!ctx.isCanvasDragging) return Promise.resolve();
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      if (!ctx.isCanvasDragging?.() || Date.now() - started > 60000) {
        resolve();
        return;
      }
      setTimeout(tick, 30);
    };
    tick();
  });
}

function dummyTx(ctx?: PluginHostContext): PluginTransactionHandle {
  return {
    preview: () => {},
    commit: (doc) => ctx?.commitSnapshot(doc),
    cancel: () => {}
  };
}

const pendingParentsByDocRef = new WeakMap<PluginHostContext["docRef"], DeclaredParentMap>();

function getPendingParents(ctx: PluginHostContext): DeclaredParentMap {
  let map = pendingParentsByDocRef.get(ctx.docRef);
  if (!map) {
    map = new Map();
    pendingParentsByDocRef.set(ctx.docRef, map);
  }
  return map;
}

async function executeStandardTool(
  ctx: PluginHostContext,
  tool: string,
  args: Record<string, unknown>,
  mutating: boolean
): Promise<ToolCallResult> {
  if (mutating) await waitWhileDragging(ctx);
  let currentDoc = ctx.docRef.current;
  let mutated = false;
  const images: string[] = [];
  const touched = new Set<string>();
  const pendingParents = getPendingParents(ctx);
  const tx = mutating ? ctx.beginTransaction?.() ?? dummyTx(ctx) : dummyTx();
  const exec: ToolExecContext = {
    host: ctx,
    selectedIds: new Set(selectionOf(ctx)),
    beforeDoc: ctx.docRef.current,
    getTouchedIds: () => touched,
    recordTouchedIds: (ids) => {
      for (const id of ids) touched.add(id);
    },
    pendingParents,
    getDoc: () => currentDoc,
    setDoc: (next) => {
      currentDoc = next;
    },
    tx,
    markDirty: () => {
      mutated = true;
    },
    onImageCaptured: (dataUrl) => {
      images.push(dataUrl);
    }
  };
  let res: { ok: boolean; output: string; mutating?: boolean };
  try {
    res = await executeAgentTool(tool, args, exec);
  } catch (err) {
    if (mutating && ctx.beginTransaction) tx.cancel();
    throw err;
  }
  const shouldCommit = mutated || Boolean(res.ok && res.mutating);
  if (shouldCommit) {
    tx.commit(currentDoc);
  } else if (mutating && ctx.beginTransaction) {
    tx.cancel();
  }
  const commentsChanged =
    tool === "manage_comments" &&
    res.ok &&
    (args.action === "reply" || args.action === "resolve");
  if (shouldCommit || commentsChanged) {
    try {
      await ctx.saveToBridge?.();
    } catch {}
  }
  return {
    ok: res.ok,
    output: res.output,
    ...(images.length > 0 ? { images } : {}),
    ...(shouldCommit ? { mutating: true } : {})
  };
}

function probeImageSize(dataUrl: string): Promise<{ width?: number; height?: number }> {
  if (typeof Image === "undefined") return Promise.resolve({});
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve({}), 8000);
    img.onload = () => {
      clearTimeout(timer);
      resolve({ width: img.naturalWidth || undefined, height: img.naturalHeight || undefined });
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve({});
    };
    img.src = dataUrl;
  });
}

async function runImportAsset(ctx: PluginHostContext, args: Record<string, unknown>): Promise<ToolCallResult> {
  const dataUrl = typeof args.dataUrl === "string" ? args.dataUrl.trim() : "";
  if (!/^data:image\//i.test(dataUrl)) {
    return {
      ok: false,
      output: JSON.stringify({ ok: false, error: "import_asset requires an image data URL from the bridge" })
    };
  }
  const name = typeof args.name === "string" && args.name.trim() ? args.name.trim() : "image";
  await waitWhileDragging(ctx);
  const existing = (ctx.docRef.current.assets ?? []).find((asset) => asset.uri === dataUrl);
  if (existing) {
    return {
      ok: true,
      output: JSON.stringify({
        ok: true,
        assetId: existing.id,
        name: existing.name,
        width: existing.width,
        height: existing.height,
        reused: true
      })
    };
  }
  const size = await probeImageSize(dataUrl);
  const asset = {
    id: createId("asset"),
    name,
    uri: dataUrl,
    ...(size.width ? { width: size.width } : {}),
    ...(size.height ? { height: size.height } : {})
  };
  const nextDoc: DesignDocument = {
    ...ctx.docRef.current,
    assets: [...(ctx.docRef.current.assets ?? []), asset]
  };
  const tx = ctx.beginTransaction?.();
  if (tx) tx.commit(nextDoc);
  else ctx.commitSnapshot(nextDoc);
  try {
    await ctx.saveToBridge?.();
  } catch {}
  return {
    ok: true,
    output: JSON.stringify({
      ok: true,
      assetId: asset.id,
      name: asset.name,
      ...(asset.width ? { width: asset.width } : {}),
      ...(asset.height ? { height: asset.height } : {})
    }),
    mutating: true
  };
}

async function runExportArtifact(ctx: PluginHostContext, args: Record<string, unknown>): Promise<ToolCallResult> {
  const doc = ctx.docRef.current;
  const format = args.format === "svg" ? "svg" : "png";
  let page = getActivePage(doc);
  if (typeof args.pageId === "string" && args.pageId.trim()) {
    const found = findPage(doc, args.pageId.trim());
    if (!found) {
      return { ok: false, output: JSON.stringify({ ok: false, error: `Unknown page "${args.pageId}"` }) };
    }
    page = found;
  }
  let bounds = resolvePageExportBounds(doc, page, { includeEffects: true });
  if (typeof args.elementId === "string" && args.elementId.trim()) {
    const measured = measureElement(doc, args.elementId.trim());
    if (!measured) {
      return {
        ok: false,
        output: JSON.stringify({ ok: false, error: `No element with id "${args.elementId}"` })
      };
    }
    bounds = { x: measured.x, y: measured.y, width: measured.width, height: measured.height };
  }
  const scale =
    typeof args.scale === "number" && Number.isFinite(args.scale) && args.scale > 0 ? args.scale : 1;
  const options = { bounds, pageId: page.id, scale };
  if (format === "svg") {
    if (!ctx.exportCanvasSvg) {
      return { ok: false, output: JSON.stringify({ ok: false, error: "SVG export is unavailable in this host" }) };
    }
    const svg = await ctx.exportCanvasSvg(options);
    if (!svg) return { ok: false, output: JSON.stringify({ ok: false, error: "SVG export produced no markup" }) };
    return {
      ok: true,
      output: JSON.stringify({
        ok: true,
        format: "svg",
        svg,
        width: Math.round(bounds.width * scale),
        height: Math.round(bounds.height * scale)
      })
    };
  }
  if (!ctx.exportCanvasPng) {
    return { ok: false, output: JSON.stringify({ ok: false, error: "PNG export is unavailable in this host" }) };
  }
  const dataUrl = await ctx.exportCanvasPng(options);
  if (!dataUrl) return { ok: false, output: JSON.stringify({ ok: false, error: "PNG export produced no image" }) };
  return {
    ok: true,
    output: JSON.stringify({
      ok: true,
      format: "png",
      width: Math.round(bounds.width * scale),
      height: Math.round(bounds.height * scale)
    }),
    images: [dataUrl]
  };
}

export interface ToolRunHooks {
  onActiveTool?: (tool: string | null, agent?: string) => void;
  onMutated?: (ctx: PluginHostContext) => void;
}

export async function runMcpToolCall(
  ctx: PluginHostContext,
  tool: string,
  args: Record<string, unknown>,
  agent: string | undefined,
  hooks: ToolRunHooks = {}
): Promise<ToolCallResult> {
  hooks.onActiveTool?.(tool, agent);
  resetPageMemoryOnAgentSwitch(ctx, agent);
  try {
    if (tool === "import_asset") return await runImportAsset(ctx, args);
    if (tool === "export_artifact") return await runExportArtifact(ctx, args);
    if (tool === "list_open_documents" || tool === "attach_document") {
      return {
        ok: false,
        output: JSON.stringify({ ok: false, error: `Tool "${tool}" is handled by the bridge` })
      };
    }
    const mutating = tool === "edit_canvas";
    const result = await executeStandardTool(ctx, tool, args, mutating);
    if (result.mutating) hooks.onMutated?.(ctx);
    return result;
  } catch (err) {
    return {
      ok: false,
      output: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) })
    };
  } finally {
    hooks.onActiveTool?.(null);
  }
}
