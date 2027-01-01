import { useRef, useState } from "preact/hooks";
import { FileCode2, Sparkles, Upload, X } from "lucide-react";
import type { CodeLanguage, CodeModuleDef, DesignDocument } from "../../core/dsl/types";
import { CODE_PRESETS } from "../../core/code";
import { buildCodeModule, inferCodeLanguageFromName, upsertCodeModule } from "../../core/interactions/code-loader";
import { clearCodeErrors, codeCompileMetaSignal, codeErrorsSignal, recordCodeError, setCodeCompileMeta } from "./code-runtime-store";
import { openCodeAgentPrompt } from "./code-ai-prompt";
import { CodeHighlightEditor } from "./CodeHighlightEditor";
import { CodeConsoleBar } from "./CodeConsoleBar";
import { useSignalValue } from "../hooks/useSignalValue";
import { useRefEffect } from "../hooks/lifecycle";
import { PANEL_FLOAT_INSET, PANEL_FLOAT_TOP, PANEL_HEADER_CLASS, panelShellClass } from "../panel-shell-style";
import { Button } from "../Button";
import { SegmentedControl } from "../SegmentedControl";
import { Select } from "../Select";
import { t } from "../../i18n";

interface CodeEditorPanelProps {
  open: boolean;
  moduleId: string | null;
  targetElementId?: string | null;
  doc: DesignDocument;
  onClose: () => void;
  onPreviewDoc: (updater: (d: DesignDocument) => DesignDocument) => void;
  onCommitDoc: (nextDoc: DesignDocument) => void;
}

