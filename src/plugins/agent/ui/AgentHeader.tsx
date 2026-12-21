import type { AgentStrings } from "../i18n";
import { formatContextWindowLabel } from "../transport/models";

const CONTEXT_PRESETS = [128_000, 300_000, 600_000, 1_000_000] as const;

interface AgentHeaderProps {
  open: boolean;
  calls: number;
  inputFormatted: string;
  cachedFormatted: string;
  cachePct: number;
  outputFormatted: string;
  contextUsedFormatted: string;
  contextLimitFormatted: string;
  contextPct: number;
  contextWindowOverride?: number;
  contextWindowAutoLabel: string;
  strings: AgentStrings;
  onContextWindowChange: (raw: string) => void;
  onClose: () => void;
}

export function AgentHeader({
  open,
  calls,
  inputFormatted,
  cachedFormatted,
  cachePct,
  outputFormatted,
  contextUsedFormatted,
  contextLimitFormatted,
  contextPct,
  contextWindowOverride,
  contextWindowAutoLabel,
  strings,
  onContextWindowChange,
  onClose
}: AgentHeaderProps) {
  if (!open) return null;
  return (
    <div
      data-agent-usage-popover="true"
      className="px-2.5 py-2 rounded-ctl border border-rule bg-surface flex flex-col gap-1.5 text-meta font-mono text-ink-dim tabular-nums shrink-0 select-none"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-micro uppercase text-ink-muted truncate">
          {strings.usageSessionHeading(calls)}
        </span>
        <button
          type="button"
          onClick={onClose}
          title={strings.closeAction}
          aria-label={strings.closeAction}
          className="w-5 h-5 rounded-ctl inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-raised transition-colors shrink-0"
        >
          ×
        </button>
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-ink-dim shrink-0">{strings.usageInputLabel}</span>
        <span className="min-w-0 truncate text-right">
          <span className="text-ink">{inputFormatted}</span>
          <span className="text-brand-strong"> {strings.usageCachedSummary(cachedFormatted, cachePct)}</span>
        </span>
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-ink-dim shrink-0">{strings.usageOutputLabel}</span>
        <span className="text-ink">{outputFormatted}</span>
      </div>
      <div className="pt-1.5 border-t border-rule flex items-center justify-between gap-2">
        <span className="text-ink-dim shrink-0">{strings.usageContextLabel}</span>
        <span className="flex items-center gap-1.5 min-w-0">
          <span className="text-ink truncate">
            {strings.usageContextValue(contextUsedFormatted, contextLimitFormatted, contextPct)}
          </span>
          <select
            data-agent-context-window="true"
            value={contextWindowOverride ? String(contextWindowOverride) : ""}
            onChange={(e) => onContextWindowChange((e.target as HTMLSelectElement).value)}
            aria-label={strings.contextWindowLabel}
            className="h-5 px-1 rounded-ctl bg-field border border-rule text-meta font-mono text-ink focus:outline-none focus:border-rule-strong shrink-0"
          >
            <option value="">{strings.contextWindowAuto(contextWindowAutoLabel)}</option>
            {CONTEXT_PRESETS.map((size) => (
              <option key={size} value={String(size)}>
                {formatContextWindowLabel(size)}
              </option>
            ))}
          </select>
        </span>
      </div>
    </div>
  );
}
