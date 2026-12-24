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
      className="mx-3 mb-1.5 rounded-ctl border border-rule-strong bg-surface p-2.5 flex flex-col gap-2 font-sans shrink-0"
    >
      <div className="flex flex-col gap-0.5 min-w-0">
        <span className="text-micro uppercase text-brand-strong">{strings.acpPermissionHeading}</span>
        <span className="text-row font-medium text-ink break-words">{request.title}</span>
        {request.detail && (
          <pre className="text-code font-mono text-ink-muted bg-inset rounded-swatch px-2 py-1 max-h-20 overflow-y-auto whitespace-pre-wrap break-all">
            {request.detail}
          </pre>
        )}
      </div>
      <div className="flex items-center gap-1.5 flex-wrap">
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