export function CodeEditorPanel({
  open,
  moduleId,
  targetElementId,
  doc,
  onClose,
  onPreviewDoc,
  onCommitDoc
}: CodeEditorPanelProps) {
  const modules = doc.codeModules ?? [];
  const activeMod: CodeModuleDef | undefined = moduleId
    ? modules.find((m) => m.id === moduleId)
    : undefined;
  const allErrors = useSignalValue(codeErrorsSignal);
  const allMeta = useSignalValue(codeCompileMetaSignal);

  const [draft, setDraft] = useState<{ id: string; source: string; lang: CodeLanguage } | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number }>({
    x: PANEL_FLOAT_INSET + 296,
    y: PANEL_FLOAT_TOP
  });
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 520, h: 480 });
  const timerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dirtyRef = useRef<boolean>(false);
  const docRef = useRef(doc);
  docRef.current = doc;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const onCommitDocRef = useRef(onCommitDoc);
  onCommitDocRef.current = onCommitDoc;

  const currentSource = draft && activeMod && draft.id === activeMod.id ? draft.source : activeMod?.source ?? "";
  const currentLang: CodeLanguage = draft && activeMod && draft.id === activeMod.id ? draft.lang : activeMod?.lang ?? "tsx";
  const errors = activeMod ? (allErrors[activeMod.id] ?? []) : [];
  const meta = activeMod ? allMeta[activeMod.id] : undefined;

  const compileAndApply = (source: string, lang: CodeLanguage, commit: boolean) => {
    if (!activeMod) return;
    const built = buildCodeModule({
      id: activeMod.id,
      name: activeMod.name,
      lang,
      source,
      allowNetwork: activeMod.allowNetwork
    });
    setCodeCompileMeta(activeMod.id, built.durationMs, built.bareImports);
    if (built.error) {
      recordCodeError({
        codeId: activeMod.id,
        elementId: targetElementId ?? undefined,
        phase: "compile",
        message: built.error.message,
        line: built.error.line,
        column: built.error.column
      });
      return;
    }
    clearCodeErrors(activeMod.id, "compile");
    if (commit) {
      dirtyRef.current = false;
      onCommitDoc(upsertCodeModule(docRef.current, built.module));
    } else {
      onPreviewDoc((prev) => upsertCodeModule(prev, built.module));
    }
  };

  const scheduleCompile = (source: string, lang: CodeLanguage) => {
    dirtyRef.current = true;
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      compileAndApply(source, lang, false);
    }, 120);
  };

  const flushCommit = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!activeMod || !dirtyRef.current) return;
    const latestDraft = draftRef.current;
    const srcToApply = latestDraft && latestDraft.id === activeMod.id ? latestDraft.source : currentSource;
    const langToApply = latestDraft && latestDraft.id === activeMod.id ? latestDraft.lang : currentLang;
    compileAndApply(srcToApply, langToApply, true);
  };

  const cleanupRef = useRefEffect<HTMLDivElement>(
    () => () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const pendingDraft = draftRef.current;
      if (moduleId && dirtyRef.current && pendingDraft && pendingDraft.id === moduleId) {
        dirtyRef.current = false;
        const prevMod = (docRef.current.codeModules ?? []).find((m) => m.id === moduleId);
        if (prevMod) {
          const built = buildCodeModule({
            id: prevMod.id,
            name: prevMod.name,
            lang: pendingDraft.lang,
            source: pendingDraft.source,
            allowNetwork: prevMod.allowNetwork
          });
          if (!built.error) {
            onCommitDocRef.current(upsertCodeModule(docRef.current, built.module));
          }
        }
      }
    },
    [moduleId]
  );

  const startDrag = (e: PointerEvent) => {
    if ((e.target as HTMLElement)?.closest("button,select,input")) return;
    e.preventDefault();
    const ox = e.clientX - pos.x;
    const oy = e.clientY - pos.y;
    const onMove = (ev: PointerEvent) => {
      setPos({
        x: Math.max(8, Math.min(window.innerWidth - 160, ev.clientX - ox)),
        y: Math.max(8, Math.min(window.innerHeight - 60, ev.clientY - oy))
      });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startResize = (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = size.w;
    const startH = size.h;
    const onMove = (ev: PointerEvent) => {
      setSize({
        w: Math.max(360, Math.min(window.innerWidth - 24, startW + ev.clientX - startX)),
        h: Math.max(280, Math.min(window.innerHeight - 80, startH + ev.clientY - startY))
      });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleClose = () => {
    flushCommit();
    onClose();
  };

  const handleImportFile = async (file: File) => {
    if (!activeMod) return;
    const text = await file.text();
    const nextLang = inferCodeLanguageFromName(file.name);
    clearCodeErrors(activeMod.id);
    setDraft({ id: activeMod.id, source: text, lang: nextLang });
    compileAndApply(text, nextLang, true);
  };

  return (
    <div
      ref={cleanupRef}
      data-code-editor-panel="true"
      className={panelShellClass(true, "left", !open)}
      style={{
        left: `${pos.x}px`,
        top: `${pos.y}px`,
        width: `${size.w}px`,
        height: `${size.h}px`
      }}
    >
      <div
        className={`${PANEL_HEADER_CLASS} cursor-move`}
        onPointerDown={startDrag as any}
      >
        <div className="flex items-center gap-2 min-w-0">
          <FileCode2 size={14} className="text-code-accent shrink-0" />
          <span className="text-displaySm text-ink truncate">{activeMod?.name || t("code.editorTitle")}</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {activeMod && (
            <Button
              variant="ghost"
              size="text"
              className="gap-1"
              onClick={() =>
                openCodeAgentPrompt({
                  doc: docRef.current,
                  module: activeMod,
                  elementId: targetElementId ?? undefined,
                  errors,
                  mode: errors.length > 0 ? "fix" : "edit"
                })
              }
            >
              <Sparkles size={12} />
              <span>{errors.length > 0 ? t("code.fixWithAi") : t("code.askAi")}</span>
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            title={t("code.close")}
            aria-label={t("code.close")}
            onClick={handleClose}
          >
            <X size={14} />
          </Button>
        </div>
      </div>

      {!activeMod ? (
        <div className="flex-1 flex items-center justify-center text-row text-ink-muted p-6">
          {t("code.noModuleSelected")}
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 px-3 py-2 border-b border-rule bg-surface shrink-0">
            <SegmentedControl
              value={currentLang}
              onChange={(next) => {
                const lang = next as CodeLanguage;
                clearCodeErrors(activeMod.id);
                setDraft({ id: activeMod.id, source: currentSource, lang });
                compileAndApply(currentSource, lang, true);
              }}
              items={[
                { value: "tsx", label: "TSX" },
                { value: "html", label: "HTML" }
              ]}
            />
            <div className="flex-1 min-w-0">
              <Select
                value=""
                onChange={(presetId) => {
                  const preset = CODE_PRESETS.find((p) => p.id === presetId);
                  if (!preset) return;
                  clearCodeErrors(activeMod.id);
                  setDraft({ id: activeMod.id, source: preset.source, lang: preset.lang });
                  compileAndApply(preset.source, preset.lang, true);
                }}
              >
                <option value="">{t("code.templates")}</option>
                {CODE_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {`${p.name} (${p.lang.toUpperCase()})`}
                  </option>
                ))}
              </Select>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".tsx,.jsx,.ts,.js,.html,.htm"
              className="hidden"
              onChange={(e) => {
                const file = (e.currentTarget as HTMLInputElement).files?.[0];
                if (file) void handleImportFile(file);
                (e.currentTarget as HTMLInputElement).value = "";
              }}
            />
            <Button
              variant="ghost"
              size="text"
              className="gap-1"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={12} />
              <span>{t("code.importBtn")}</span>
            </Button>
          </div>

          <CodeHighlightEditor
            value={currentSource}
            lang={currentLang}
            onChange={(next) => {
              const nextDraft = { id: activeMod.id, source: next, lang: currentLang };
              draftRef.current = nextDraft;
              setDraft(nextDraft);
              scheduleCompile(next, currentLang);
            }}
            onApply={flushCommit}
            onBlur={flushCommit}
          />

          <CodeConsoleBar
            durationMs={meta?.durationMs}
            bareImports={meta?.bareImports}
            allowNetwork={activeMod.allowNetwork}
            errors={errors}
            onEnableNetwork={() => {
              const built = buildCodeModule({
                id: activeMod.id,
                name: activeMod.name,
                lang: currentLang,
                source: currentSource,
                allowNetwork: true
              });
              clearCodeErrors(activeMod.id);
              setCodeCompileMeta(activeMod.id, built.durationMs, built.bareImports);
              onCommitDoc(upsertCodeModule(docRef.current, built.module));
            }}
            onFixWithAi={() =>
              openCodeAgentPrompt({
                doc: docRef.current,
                module: activeMod,
                elementId: targetElementId ?? undefined,
                errors,
                mode: "fix"
              })
            }
          />

          <div
            onPointerDown={startResize as any}
            className="absolute right-0 bottom-0 w-3.5 h-3.5 cursor-nwse-resize"
          />
        </>
      )}
    </div>
  );
}
