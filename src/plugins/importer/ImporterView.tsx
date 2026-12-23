import type { PluginHandoff, PluginHandoffPlacement, PluginHostContext } from "../../core/plugins/plugin-contract";
import { useRef, useState } from "../_host";
import { useRefEffect } from "../_host/ref-effect";
import { detectInputFile, detectInputText } from "./detect-input";
import { getStrings } from "./i18n";
import { ImportDropZone } from "./ImportDropZone";
import { MissingAssetsBar, type PendingMissingAssets } from "./MissingAssetsBar";
import { runFigmaImport, type ImportSummary } from "./run-figma-import";
import { attachHtmlAssetFolder, runHtmlClipImport, runHtmlFileImport, type HtmlStage } from "./run-html-import";

type StatusState =
  | { kind: "idle" }
  | { kind: "figma-progress"; done: number; total: number }
  | { kind: "html-progress"; name: string; stage: HtmlStage; percent: number }
  | { kind: "done"; summary: ImportSummary }
  | { kind: "error"; message: string };

export function ImporterView({ context }: { context: PluginHostContext }) {
  const { Button } = context.ui;
  const s = getStrings(context.locale);
  const [status, setStatus] = useState<StatusState>({ kind: "idle" });
  const [missingAssets, setMissingAssets] = useState<PendingMissingAssets | null>(null);
  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const lastHandoffRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const lifecycleHost = useRefEffect<HTMLDivElement>(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const busy = status.kind === "figma-progress" || status.kind === "html-progress";

  const stageLabel = (stage: HtmlStage): string => {
    switch (stage) {
      case "mount":
        return s.htmlStageMount;
      case "assets":
        return s.htmlStageAssets;
      case "measure":
        return s.htmlStageMeasure;
      case "build":
        return s.htmlStageBuild;
    }
  };

  const handleHtmlError = (err: unknown, signal: AbortSignal) => {
    if (!mountedRef.current) return;
    if ((err as Error)?.name === "AbortError" || signal.aborted) {
      context.notify(s.htmlCancelled);
      setStatus({ kind: "idle" });
      return;
    }
    console.error("Failed to import HTML:", err);
    const message = err instanceof Error && err.message ? s.htmlFailedWithError(err.message) : s.htmlFailed;
    setStatus({ kind: "error", message });
  };

  const handleDetectedFile = async (
    file: File,
    pasteMode: boolean,
    placement?: PluginHandoffPlacement
  ) => {
    if (busyRef.current || !mountedRef.current) return;
    busyRef.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const detected = await detectInputFile(file);
      if (!mountedRef.current || controller.signal.aborted) return;
      if (detected.kind === "figma-file") {
        setStatus({ kind: "figma-progress", done: 0, total: 0 });
        const summary = await runFigmaImport(
          context,
          { file: detected.file, envelope: detected.envelope },
          {
            paste: pasteMode,
            onProgress: (done, total) => {
              if (mountedRef.current) setStatus({ kind: "figma-progress", done, total });
            }
          }
        );
        if (!mountedRef.current) return;
        setMissingAssets(null);
        setStatus({ kind: "done", summary });
        return;
      }
      if (detected.kind === "html-file") {
        const displayName = (detected.file.name || "").replace(/\.[^/.]+$/, "").trim() || s.htmlUntitled;
        setStatus({ kind: "html-progress", name: displayName, stage: "mount", percent: 15 });
        try {
          const outcome = await runHtmlFileImport(context, detected.file, {
            signal: controller.signal,
            placement,
            onProgress: (stage, percent) => {
              if (mountedRef.current) setStatus({ kind: "html-progress", name: displayName, stage, percent });
            }
          });
          if (!mountedRef.current) return;
          setMissingAssets(outcome.pendingAssets);
          setStatus({ kind: "done", summary: outcome.summary });
        } catch (err) {
          handleHtmlError(err, controller.signal);
        }
        return;
      }
      if (mountedRef.current) setStatus({ kind: "error", message: s.unsupportedInput });
    } catch (err) {
      if (!mountedRef.current) return;
      const message = err instanceof Error && err.message ? err.message : s.figmaFailed;
      setStatus({ kind: "error", message });
    } finally {
      busyRef.current = false;
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const handleDetectedText = async (
    plain: string,
    htmlData: string | undefined,
    pasteMode: boolean,
    placement?: PluginHandoffPlacement
  ) => {
    if (busyRef.current || !mountedRef.current) return;
    const primary = detectInputText(plain);
    const detected = primary.kind !== "unknown" ? primary : htmlData ? detectInputText(htmlData) : primary;
    if (detected.kind === "unknown") {
      setStatus({ kind: "error", message: s.unsupportedInput });
      return;
    }

    busyRef.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      if (detected.kind === "figma-text") {
        setStatus({ kind: "figma-progress", done: 0, total: 0 });
        const summary = await runFigmaImport(
          context,
          { text: detected.text },
          {
            paste: pasteMode,
            onProgress: (done, total) => {
              if (mountedRef.current) setStatus({ kind: "figma-progress", done, total });
            }
          }
        );
        if (!mountedRef.current) return;
        setMissingAssets(null);
        setStatus({ kind: "done", summary });
        return;
      }
      if (detected.kind === "html-clip" || detected.kind === "html-code") {
        setStatus({ kind: "html-progress", name: s.htmlUntitled, stage: "mount", percent: 15 });
        try {
          const outcome = await runHtmlClipImport(context, detected.text, {
            signal: controller.signal,
            placement,
            onProgress: (stage, percent) => {
              if (mountedRef.current) setStatus({ kind: "html-progress", name: s.htmlUntitled, stage, percent });
            }
          });
          if (!mountedRef.current) return;
          setMissingAssets(outcome.pendingAssets);
          setStatus({ kind: "done", summary: outcome.summary });
        } catch (err) {
          handleHtmlError(err, controller.signal);
        }
      }
    } catch (err) {
      if (!mountedRef.current) return;
      const message = err instanceof Error && err.message ? err.message : s.figmaFailed;
      setStatus({ kind: "error", message });
    } finally {
      busyRef.current = false;
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const handleAttachFolder = async (files: FileList) => {
    if (!missingAssets || busyRef.current || !mountedRef.current) return;
    busyRef.current = true;
    try {
      const remaining = await attachHtmlAssetFolder(context, missingAssets, files);
      if (mountedRef.current) setMissingAssets(remaining);
    } finally {
      busyRef.current = false;
    }
  };

  const processHandoff = async (handoff: PluginHandoff) => {
    if (handoff.kind === "file" && handoff.file) {
      await handleDetectedFile(handoff.file, false, handoff.placement);
    } else if (handoff.kind === "text" && handoff.text) {
      await handleDetectedText(handoff.text, undefined, true, handoff.placement);
    }
  };

  const handoff = context.handoff;
  if (handoff && handoff.id !== lastHandoffRef.current) {
    lastHandoffRef.current = handoff.id;
    queueMicrotask(() => {
      if (!mountedRef.current) return;
      context.consumeHandoff?.(handoff.id);
      void processHandoff(handoff);
    });
  }

  return (
    <div
      ref={lifecycleHost}
      className="p-3 flex flex-col gap-3 font-sans"
      onPaste={(e) => {
        const target = e.target as HTMLElement | null;
        if (target?.tagName === "TEXTAREA" || target?.tagName === "INPUT" || target?.isContentEditable) return;
        const native = e as unknown as { isComposing?: boolean; keyCode?: number };
        if (native.isComposing || native.keyCode === 229) return;
        const file = e.clipboardData?.files?.[0];
        if (file) {
          e.preventDefault();
          e.stopPropagation();
          void handleDetectedFile(file, true);
          return;
        }
        const plain = e.clipboardData?.getData("text/plain") ?? "";
        const html = e.clipboardData?.getData("text/html") ?? "";
        if (plain || html) {
          e.preventDefault();
          e.stopPropagation();
          void handleDetectedText(plain, html, true);
        }
      }}
    >
      <ImportDropZone
        ui={context.ui}
        locale={context.locale}
        disabled={busy}
        onFile={(file) => void handleDetectedFile(file, false)}
        onText={(plain, html) => void handleDetectedText(plain, html, true)}
      />

      {status.kind === "figma-progress" && (
        <div className="px-2.5 py-2 rounded-ctl border border-rule bg-surface text-ui text-ink-dim">
          {s.figmaProgressImages(status.done, status.total)}
        </div>
      )}

      {status.kind === "html-progress" && (
        <div
          data-html-import-progress="true"
          className="px-2.5 py-2 rounded-ctl border border-rule bg-surface flex flex-col gap-2"
        >
          <div className="flex items-center justify-between gap-2 text-ui text-ink">
            <span className="truncate font-semibold">{status.name}</span>
            <span className="text-micro text-ink-muted shrink-0">{Math.round(status.percent)}%</span>
          </div>
          <div className="h-1.5 rounded-full bg-field overflow-hidden">
            <div
              className="h-full bg-brand transition-[width] duration-micro ease-snap"
              style={{ width: `${Math.max(4, Math.min(100, status.percent))}%` }}
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-micro text-ink-muted truncate">{stageLabel(status.stage)}</span>
            <Button
              variant="ghost"
              size="text"
              onClick={() => abortRef.current?.abort()}
            >
              {s.cancelAction}
            </Button>
          </div>
        </div>
      )}

      {missingAssets && (
        <MissingAssetsBar
          ui={context.ui}
          locale={context.locale}
          pending={missingAssets}
          disabled={busy}
          onSelectFolder={(files) => void handleAttachFolder(files)}
          onDismiss={() => setMissingAssets(null)}
        />
      )}

      {status.kind === "done" && (
        <div className="px-2.5 py-2 rounded-ctl border border-rule bg-surface flex flex-col gap-1">
          <div className="flex items-center gap-1.5 text-micro text-ink-muted">
            <span className="px-1.5 py-0.5 rounded-ctl bg-field text-ink font-semibold">{status.summary.source}</span>
            <span>{s.summaryElements(status.summary.elements)}</span>
            {status.summary.tokens > 0 && <span>· {s.summaryTokens(status.summary.tokens)}</span>}
            {status.summary.styles > 0 && <span>· {s.summaryStyles(status.summary.styles)}</span>}
            {status.summary.downgraded > 0 && <span>· {s.summaryDowngraded(status.summary.downgraded)}</span>}
          </div>
          <div className="text-ui text-ink break-words">{status.summary.message}</div>
        </div>
      )}

      {status.kind === "error" && (
        <div role="alert" className="px-2.5 py-2 rounded-ctl border border-rule bg-surface text-ui text-measure-coral break-words">
          {status.message}
        </div>
      )}
    </div>
  );
}
