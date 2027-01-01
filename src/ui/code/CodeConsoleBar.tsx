import { useState } from "preact/hooks";
import { AlertTriangle, ChevronDown, ChevronRight, Sparkles, Terminal } from "lucide-react";
import type { CodeRuntimeError } from "../../core/code/types";
import { Button } from "../Button";
import { t } from "../../i18n";

interface CodeConsoleBarProps {
  durationMs?: number;
  bareImports?: readonly string[];
  allowNetwork?: boolean;
  errors: readonly CodeRuntimeError[];
  onEnableNetwork?: () => void;
  onFixWithAi: () => void;
}

export function CodeConsoleBar({
  durationMs,
  bareImports = [],
  allowNetwork,
  errors,
  onEnableNetwork,
  onFixWithAi
}: CodeConsoleBarProps) {
  const [expanded, setExpanded] = useState(errors.length > 0);
  const showOpen = expanded || errors.length > 0;

  return (
    <div className="border-t border-rule bg-surface shrink-0">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full h-7 px-3 flex items-center justify-between text-meta text-ink-dim hover:text-ink"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {showOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
          <Terminal size={11} />
          <span>{t("code.consoleToggle")}</span>
          {errors.length > 0 ? (
            <span className="text-measure-coral font-mono tabular-nums">
              {t("code.consoleErrors", { n: errors.length })}
            </span>
          ) : (
            <span className="text-ink-muted">{t("code.noErrors")}</span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {typeof durationMs === "number" && (
            <span className="font-mono text-micro text-ink-muted tabular-nums">
              {t("code.compiledIn", { ms: durationMs.toFixed(1) })}
            </span>
          )}
        </div>
      </button>

      {bareImports.length > 0 && !allowNetwork && (
        <div className="px-3 py-1.5 bg-brand-wash text-brand-strong text-code flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate">{t("code.externalDeps", { list: bareImports.join(", ") })}</div>
            <div className="opacity-80">{t("code.networkWarning")}</div>
          </div>
          {onEnableNetwork && (
            <Button variant="boxed" size="field" onClick={onEnableNetwork}>
              <span>{t("code.enableNetwork")}</span>
            </Button>
          )}
        </div>
      )}

      {showOpen && errors.length > 0 && (
        <div className="max-h-36 overflow-auto px-3 pb-2.5 space-y-1.5">
          {errors.map((err, idx) => (
            <div
              key={`${err.phase}-${err.timestamp}-${idx}`}
              className="p-2 rounded-ctl bg-measure-coral/10 text-measure-coral text-code font-mono break-words"
            >
              <div className="flex items-center gap-1.5 font-sans font-medium text-meta mb-0.5">
                <AlertTriangle size={11} className="shrink-0" />
                <span>
                  {err.phase === "compile" ? t("code.compileError") : t("code.runtimeError")}
                  {err.line ? ` · L${err.line}${err.column ? `:${err.column}` : ""}` : ""}
                </span>
              </div>
              <div>{err.message}</div>
            </div>
          ))}
          <Button variant="boxed" size="field" onClick={onFixWithAi}>
            <Sparkles size={11} />
            <span>{t("code.fixWithAi")}</span>
          </Button>
        </div>
      )}
    </div>
  );
}
