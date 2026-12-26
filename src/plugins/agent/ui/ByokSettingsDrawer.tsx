import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import { useState } from "../../_host";
import { CheckGlyph, ChevronDownGlyph, PencilGlyph, PlusGlyph, SpinnerGlyph, TrashGlyph } from "../../_shared/glyphs";
import type { AgentStrings } from "../i18n";
import { probeAcpAgent } from "../engine/acp-runner";
import {
  ACP_PRESETS,
  DEFAULT_ENDPOINTS,
  formatAcpCommandLine,
  isAcpProfile,
  isProfileConfigured,
  isProfileEnabled,
  listProfiles,
  removeProfileFromConfig,
  setProfileEnabled,
  upsertProfileInConfig,
  type AcpPresetId,
  type ByokConfig,
  type ProviderId,
  type ProviderProfile,
  type VaultStatus
} from "../storage";
import { AcpProfileFields } from "./AcpProfileFields";
import { ApiVaultPanel } from "./ApiVaultPanel";
import { formatNetworkError } from "../transport/cors-guard";
import {
  fetchAvailableModels,
  pickDefaultModel
} from "../transport/models";
import { ModelPicker } from "./ModelPicker";

interface ByokSettingsDrawerProps {
  context: PluginHostContext;
  strings: AgentStrings;
  config: ByokConfig;
  vault: VaultStatus;
  onChangeConfig: (next: ByokConfig) => void;
  onRefreshVault: () => Promise<void>;
  onClose: () => void;
}

const PROVIDERS: ProviderId[] = ["openai", "anthropic", "deepseek", "gemini", "openrouter", "custom", "acp"];

