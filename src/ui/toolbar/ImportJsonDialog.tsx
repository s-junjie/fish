import { mergeRefs } from "../hooks/lifecycle";
import { useMemo } from "preact/hooks";
import { useWindowKeydown } from "../hooks/useWindowKeydown";
import { FileJson, AlertTriangle, Check, Layers, Replace as ReplaceIcon } from "lucide-react";
import { t } from "../../i18n";
import { Button } from "../Button";
import { SUB_LABEL_CLASS } from "../label-tier";
import { usePickerFocus } from "../hooks/picker-focus";
import { focusOnMount } from "../hooks/lifecycle";
import { isContainer } from "../../core/geometry/tree-ops";
import type { DesignElement } from "../../core/dsl/types";
import type { PickedJson } from "../../core/persistence/json-file";

interface ImportJsonDialogProps {
  picked: PickedJson;
  writebackTarget: string | null;
  onDismiss: () => void;
  onReplace: () => void;
  onMerge: () => void;
}

export function ImportJsonDialog({
  picked,
  writebackTarget,
  onDismiss,
  onReplace,
  onMerge
}: ImportJsonDialogProps) {
  const dialogHost = usePickerFocus();

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || (e as unknown as { keyCode: number }).keyCode === 229) return;
    if (e.key === "Escape") onDismiss();
  };
  const keyHost = useWindowKeydown(handleKeyDown, [onDismiss]);

  const summary = useMemo(() => {
    const pages = picked.doc.pages ?? [];
    return {
      pages: pages.length,
      elements: pages.reduce((n, p) => n + countIn(p.children), 0)
    };
  }, [picked]);

  return (
    <div
      ref={keyHost}
      role="dialog"
      aria-modal="true"
      aria-label={t("documentJson.importTitle")}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onDismiss();
      }}
    >
      <div
        data-import-from-json="true"
        className="bg-panel border border-rule rounded-panel shadow-modal p-5 w-full max-w-md flex flex-col gap-3.5 text-ink animate-pop-in"
      >
        <div className="flex items-center gap-2 text-brand text-displaySm">
          <FileJson size={18} className="shrink-0" />
          <span>{t("documentJson.importTitle")}</span>
        </div>

        <div className="bg-inset border border-rule rounded-ctl px-2.5 py-2 flex items-baseline gap-2 text-ui min-w-0">
          <span className={SUB_LABEL_CLASS}>{t("documentJson.importIncoming")}</span>
          <span className="truncate text-ink" title={picked.fileName}>
            {picked.fileName}
          </span>
        </div>

        <div data-import-from-json-status="true">
          <ParsedStatus summary={summary} repairs={picked.repairs.length} />
        </div>

        <p className="text-ui text-ink-muted leading-relaxed">{t("documentJson.importQuestion")}</p>

        <div className="flex flex-col gap-2">
          <button
            ref={focusOnMount}
            type="button"
            data-import-merge="true"
            onClick={onMerge}
            className="text-left bg-raised border border-rule-strong rounded-ctl px-3 py-2.5 flex flex-col gap-1 hover:border-brand transition-colors"
          >
            <span className="flex items-center gap-2 text-ui text-ink">
              <Layers size={14} className="shrink-0" />
              {t("documentJson.importMergeAction")}
            </span>
            <span className="text-row text-ink-muted leading-relaxed">
              {t("documentJson.importMergeHint", { pages: summary.pages })}
            </span>
          </button>

          <button
            type="button"
            data-import-replace="true"
            onClick={onReplace}
            className="text-left bg-raised border border-rule-strong rounded-ctl px-3 py-2.5 flex flex-col gap-1 hover:border-measure-coral transition-colors"
          >
            <span className="flex items-center gap-2 text-ui text-ink">
              <ReplaceIcon size={14} className="shrink-0" />
              {t("documentJson.importReplaceAction")}
            </span>
            <span className="text-row text-ink-muted leading-relaxed">{t("documentJson.importReplaceHint")}</span>
            {writebackTarget && (
              <span className="flex items-start gap-1.5 text-row text-measure-coral leading-relaxed pt-0.5">
                <AlertTriangle size={12} className="shrink-0 mt-0.5" />
                {t("documentJson.replaceOverwriteWarning", { file: writebackTarget })}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1 font-sans">
          <Button variant="ghost" size="field" onClick={onDismiss}>
            {t("common.cancel")}
          </Button>
        </div>
      </div>
    </div>
  );
}

function countIn(els: readonly DesignElement[] | undefined): number {
  return (els ?? []).reduce((n, el) => n + 1 + (isContainer(el) ? countIn(el.children) : 0), 0);
}

function ParsedStatus({ summary, repairs }: { summary: { pages: number; elements: number }; repairs: number }) {
  return (
    <div className="flex items-center gap-2 text-row text-ink-dim">
      <Check size={12} className="text-brand shrink-0" />
      <span>{t("documentJson.importSummary", { pages: summary.pages, elements: summary.elements })}</span>
      {repairs > 0 && <span className="text-ink-muted">{t("documentJson.replaceRepairs", { count: repairs })}</span>}
    </div>
  );
}
