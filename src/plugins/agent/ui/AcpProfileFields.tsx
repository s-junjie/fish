import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import { CheckGlyph, ChevronDownGlyph, SpinnerGlyph } from "../../_shared/glyphs";
import type { AgentStrings } from "../i18n";
import type { AcpPresetId, ProviderProfile } from "../storage";
import { ModelPicker } from "./ModelPicker";

const ACP_PRESET_IDS: AcpPresetId[] = ["antigravity", "codex", "deepseek", "opencode", "custom"];

function parseArgsInput(raw: string): string[] {
  return raw
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

interface AcpProfileFieldsProps {
  context: PluginHostContext;
  strings: AgentStrings;
  draft: ProviderProfile;
  fetching: boolean;
  probeSuccess: string | null;
  errorMsg: string | null;
  onChangeDraft: (patch: Partial<ProviderProfile>) => void;
  onPresetChange: (presetId: AcpPresetId) => void;
  onProbe: () => void;
  onSave: () => void;
}

export function AcpProfileFields({
  context,
  strings,
  draft,
  fetching,
  probeSuccess,
  errorMsg,
  onChangeDraft,
  onPresetChange,
  onProbe,
  onSave
}: AcpProfileFieldsProps) {
  const { Button } = context.ui;
  const hasCommand = Boolean(draft.acpCommand?.trim());

  return (
    <>
      <label className="flex flex-col gap-1">
        <span className="text-meta text-ink-dim">{strings.acpPresetLabel}</span>
        <span className="relative flex items-center">
          <select
            data-acp-preset-select="true"
            value={draft.acpPreset ?? "antigravity"}
            onChange={(e) => onPresetChange((e.target as HTMLSelectElement).value as AcpPresetId)}
            className="w-full appearance-none h-7 pl-2 pr-6 rounded-ctl bg-field border border-rule text-ui text-ink cursor-pointer focus:outline-none focus:border-rule-strong"
          >
            {ACP_PRESET_IDS.map((preset) => (
              <option key={preset} value={preset}>
                {strings.acpPresets[preset]}
              </option>
            ))}
          </select>
          <ChevronDownGlyph size={12} className="absolute right-2 pointer-events-none text-ink-dim" />
        </span>
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-meta text-ink-dim">{strings.acpCommandLabel}</span>
        <input
          type="text"
          name="acp-command"
          value={draft.acpCommand ?? ""}
          placeholder={strings.acpCommandPlaceholder}
          onInput={(e) => onChangeDraft({ acpCommand: (e.target as HTMLInputElement).value })}
          onKeyDown={(e) => {
            if (e.isComposing || (e as unknown as { keyCode?: number }).keyCode === 229) return;
          }}
          className="h-7 px-2 rounded-ctl bg-inset border border-rule text-code font-mono text-ink placeholder:text-ink-muted focus:outline-none focus:border-rule-strong"
        />
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-meta text-ink-dim">{strings.acpArgsLabel}</span>
        <input
          key={`${draft.profileId}:${draft.acpPreset ?? ""}`}
          type="text"
          name="acp-args"
          defaultValue={(draft.acpArgs ?? []).join(" ")}
          placeholder={strings.acpArgsPlaceholder}
          onInput={(e) => onChangeDraft({ acpArgs: parseArgsInput((e.target as HTMLInputElement).value) })}
          onKeyDown={(e) => {
            if (e.isComposing || (e as unknown as { keyCode?: number }).keyCode === 229) return;
          }}
          className="h-7 px-2 rounded-ctl bg-inset border border-rule text-code font-mono text-ink placeholder:text-ink-muted focus:outline-none focus:border-rule-strong"
        />
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-meta text-ink-dim">{strings.acpCwdLabel}</span>
        <input
          type="text"
          name="acp-cwd"
          value={draft.acpCwd ?? ""}
          placeholder={strings.acpCwdPlaceholder}
          onInput={(e) => onChangeDraft({ acpCwd: (e.target as HTMLInputElement).value })}
          onKeyDown={(e) => {
            if (e.isComposing || (e as unknown as { keyCode?: number }).keyCode === 229) return;
          }}
          className="h-7 px-2 rounded-ctl bg-inset border border-rule text-code font-mono text-ink placeholder:text-ink-muted focus:outline-none focus:border-rule-strong"
        />
      </label>

      <span className="text-meta text-ink-dim leading-snug">{strings.acpLocalHint}</span>

      <Button
        variant="boxed"
        size="field"
        block
        disabled={fetching || !hasCommand}
        onClick={onProbe}
        className="flex items-center justify-center gap-1.5"
      >
        {fetching ? <SpinnerGlyph size={12} className="animate-spin" /> : <CheckGlyph size={12} />}
        <span>{fetching ? strings.acpTesting : strings.acpTestAction}</span>
      </Button>

      {probeSuccess && (
        <div className="p-2 rounded-ctl bg-inset border border-rule text-row leading-snug text-ink break-words">
          {probeSuccess}
        </div>
      )}

      {errorMsg && (
        <div role="alert" className="p-2 rounded-ctl bg-inset border border-rule text-row leading-snug text-measure-coral break-words">
          {errorMsg}
        </div>
      )}

      {draft.modelsCache.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-meta text-ink-dim">{strings.modelLabel}</span>
          <ModelPicker
            models={draft.modelsCache}
            value={draft.model}
            strings={strings}
            onChange={(modelId) => onChangeDraft({ model: modelId })}
          />
        </div>
      )}

      <Button variant="primary" size="field" block disabled={!hasCommand || fetching} onClick={onSave}>
        {strings.saveConfig}
      </Button>
    </>
  );
}
