import type { CodeElement, CodeLanguage, DesignDocument, DesignElement } from "../../../core/dsl/types";
import {
  buildCodeModule,
  createCodeElement,
  createId,
  findCodeModule,
  findElementById,
  flattenElements,
  getActivePage,
  getCodeModuleErrors,
  insertElementIntoContainer,
  mapElements,
  upsertCodeModule
} from "../../_host";
import { placeElement } from "../../_shared/agent-core/ops/placement";
import { toolError } from "./tool-error";
import { resolvePageScope } from "./page-scope";
import { rememberedToolPageId, rememberToolPage } from "./page-memory";
import type { ToolExecContext } from "./tools";

function waitForCodeRuntime(elementId: string, codeId: string, maxMs: number): Promise<void> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      resolve();
    };
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data as { type?: string; id?: string; codeId?: string } | null;
      if (!data) return;
      if (data.type === "fish:code-error" && data.codeId === codeId) {
        setTimeout(finish, 0);
      } else if (data.type === "fish:code-dom-snapshot" && data.id === elementId) {
        finish();
      }
    };
    const timer = setTimeout(finish, maxMs);
    window.addEventListener("message", onMessage);
  });
}

function nonEmptyStr(val: unknown): string | undefined {
  return typeof val === "string" && val.trim() ? val.trim() : undefined;
}

function errorSnippet(source: string, line: number): string {
  const lines = source.split(/\r?\n/);
  const idx = Math.max(0, Math.min(lines.length - 1, line - 1));
  const start = Math.max(0, idx - 2);
  const end = Math.min(lines.length, idx + 3);
  const raw = lines
    .slice(start, end)
    .map((text, i) => `${start + i + 1}: ${text}`)
    .join("\n");
  return raw.length > 400 ? `${raw.slice(0, 400)}…` : raw;
}

function applySourceEdits(
  baseSource: string,
  edits: unknown[]
): { ok: true; source: string } | { ok: false; error: string; hint: string } {
  let next = baseSource;
  for (let i = 0; i < edits.length; i += 1) {
    const item = edits[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return {
        ok: false,
        error: `edits[${i}] must be an object with oldText and newText`,
        hint: "Pass edits as [{ oldText: \"...\", newText: \"...\" }]."
      };
    }
    const rec = item as { oldText?: unknown; newText?: unknown; replaceAll?: unknown };
    const oldText = typeof rec.oldText === "string" ? rec.oldText : "";
    const newText = typeof rec.newText === "string" ? rec.newText : "";
    if (!oldText) {
      return {
        ok: false,
        error: `edits[${i}].oldText must be a non-empty string`,
        hint: "Provide the exact existing substring to replace."
      };
    }
    const first = next.indexOf(oldText);
    if (first === -1) {
      return {
        ok: false,
        error: `edits[${i}].oldText not found in module source`,
        hint: "Call read_code_component or match the exact existing text including whitespace."
      };
    }
    if (rec.replaceAll === true) {
      next = next.split(oldText).join(newText);
      continue;
    }
    const second = next.indexOf(oldText, first + oldText.length);
    if (second !== -1) {
      return {
        ok: false,
        error: `edits[${i}].oldText matched multiple locations`,
        hint: "Include more surrounding context in oldText or set replaceAll: true."
      };
    }
    next = next.slice(0, first) + newText + next.slice(first + oldText.length);
  }
  return { ok: true, source: next };
}