function makeNewProfile(): ProviderProfile {
  return {
    profileId: `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    label: "",
    provider: "openrouter",
    baseUrl: DEFAULT_ENDPOINTS.openrouter,
    apiKey: "",
    model: "",
    modelsCache: [],
    modelsFetchedAt: 0
  };
}

function initialDraftFor(config: ByokConfig): ProviderProfile {
  const profiles = listProfiles(config);
  const active = profiles.find((p) => p.profileId === config.activeProfileId) ?? profiles[0];
  return active ? { ...active, apiKey: "", apiKeyCleared: false } : makeNewProfile();
}

export function ByokSettingsDrawer({
  context,
  strings,
  config,
  vault,
  onChangeConfig,
  onRefreshVault,
  onClose
}: ByokSettingsDrawerProps) {
  const { Button } = context.ui;
  const profiles = listProfiles(config);
  const [editingId, setEditingId] = useState<string | null>(() => (profiles.length > 0 ? null : "__new__"));
  const [draft, setDraft] = useState<ProviderProfile>(() => initialDraftFor(config));
  const [fetching, setFetching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [probeSuccess, setProbeSuccess] = useState<string | null>(null);

  const startAdd = () => {
    setDraft(makeNewProfile());
    setEditingId("__new__");
    setErrorMsg(null);
    setProbeSuccess(null);
  };

  const startEdit = (profile: ProviderProfile) => {
    setDraft({ ...profile, apiKey: "", apiKeyCleared: false });
    setEditingId(profile.profileId);
    setErrorMsg(null);
    setProbeSuccess(null);
  };

  const existingProfileFor = (profile: ProviderProfile) =>
    profiles.find((p) => p.profileId === profile.profileId);

  const normalizeEndpoint = (value: string) => value.trim().replace(/\/+$/, "");

  const endpointChangedFor = (profile: ProviderProfile) => {
    const existing = existingProfileFor(profile);
    if (!existing) return false;
    return (
      existing.provider !== profile.provider ||
      normalizeEndpoint(existing.baseUrl) !== normalizeEndpoint(profile.baseUrl)
    );
  };

  const effectiveKeyFor = (profile: ProviderProfile) => {
    if (endpointChangedFor(profile)) return profile.apiKey.trim();
    return profile.apiKey.trim() || existingProfileFor(profile)?.apiKey || "";
  };

  const handleProviderChange = (provider: ProviderId) => {
    if (provider === "acp") {
      const preset = ACP_PRESETS.antigravity;
      setDraft((prev) => ({
        ...prev,
        provider,
        label: prev.label.trim() ? prev.label : preset.defaultLabel,
        baseUrl: "",
        apiKey: "",
        model: "acp",
        modelsCache: [],
        modelsFetchedAt: 0,
        acpPreset: preset.id,
        acpCommand: preset.command,
        acpArgs: [...preset.args]
      }));
    } else {
      setDraft((prev) => ({
        ...prev,
        provider,
        baseUrl: DEFAULT_ENDPOINTS[provider],
        modelsCache: [],
        modelsFetchedAt: 0,
        model: "",
        apiKey: "",
        acpPreset: undefined,
        acpCommand: undefined,
        acpArgs: undefined,
        acpCwd: undefined
      }));
    }
    setErrorMsg(null);
    setProbeSuccess(null);
  };

  const handleAcpPresetChange = (presetId: AcpPresetId) => {
    const nextPreset = ACP_PRESETS[presetId];
    setDraft((prev) => {
      const prevPreset = prev.acpPreset ? ACP_PRESETS[prev.acpPreset] : undefined;
      const shouldReplaceLabel = !prev.label.trim() || prev.label.trim() === prevPreset?.defaultLabel;
      return {
        ...prev,
        acpPreset: presetId,
        acpCommand: nextPreset.command,
        acpArgs: [...nextPreset.args],
        label: shouldReplaceLabel ? nextPreset.defaultLabel : prev.label
      };
    });
    setErrorMsg(null);
    setProbeSuccess(null);
  };

  const handleProbeAcp = async () => {
    const cmd = draft.acpCommand?.trim() ?? "";
    if (!cmd) return;
    setFetching(true);
    setErrorMsg(null);
    setProbeSuccess(null);
    try {
      const res = await probeAcpAgent(context, cmd, draft.acpArgs ?? [], strings);
      if (res.ok) {
        const fetched = res.models ?? [];
        if (fetched.length > 0) {
          const hasCurrent = fetched.some((m) => m.id === draft.model);
          const nextModel = hasCurrent
            ? draft.model
            : res.currentModelId && fetched.some((m) => m.id === res.currentModelId)
              ? res.currentModelId
              : fetched[0].id;
          setDraft((prev) => ({
            ...prev,
            modelsCache: fetched,
            modelsFetchedAt: Date.now(),
            model: nextModel
          }));
        }
        setProbeSuccess(
          fetched.length > 0
            ? `${strings.acpConnected(res.agentLabel ?? cmd)} · ${strings.connectedModels(fetched.length)}`
            : strings.acpConnected(res.agentLabel ?? cmd)
        );
      } else {
        setErrorMsg(res.error ?? strings.acpStartFailed);
      }
    } finally {
      setFetching(false);
    }
  };

  const handleFetchModels = async (nextDraft = draft) => {
    const effectiveKey = effectiveKeyFor(nextDraft);
    if (!effectiveKey) return;
    setFetching(true);
    setErrorMsg(null);
    try {
      const models = await fetchAvailableModels({
        provider: nextDraft.provider,
        baseUrl: nextDraft.baseUrl,
        apiKey: effectiveKey
      });
      const fallbackModel = pickDefaultModel(models);
      const hasCurrent = models.some((m) => m.id === nextDraft.model);
      const nextModel = hasCurrent ? nextDraft.model : fallbackModel;
      const updated: ProviderProfile = {
        ...nextDraft,
        apiKey: effectiveKey,
        apiKeyStored: true,
        apiKeyCleared: false,
        modelsCache: models,
        modelsFetchedAt: Date.now(),
        model: nextModel
      };
      setDraft((prev) => ({
        ...prev,
        modelsCache: models,
        modelsFetchedAt: updated.modelsFetchedAt,
        model: nextModel,
        apiKeyStored: true,
        apiKeyCleared: false
      }));
      onChangeConfig(upsertProfileInConfig(config, updated, true));
      if (editingId === "__new__") setEditingId(updated.profileId);
    } catch (err) {
      setErrorMsg(formatNetworkError(err, strings));
    } finally {
      setFetching(false);
    }
  };

  const handleSave = () => {
    if (isAcpProfile(draft)) {
      const saved: ProviderProfile = {
        ...draft,
        model: draft.model?.trim() || "acp",
        apiKey: "",
        baseUrl: "",
        acpCommand: draft.acpCommand?.trim() ?? "",
        acpArgs: (draft.acpArgs ?? []).filter(Boolean),
        acpCwd: draft.acpCwd?.trim() || undefined
      };
      onChangeConfig(upsertProfileInConfig(config, saved, true));
      context.notify(strings.savedConfig);
      onClose();
      return;
    }
    const effectiveKey = effectiveKeyFor(draft);
    const cleared = !effectiveKey && (Boolean(draft.apiKeyCleared) || endpointChangedFor(draft));
    const saved: ProviderProfile = {
      ...draft,
      apiKey: effectiveKey,
      ...(cleared
        ? { apiKeyStored: false, apiKeyCleared: true }
        : effectiveKey
          ? { apiKeyStored: true, apiKeyCleared: false }
          : {})
    };
    onChangeConfig(upsertProfileInConfig(config, saved, true));
    context.notify(strings.savedConfig);
    onClose();
  };

  const handleClearKey = () => {
    const cleared: ProviderProfile = {
      ...draft,
      apiKey: "",
      apiKeyStored: false,
      apiKeyCleared: true,
      modelsCache: [],
      modelsFetchedAt: 0,
      model: ""
    };
    setDraft(cleared);
    if (profiles.some((p) => p.profileId === cleared.profileId)) {
      onChangeConfig(upsertProfileInConfig(config, cleared, cleared.profileId === config.activeProfileId));
    }
    setErrorMsg(null);
  };

  const invalidateCache = (patch: Partial<ProviderProfile>) => {
    setDraft((prev) => ({
      ...prev,
      ...patch,
      ...(patch.apiKey !== undefined && patch.apiKey.trim() ? { apiKeyCleared: false } : {}),
      modelsCache: [],
      modelsFetchedAt: 0,
      model: ""
    }));
    setErrorMsg(null);
  };

  if (editingId === null) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-3 font-sans bg-panel">
        <div className="shrink-0 flex items-center justify-between gap-2 pb-2 border-b border-rule">
          <span className="text-displaySm text-ink">{strings.byokTitle}</span>
          <Button variant="ghost" size="text" onClick={onClose}>
            {strings.backToChat}
          </Button>
        </div>

        <div className="shrink-0 flex flex-col gap-1.5" data-provider-list="true">
          {profiles.map((p) => {
            const isEnabled = isProfileEnabled(p);
            const isAcp = isAcpProfile(p);
            const isConfigured = isAcp
              ? isProfileConfigured(p)
              : Boolean(p.apiKey.trim() || p.apiKeyStored) && p.modelsCache.length > 0;
            const defaultProviderName = strings.providers[p.provider];
            const name = p.label.trim() || defaultProviderName;
            const detail = !isEnabled
              ? strings.providerDisabledTag
              : isConfigured
                ? isAcp
                  ? p.model && p.model !== "acp"
                    ? `${formatAcpCommandLine(p)} · ${p.model}`
                    : formatAcpCommandLine(p)
                  : p.model || strings.connectedModels(p.modelsCache.length)
                : strings.providerUnconfigured;
            return (
              <div
                key={p.profileId}
                data-provider-row={p.profileId}
                data-enabled={isEnabled ? "true" : "false"}
                className={`group shrink-0 rounded-ctl border border-rule hover:border-rule-strong bg-surface px-2.5 h-10 flex items-center justify-between gap-2 transition-colors${
                  isEnabled ? "" : " opacity-60"
                }`}
              >
                <div className="flex-1 min-w-0 flex items-center gap-1.5">
                  <span className="text-ui font-medium text-ink truncate shrink-0">{name}</span>
                  <span
                    className={`text-code font-mono truncate min-w-0 ${
                      !isEnabled || isConfigured ? "text-ink-muted" : "text-measure-coral"
                    }`}
                  >
                    · {detail}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    data-provider-edit={p.profileId}
                    title={strings.editAction}
                    aria-label={strings.editAction}
                    onClick={() => startEdit(p)}
                    className="w-6 h-6 rounded-ctl inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-raised transition-colors"
                  >
                    <PencilGlyph size={12} />
                  </button>
                  <button
                    type="button"
                    data-provider-delete={p.profileId}
                    title={strings.deleteAction}
                    aria-label={strings.deleteAction}
                    onClick={() => onChangeConfig(removeProfileFromConfig(config, p.profileId))}
                    className="w-6 h-6 rounded-ctl inline-flex items-center justify-center text-ink-muted hover:text-measure-coral hover:bg-raised transition-colors"
                  >
                    <TrashGlyph size={12} />
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isEnabled}
                    data-provider-toggle={p.profileId}
                    title={isEnabled ? strings.disableProvider : strings.enableProvider}
                    aria-label={isEnabled ? strings.disableProvider : strings.enableProvider}
                    onClick={() => onChangeConfig(setProfileEnabled(config, p.profileId, !isEnabled))}
                    className={`ml-1 w-[30px] h-[18px] rounded-full p-0.5 flex items-center transition-colors ${
                      isEnabled ? "bg-brand justify-end" : "bg-field-active justify-start"
                    }`}
                  >
                    <span className="fish-switch-thumb w-3.5 h-3.5 rounded-full block" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          data-add-provider="true"
          onClick={startAdd}
          className="h-9 shrink-0 px-3 rounded-ctl border border-dashed border-rule-strong hover:border-brand text-ui text-ink-dim hover:text-ink flex items-center justify-center gap-1.5 transition-colors"
        >
          <PlusGlyph size={12} />
          <span>{strings.addProvider}</span>
        </button>

        <ApiVaultPanel context={context} strings={strings} vault={vault} onRefresh={onRefreshVault} />
      </div>
    );
  }

  const hasModels = draft.modelsCache.length > 0;
  const endpointChanged = endpointChangedFor(draft);
  const showsStoredKey = Boolean(draft.apiKeyStored && !draft.apiKeyCleared && !endpointChanged);
  const keyPlaceholder = showsStoredKey
    ? vault.mode === "passphrase" && vault.locked
      ? strings.apiKeyLockedPlaceholder
      : strings.apiKeyStoredPlaceholder
    : endpointChanged
      ? strings.apiKeyEndpointChangedPlaceholder
      : strings.apiKeyPlaceholder;
  const formTitle =
    editingId === "__new__"
      ? profiles.length > 0
        ? strings.addProvider
        : strings.byokTitle
      : strings.editProvider;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-2.5 font-sans bg-panel">
      <div className="shrink-0 flex items-center justify-between gap-2 pb-1 border-b border-rule">
        <span className="text-displaySm text-ink">{formTitle}</span>
        <Button
          variant="boxed"
          size="text"
          onClick={() => {
            if (profiles.length > 0) setEditingId(null);
            else onClose();
          }}
        >
          {strings.backToChat}
        </Button>
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-meta text-ink-dim">{strings.providerNameLabel}</span>
        <input
          type="text"
          name="provider-label"
          value={draft.label}
          placeholder={strings.providers[draft.provider]}
          onInput={(e) => setDraft((prev) => ({ ...prev, label: (e.target as HTMLInputElement).value }))}
          onKeyDown={(e) => {
            if (e.isComposing || (e as unknown as { keyCode?: number }).keyCode === 229) return;
          }}
          className="h-7 px-2 rounded-ctl bg-inset border border-rule text-ui text-ink placeholder:text-ink-muted focus:outline-none focus:border-rule-strong"
        />
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-meta text-ink-dim">{strings.providerLabel}</span>
        <span className="relative flex items-center">
          <select
            value={draft.provider}
            onChange={(e) => handleProviderChange((e.target as HTMLSelectElement).value as ProviderId)}
            className="w-full appearance-none h-7 pl-2 pr-6 rounded-ctl bg-field border border-rule text-ui text-ink cursor-pointer focus:outline-none focus:border-rule-strong"
          >
            {PROVIDERS.map((p) => (
              <option key={p} value={p}>
                {strings.providers[p]}
              </option>
            ))}
          </select>
          <ChevronDownGlyph size={12} className="absolute right-2 pointer-events-none text-ink-dim" />
        </span>
      </label>

      {isAcpProfile(draft) ? (
        <AcpProfileFields
          context={context}
          strings={strings}
          draft={draft}
          fetching={fetching}
          probeSuccess={probeSuccess}
          errorMsg={errorMsg}
          onChangeDraft={(patch) => {
            setDraft((prev) => ({ ...prev, ...patch }));
            setErrorMsg(null);
            setProbeSuccess(null);
          }}
          onPresetChange={handleAcpPresetChange}
          onProbe={() => void handleProbeAcp()}
          onSave={handleSave}
        />
      ) : (
        <>
          <label className="flex flex-col gap-1">
            <span className="text-meta text-ink-dim">{strings.baseUrlLabel}</span>
            <input
              type="text"
              value={draft.baseUrl}
              onInput={(e) => invalidateCache({ baseUrl: (e.target as HTMLInputElement).value })}
              onKeyDown={(e) => {
                if (e.isComposing || (e as unknown as { keyCode?: number }).keyCode === 229) return;
              }}
              className="h-7 px-2 rounded-ctl bg-inset border border-rule text-code font-mono text-ink focus:outline-none focus:border-rule-strong"
            />
          </label>

          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-meta text-ink-dim">{strings.apiKeyLabel}</span>
              {(draft.apiKey || showsStoredKey) && (
                <button
                  type="button"
                  onClick={handleClearKey}
                  className="text-meta font-mono text-ink-muted hover:text-measure-coral transition-colors"
                >
                  {strings.clearKey}
                </button>
              )}
            </div>
            <input
              type="password"
              value={draft.apiKey}
              disabled={vault.mode === "passphrase" && vault.locked}
              placeholder={keyPlaceholder}
              onInput={(e) => invalidateCache({ apiKey: (e.target as HTMLInputElement).value })}
              onBlur={() => {
                if (effectiveKeyFor(draft) && draft.modelsCache.length === 0) {
                  void handleFetchModels(draft);
                }
              }}
              onKeyDown={(e) => {
                if (e.isComposing || (e as unknown as { keyCode?: number }).keyCode === 229) return;
              }}
              className="h-7 px-2 rounded-ctl bg-inset border border-rule text-code font-mono text-ink placeholder:text-ink-muted focus:outline-none focus:border-rule-strong disabled:opacity-60"
            />
            <span className="text-meta text-ink-dim leading-snug">
              {vault.mode === "unavailable" ? strings.vaultUnavailable : strings.apiKeyLocalHint}
            </span>
          </div>

          <Button
            variant="boxed"
            size="field"
            block
            disabled={fetching || !draft.apiKey.trim()}
            onClick={() => void handleFetchModels(draft)}
            className="flex items-center justify-center gap-1.5"
          >
            {fetching ? <SpinnerGlyph size={12} className="animate-spin" /> : <CheckGlyph size={12} />}
            <span>{fetching ? strings.testing : strings.testAndFetch}</span>
          </Button>

          {errorMsg && (
            <div role="alert" className="p-2 rounded-ctl bg-inset border border-rule text-row leading-snug text-measure-coral break-words">
              {errorMsg}
            </div>
          )}

          <div className="flex flex-col gap-1">
            <span className="text-meta text-ink-dim">{strings.modelLabel}</span>
            <ModelPicker
              models={draft.modelsCache}
              value={draft.model}
              strings={strings}
              onChange={(modelId) => {
                const next: ProviderProfile = { ...draft, model: modelId };
                setDraft(next);
                if (profiles.some((p) => p.profileId === next.profileId)) {
                  onChangeConfig(upsertProfileInConfig(config, next, true));
                }
              }}
            />
          </div>

          <Button variant="primary" size="field" block disabled={!hasModels || fetching} onClick={handleSave}>
            {strings.saveConfig}
          </Button>
        </>
      )}
    </div>
  );
}
