import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import type { AcpPermissionRequest } from "../engine/acp-runner";
import type { AgentStrings } from "../i18n";

interface AcpPermissionBarProps {
  context: PluginHostContext;
  strings: AgentStrings;
  request: AcpPermissionRequest;
  onSelect: (optionId: string | null) => void;
}

export function AcpPermissionBar({ context, strings, request, onSelect }: AcpPermissionBarProps) {
  const { Button } = context.ui;
  return (
    <div
      data-acp-permission-bar="true"
      className="mx-3 mb-1.5 rounded-ctl border border-rule-strong bg-surface p-2.5 flex flex-col gap-2 font-sans shrink-0 max-h-[45%] overflow-hidden"
    >
      <span className="text-micro uppercase text-brand-strong shrink-0">{strings.acpPermissionHeading}</span>
      <div className="flex flex-col gap-1 min-w-0 min-h-0 flex-1 overflow-y-auto">
        <div className="text-row font-medium text-ink break-words max-h-24 overflow-y-auto whitespace-pre-wrap select-text shrink-0">
          {request.title}
        </div>
        {request.detail && (
          <pre className="text-code font-mono text-ink-muted bg-inset rounded-swatch px-2 py-1 max-h-24 overflow-y-auto whitespace-pre-wrap break-all select-text shrink-0">
            {request.detail}
          </pre>
        )}
      </div>
      <div className="flex items-center gap-1.5 flex-wrap shrink-0">
        {request.options.map((opt) => {
          const isAllow = opt.kind === "allow_once" || opt.kind === "allow_always";
          return (
            <Button
              key={opt.optionId}
              variant={isAllow ? "primary" : "boxed"}
              size="text"
              onClick={() => onSelect(opt.optionId)}
            >
              {opt.name}
            </Button>
          );
        })}
      </div>
    </div>
  );
}