export async function runWriteCodeComponentTool(
  args: Record<string, unknown>,
  exec: ToolExecContext,
  doc: DesignDocument,
  pageParam: string | undefined
): Promise<{ output: string; ok: boolean; mutating?: boolean }> {
  const pageScope = resolvePageScope(doc, pageParam ?? rememberedToolPageId(exec.host, doc));
  if (!pageScope.ok) {
    return {
      ok: false,
      mutating: false,
      output: toolError(pageScope.error, pageScope.hint, { pages: pageScope.pages })
    };
  }
  const width = typeof args.width === "number" && Number.isFinite(args.width) && args.width > 0 ? Math.round(args.width) : undefined;
  const height = typeof args.height === "number" && Number.isFinite(args.height) && args.height > 0 ? Math.round(args.height) : undefined;
  const reqX = typeof args.x === "number" && Number.isFinite(args.x) ? Math.round(args.x) : undefined;
  const reqY = typeof args.y === "number" && Number.isFinite(args.y) ? Math.round(args.y) : undefined;
  const parentId = nonEmptyStr(args.parentId);

  const reqCodeId = nonEmptyStr(args.codeId);
  const targetElementId = nonEmptyStr(args.targetElementId) ?? nonEmptyStr(args.elementId);
  const pageCodeElements = flattenElements(getActivePage(pageScope.scoped).children ?? []).filter(
    (el): el is CodeElement => el.type === "code"
  );
  let existingTarget = targetElementId
    ? pageCodeElements.find((el) => el.id === targetElementId)
    : undefined;
  if (!existingTarget && reqCodeId && reqX === undefined && reqY === undefined && !parentId) {
    const matches = pageCodeElements.filter((el) => el.codeId === reqCodeId);
    if (matches.length === 1) existingTarget = matches[0];
  }
  const resolvedCodeId = reqCodeId ?? existingTarget?.codeId ?? createId("code_mod");
  const existingMod = findCodeModule(doc, resolvedCodeId);

  const providedSource = typeof args.source === "string" ? args.source : "";
  const hasEdits = Array.isArray(args.edits) && args.edits.length > 0;
  let source = providedSource;
  if (!source.trim() && hasEdits) {
    if (!existingMod) {
      return {
        ok: false,
        mutating: false,
        output: toolError(
          `Cannot apply edits: code module "${resolvedCodeId}" not found`,
          "Pass an existing `codeId` or `elementId`, or provide full `source` to create a new module."
        )
      };
    }
    const patched = applySourceEdits(existingMod.source, args.edits as unknown[]);
    if (!patched.ok) {
      return {
        ok: false,
        mutating: false,
        output: toolError(patched.error, patched.hint)
      };
    }
    source = patched.source;
  }
  if (!source.trim()) {
    return {
      ok: false,
      mutating: false,
      output: toolError(
        "write_code_component requires non-empty `source` or `edits`",
        "Provide TSX/HTML `source` when creating, or `edits: [{ oldText, newText }]` with an existing `codeId`."
      )
    };
  }

  const lang: CodeLanguage =
    args.lang === "html" || args.lang === "tsx"
      ? args.lang
      : existingMod?.lang ?? "tsx";
  const name = nonEmptyStr(args.name) ?? existingMod?.name ?? "Code Component";
  const allowNetwork =
    typeof args.allowNetwork === "boolean" ? args.allowNetwork : existingMod?.allowNetwork;

  const built = buildCodeModule({
    id: resolvedCodeId,
    name,
    lang,
    source,
    allowNetwork
  });

  if (built.error) {
    const snippet = built.error.line ? errorSnippet(source, built.error.line) : undefined;
    return {
      ok: false,
      mutating: false,
      output: JSON.stringify({
        ok: false,
        phase: "compile",
        codeId: resolvedCodeId,
        error: built.error,
        ...(snippet ? { snippet } : {}),
        hint: "Fix the reported syntax/JSX error and retry with `edits` or `source`."
      })
    };
  }

  const scopedDoc = upsertCodeModule(pageScope.scoped, built.module);
  const targetPage = getActivePage(scopedDoc);
  let rawProps: Record<string, string | number | boolean> | undefined;
  if (args.props && typeof args.props === "object" && !Array.isArray(args.props)) {
    const filtered: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(args.props as Record<string, unknown>)) {
      if (typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) {
        filtered[k] = v;
      }
    }
    if (Object.keys(filtered).length > 0) rawProps = filtered;
  }

  let elementId = existingTarget?.id ?? "";
  let nextChildren = targetPage.children ?? [];

  if (existingTarget) {
    nextChildren = mapElements(nextChildren, (el: DesignElement) => {
      if (el.id !== existingTarget.id || el.type !== "code") return el;
      return {
        ...el,
        name,
        codeId: built.module.id,
        ...(width !== undefined ? { width } : {}),
        ...(height !== undefined ? { height } : {}),
        ...(reqX !== undefined ? { x: reqX } : {}),
        ...(reqY !== undefined ? { y: reqY } : {}),
        ...(rawProps ? { props: { ...(el.props ?? {}), ...rawProps } } : {})
      };
    });
  } else {
    const newEl = createCodeElement({
      name,
      codeId: built.module.id,
      x: reqX ?? 0,
      y: reqY ?? 0,
      width: width ?? 360,
      height: height ?? 220,
      props: rawProps,
      alwaysLive: true
    });
    const placed =
      reqX !== undefined || reqY !== undefined || parentId
        ? newEl
        : (placeElement(nextChildren, newEl, "side-by-side") as CodeElement) ?? newEl;
    elementId = placed.id;
    nextChildren = insertElementIntoContainer(nextChildren, placed, parentId);
  }

  const nextScopedDoc: DesignDocument = {
    ...scopedDoc,
    pages: (scopedDoc.pages ?? []).map((p) => (p.id === targetPage.id ? { ...p, children: nextChildren } : p))
  };
  const restored = pageScope.restore(nextScopedDoc);
  exec.setDoc(restored);
  exec.tx.preview(restored);
  exec.markDirty();
  exec.recordTouchedIds?.([elementId]);
  if (pageParam) rememberToolPage(exec.host, targetPage.id, restored);

  await waitForCodeRuntime(elementId, built.module.id, 450);
  const runtimeErrors = getCodeModuleErrors(built.module.id).filter((e) => e.phase === "runtime");
  const propsSchema = built.module.props ?? [];
  const hasDefineWarning = lang === "tsx" && /\bdefineProperties\b/.test(source) && propsSchema.length === 0;

  return {
    ok: true,
    mutating: true,
    output: JSON.stringify({
      ok: true,
      codeId: built.module.id,
      elementId,
      name: built.module.name,
      lang: built.module.lang,
      propsSchema,
      durationMs: built.durationMs,
      ...(built.bareImports.length > 0 ? { bareImports: built.bareImports } : {}),
      ...(hasDefineWarning
        ? { warning: 'defineProperties found in source but parsed 0 props; use defineProperties(Comp, { key: { kind: "string", default: "..." } })' }
        : {}),
      ...(runtimeErrors.length > 0 ? { runtimeErrors: runtimeErrors.slice(0, 4) } : {})
    })
  };
}

export function runReadCodeComponentTool(
  args: Record<string, unknown>,
  doc: DesignDocument
): { output: string; ok: boolean; mutating?: boolean } {
  const reqElementId = typeof args.elementId === "string" && args.elementId.trim() ? args.elementId.trim() : undefined;
  const reqCodeId = typeof args.codeId === "string" && args.codeId.trim() ? args.codeId.trim() : undefined;

  let targetEl: CodeElement | undefined;
  if (reqElementId) {
    for (const page of doc.pages ?? []) {
      const found = findElementById(page.children ?? [], reqElementId);
      if (found && found.type === "code") {
        targetEl = found as CodeElement;
        break;
      }
    }
  }
  const codeId = reqCodeId ?? targetEl?.codeId;
  if (!codeId) {
    return {
      ok: false,
      mutating: false,
      output: toolError("read_code_component requires `codeId` or a `code` `elementId`", "Pass an id returned by get_brief or write_code_component.")
    };
  }
  const mod = findCodeModule(doc, codeId);
  if (!mod) {
    return {
      ok: false,
      mutating: false,
      output: toolError(`Code module "${codeId}" not found`, "Check get_brief().codeModules for available ids.")
    };
  }
  const errors = getCodeModuleErrors(mod.id);
  return {
    ok: true,
    mutating: false,
    output: JSON.stringify({
      ok: true,
      codeId: mod.id,
      ...(targetEl ? { elementId: targetEl.id } : {}),
      name: mod.name,
      lang: mod.lang,
      source: mod.source,
      propsSchema: mod.props ?? [],
      ...(mod.allowNetwork ? { allowNetwork: true } : {}),
      ...(targetEl?.props ? { instanceProps: targetEl.props } : {}),
      ...(errors.length > 0 ? { errors: errors.slice(0, 6) } : {})
    })
  };
}
