import type { AgentRunLog } from "./engine/run-log";
import {
  openAgentDb,
  STORE_CONFIG,
  STORE_IMAGES,
  STORE_LOGS,
  STORE_THREADS,
  txDelete,
  txGet,
  txGetAll,
  txPut
} from "./agent-db";
import {
  changeVaultPassphrase,
  deleteStoredSecret,
  disableVaultPassphrase,
  enableVaultPassphrase,
  getVaultStatus,
  listStoredSecretIds,
  lockVault,
  resetVault,
  sealSecret,
  unlockVault,
  unsealSecret,
  type VaultError,
  type VaultStatus
} from "./secret-vault";
import {
  createEmptyTranscript,
  createSessionId,
  isTranscriptState,
  transcriptFromHistory,
  type TranscriptState
} from "./engine/transcript";

export type ProviderId = "openai" | "anthropic" | "deepseek" | "gemini" | "openrouter" | "custom" | "acp";
export type AcpPresetId = "antigravity" | "codex" | "deepseek" | "opencode" | "custom";
export type PromptCacheKeyMode = "auto" | "always" | "never";
export type ReasoningReplayMode = "auto" | "always" | "never";

export interface AcpPresetSpec {
  id: AcpPresetId;
  command: string;
  args: string[];
  defaultLabel: string;
}

export const ACP_PRESETS: Record<AcpPresetId, AcpPresetSpec> = {
  antigravity: { id: "antigravity", command: "agy", args: ["acp"], defaultLabel: "Antigravity" },
  codex: { id: "codex", command: "codex-acp", args: [], defaultLabel: "Codex" },
  deepseek: { id: "deepseek", command: "dsh", args: ["--profile", "acp"], defaultLabel: "DeepSeek Harness" },
  opencode: { id: "opencode", command: "opencode", args: ["acp"], defaultLabel: "OpenCode" },
  custom: { id: "custom", command: "", args: [], defaultLabel: "Custom ACP" }
};

export interface FetchedModel {
  id: string;
  label: string;
  vision: boolean;
  contextWindow?: number;
}

export interface ProviderProfile {
  profileId: string;
  label: string;
  provider: ProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
  contextWindowOverride?: number;
  modelsCache: FetchedModel[];
  modelsFetchedAt: number;
  enabled?: boolean;
  longCacheRetention?: boolean;
  promptCacheKeyMode?: PromptCacheKeyMode;
  reasoningReplay?: ReasoningReplayMode;
  extendedThinking?: boolean;
  apiKeyStored?: boolean;
  apiKeyCleared?: boolean;
  acpPreset?: AcpPresetId;
  acpCommand?: string;
  acpArgs?: string[];
  acpCwd?: string;
}

export interface ByokConfig {
  id: "byok";
  provider: ProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
  contextWindowOverride?: number;
  modelsCache: FetchedModel[];
  modelsFetchedAt: number;
  activeProfileId?: string;
  profiles?: ProviderProfile[];
  longCacheRetention?: boolean;
  promptCacheKeyMode?: PromptCacheKeyMode;
  reasoningReplay?: ReasoningReplayMode;
  extendedThinking?: boolean;
  acpPreset?: AcpPresetId;
  acpCommand?: string;
  acpArgs?: string[];
  acpCwd?: string;
}

export interface ToolTraceStep {
  id: string;
  tool: string;
  status: "running" | "done" | "error";
  durationMs?: number;
  detail?: string;
  input?: string;
  output?: string;
}

export interface TurnUsage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedTokens?: number;
  cacheWriteTokens?: number;
  lastInputTokens?: number;
  contextLimit?: number;
}

export type TurnTimelineItem =
  | { id: string; kind: "thinking"; round: number; text: string }
  | { id: string; kind: "tool"; round: number; step: ToolTraceStep }
  | { id: string; kind: "text"; round: number; text: string };

export interface TurnReceipt {
  added: number;
  removed: number;
  modified: number;
  tokens: number;
  check?: { errorCount: number; warningCount: number };
}

export interface SubAgentRunSummary {
  id: string;
  name: string;
  targetId?: string;
  pageId: string;
  isNewElement?: boolean;
  status: "running" | "waiting" | "done" | "error" | "stopped" | "reverted";
  stepText: string;
  steps: string[];
  summary?: string;
  error?: string;
  receipt?: TurnReceipt;
  usage?: TurnUsage;
  scopedReceiptId?: string;
  colorIndex?: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
  timeline?: TurnTimelineItem[];
  durationMs?: number;
  runLogId?: string;
  createdAt: number;
  selectedIds?: string[];
  imageCount?: number;
  traces?: ToolTraceStep[];
  usage?: TurnUsage;
  turnSummary?: string;
  receipt?: TurnReceipt;
  subAgents?: SubAgentRunSummary[];
  scopedReceiptId?: string;
  pausedAtLimit?: boolean;
  error?: string;
}

export interface ThreadRecord {
  fileId: string;
  messages: ChatMessage[];
  transcript?: TranscriptState;
  imageIds?: string[];
  schema?: 2;
  updatedAt: number;
}

interface StoredImageRecord {
  id: string;
  dataUrl: string;
}

export const DEFAULT_ENDPOINTS: Record<ProviderId, string> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  deepseek: "https://api.deepseek.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  openrouter: "https://openrouter.ai/api/v1",
  custom: "",
  acp: ""
};

export function isAcpProfile(profile: Pick<ProviderProfile, "provider">): boolean {
  return profile.provider === "acp";
}

export function isProfileConfigured(
  profile: Pick<ProviderProfile, "provider" | "model" | "modelsCache" | "acpCommand">
): boolean {
  if (profile.provider === "acp") return Boolean(profile.acpCommand?.trim());
  return profile.modelsCache.length > 0 && Boolean(profile.model);
}

export function formatAcpCommandLine(
  profile: Pick<ProviderProfile, "acpCommand" | "acpArgs">
): string {
  const cmd = profile.acpCommand?.trim() ?? "";
  const args = Array.isArray(profile.acpArgs) ? profile.acpArgs.filter(Boolean) : [];
  return [cmd, ...args].filter(Boolean).join(" ");
}

export function defaultByokConfig(): ByokConfig {
  return {
    id: "byok",
    provider: "openrouter",
    baseUrl: DEFAULT_ENDPOINTS.openrouter,
    apiKey: "",
    model: "",
    modelsCache: [],
    modelsFetchedAt: 0
  };
}

export const IMG_REF_PREFIX = "fish-img:";
const MAX_STORED_LOGS = 30;

const memConfig = new Map<string, ByokConfig>();
const memThreads = new Map<string, ThreadRecord>();
const memLogs = new Map<string, AgentRunLog>();
const memImages = new Map<string, string>();

function normalizeModelsCache(raw: FetchedModel[] | undefined): FetchedModel[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((m) => ({
    id: m.id,
    label: m.label,
    vision: m.vision !== false,
    ...(typeof m.contextWindow === "number" && m.contextWindow > 0 ? { contextWindow: m.contextWindow } : {})
  }));
}

function normalizeProviderId(raw: unknown): { provider: ProviderId; legacyBaseUrl?: string } {
  if (raw === "ollama") return { provider: "custom", legacyBaseUrl: "http://localhost:11434/v1" };
  if (
    raw === "openai" ||
    raw === "anthropic" ||
    raw === "deepseek" ||
    raw === "gemini" ||
    raw === "openrouter" ||
    raw === "custom" ||
    raw === "acp"
  ) {
    return { provider: raw };
  }
  return { provider: defaultByokConfig().provider };
}

function normalizeAcpPreset(raw: unknown): AcpPresetId | undefined {
  if (raw === "antigravity" || raw === "codex" || raw === "deepseek" || raw === "opencode" || raw === "custom") return raw;
  return undefined;
}

function hydrateProfile(raw: Partial<ProviderProfile> & { primaryModel?: string }, fallbackId: string): ProviderProfile {
  const base = defaultByokConfig();
  const { provider, legacyBaseUrl } = normalizeProviderId(raw.provider);
  const acpPreset = normalizeAcpPreset(raw.acpPreset);
  const acpArgs = Array.isArray(raw.acpArgs) ? raw.acpArgs.filter((a): a is string => typeof a === "string") : undefined;
  return {
    profileId: typeof raw.profileId === "string" && raw.profileId ? raw.profileId : fallbackId,
    label: typeof raw.label === "string" ? raw.label : "",
    provider,
    baseUrl: raw.baseUrl ?? legacyBaseUrl ?? DEFAULT_ENDPOINTS[provider] ?? base.baseUrl,
    apiKey: raw.apiKey ?? "",
    model: raw.model || raw.primaryModel || (provider === "acp" ? "acp" : ""),
    ...(typeof raw.contextWindowOverride === "number" && raw.contextWindowOverride > 0
      ? { contextWindowOverride: raw.contextWindowOverride }
      : {}),
    modelsCache: normalizeModelsCache(raw.modelsCache),
    modelsFetchedAt: typeof raw.modelsFetchedAt === "number" ? raw.modelsFetchedAt : 0,
    ...(raw.enabled === false ? { enabled: false } : {}),
    ...(raw.longCacheRetention === true ? { longCacheRetention: true } : {}),
    ...(raw.promptCacheKeyMode === "auto" || raw.promptCacheKeyMode === "always" || raw.promptCacheKeyMode === "never"
      ? { promptCacheKeyMode: raw.promptCacheKeyMode }
      : {}),
    ...(raw.reasoningReplay === "auto" || raw.reasoningReplay === "always" || raw.reasoningReplay === "never"
      ? { reasoningReplay: raw.reasoningReplay }
      : {}),
    ...(raw.extendedThinking === true ? { extendedThinking: true } : {}),
    ...(raw.apiKeyStored === true ? { apiKeyStored: true } : {}),
    ...(raw.apiKeyCleared === true ? { apiKeyCleared: true } : {}),
    ...(acpPreset ? { acpPreset } : {}),
    ...(typeof raw.acpCommand === "string" && raw.acpCommand.trim() ? { acpCommand: raw.acpCommand.trim() } : {}),
    ...(acpArgs && acpArgs.length > 0 ? { acpArgs } : {}),
    ...(typeof raw.acpCwd === "string" && raw.acpCwd.trim() ? { acpCwd: raw.acpCwd.trim() } : {})
  };
}

export function isProfileEnabled(profile: Pick<ProviderProfile, "enabled">): boolean {
  return profile.enabled !== false;
}

function hasConfiguredData(
  raw: Pick<ByokConfig, "provider" | "baseUrl" | "apiKey" | "model" | "modelsCache" | "acpCommand">
): boolean {
  return Boolean(
    raw.apiKey.trim() ||
    raw.modelsCache.length > 0 ||
    raw.model ||
    raw.acpCommand?.trim() ||
    raw.provider !== "openrouter" ||
    raw.baseUrl !== DEFAULT_ENDPOINTS.openrouter
  );
}

export function listProfiles(cfg: ByokConfig): ProviderProfile[] {
  if (Array.isArray(cfg.profiles)) return cfg.profiles;
  if (!hasConfiguredData(cfg)) return [];
  return [
    hydrateProfile(
      {
        profileId: cfg.activeProfileId || "default",
        label: "",
        provider: cfg.provider,
        baseUrl: cfg.baseUrl,
        apiKey: cfg.apiKey,
        model: cfg.model,
        contextWindowOverride: cfg.contextWindowOverride,
        modelsCache: cfg.modelsCache,
        modelsFetchedAt: cfg.modelsFetchedAt,
        ...(cfg.longCacheRetention ? { longCacheRetention: true } : {}),
        ...(cfg.promptCacheKeyMode ? { promptCacheKeyMode: cfg.promptCacheKeyMode } : {}),
        ...(cfg.reasoningReplay ? { reasoningReplay: cfg.reasoningReplay } : {}),
        ...(cfg.extendedThinking ? { extendedThinking: true } : {})
      },
      "default"
    )
  ];
}

function applyProfileToTop(cfg: ByokConfig, active: ProviderProfile | undefined, profiles: ProviderProfile[]): ByokConfig {
  const base = defaultByokConfig();
  if (!active) {
    return {
      ...base,
      activeProfileId: undefined,
      profiles
    };
  }
  return {
    id: "byok",
    provider: active.provider,
    baseUrl: active.baseUrl,
    apiKey: active.apiKey,
    model: active.model,
    ...(active.contextWindowOverride ? { contextWindowOverride: active.contextWindowOverride } : {}),
    modelsCache: active.modelsCache,
    modelsFetchedAt: active.modelsFetchedAt,
    activeProfileId: active.profileId,
    profiles,
    ...(active.longCacheRetention ? { longCacheRetention: true } : {}),
    ...(active.promptCacheKeyMode ? { promptCacheKeyMode: active.promptCacheKeyMode } : {}),
    ...(active.reasoningReplay ? { reasoningReplay: active.reasoningReplay } : {}),
    ...(active.extendedThinking ? { extendedThinking: true } : {}),
    ...(active.acpPreset ? { acpPreset: active.acpPreset } : {}),
    ...(active.acpCommand ? { acpCommand: active.acpCommand } : {}),
    ...(active.acpArgs ? { acpArgs: active.acpArgs } : {}),
    ...(active.acpCwd ? { acpCwd: active.acpCwd } : {})
  };
}

export function selectActiveProfile(cfg: ByokConfig, profileId: string, modelOverride?: string): ByokConfig {
  const current = listProfiles(cfg);
  const profiles = current.map((p) =>
    p.profileId === profileId
      ? { ...p, enabled: true, ...(modelOverride !== undefined ? { model: modelOverride } : {}) }
      : p
  );
  const candidate = profiles.find((p) => p.profileId === profileId);
  const active = candidate ?? profiles.find(isProfileEnabled);
  return applyProfileToTop(cfg, active, profiles);
}

export function upsertProfileInConfig(cfg: ByokConfig, profile: ProviderProfile, activate = true): ByokConfig {
  const clean = hydrateProfile(profile, profile.profileId || `p_${Date.now().toString(36)}`);
  const existing = listProfiles(cfg);
  const idx = existing.findIndex((p) => p.profileId === clean.profileId);
  const profiles = idx >= 0 ? existing.map((p, i) => (i === idx ? clean : p)) : [...existing, clean];
  const nextActiveId =
    activate && isProfileEnabled(clean)
      ? clean.profileId
      : cfg.activeProfileId ?? profiles.find(isProfileEnabled)?.profileId;
  const matched = profiles.find((p) => p.profileId === nextActiveId);
  const active = matched && isProfileEnabled(matched) ? matched : profiles.find(isProfileEnabled);
  return applyProfileToTop(cfg, active, profiles);
}

export function updateActiveProfile(cfg: ByokConfig, patch: Partial<ProviderProfile>): ByokConfig {
  const existing = listProfiles(cfg);
  const activeId = cfg.activeProfileId ?? existing[0]?.profileId ?? "default";
  const current = existing.find((p) => p.profileId === activeId);
  const merged = hydrateProfile(
    {
      ...(current ?? {
        profileId: activeId,
        label: "",
        provider: cfg.provider,
        baseUrl: cfg.baseUrl,
        apiKey: cfg.apiKey,
        model: cfg.model,
        contextWindowOverride: cfg.contextWindowOverride,
        modelsCache: cfg.modelsCache,
        modelsFetchedAt: cfg.modelsFetchedAt,
        ...(cfg.longCacheRetention ? { longCacheRetention: true } : {}),
        ...(cfg.promptCacheKeyMode ? { promptCacheKeyMode: cfg.promptCacheKeyMode } : {}),
        ...(cfg.reasoningReplay ? { reasoningReplay: cfg.reasoningReplay } : {}),
        ...(cfg.extendedThinking ? { extendedThinking: true } : {})
      }),
      ...patch
    },
    activeId
  );
  return upsertProfileInConfig(cfg, merged, true);
}

export function removeProfileFromConfig(cfg: ByokConfig, profileId: string): ByokConfig {
  const profiles = listProfiles(cfg).filter((p) => p.profileId !== profileId);
  const matched = profiles.find((p) => p.profileId === cfg.activeProfileId);
  const active = matched && isProfileEnabled(matched) ? matched : profiles.find(isProfileEnabled);
  return applyProfileToTop(cfg, active, profiles);
}

export function setProfileEnabled(cfg: ByokConfig, profileId: string, enabled: boolean): ByokConfig {
  const profiles = listProfiles(cfg).map((p) =>
    p.profileId === profileId ? { ...p, ...(enabled ? { enabled: undefined } : { enabled: false }) } : p
  );
  const matched = profiles.find((p) => p.profileId === cfg.activeProfileId);
  const active =
    matched && isProfileEnabled(matched)
      ? matched
      : profiles.find(isProfileEnabled);
  return applyProfileToTop(cfg, active, profiles);
}

function hydrateConfig(raw: Partial<ByokConfig> & { primaryModel?: string }): ByokConfig {
  const base = defaultByokConfig();
  if (Array.isArray(raw.profiles)) {
    const profiles = raw.profiles.map((p, idx) => hydrateProfile(p, `p_${idx}`));
    const matched = profiles.find((p) => p.profileId === raw.activeProfileId);
    const active = matched && isProfileEnabled(matched) ? matched : profiles.find(isProfileEnabled);
    return applyProfileToTop(base, active, profiles);
  }
  const single = hydrateProfile(raw, "default");
  if (!hasConfiguredData(single)) return defaultByokConfig();
  return applyProfileToTop(base, isProfileEnabled(single) ? single : undefined, [single]);
}

function stripRuntimeProfile(profile: ProviderProfile): ProviderProfile {
  const { apiKeyStored: _stored, apiKeyCleared: _cleared, apiKey: _key, ...rest } = profile;
  void _stored;
  void _cleared;
  void _key;
  return { ...rest, apiKey: "" };
}

export function sanitizeByokConfigForStorage(cfg: ByokConfig): ByokConfig {
  return {
    ...cfg,
    apiKey: "",
    profiles: listProfiles(cfg).map(stripRuntimeProfile)
  };
}

async function writePersistedByokConfig(record: ByokConfig): Promise<void> {
  memConfig.set("byok", record);
  try {
    const db = await openAgentDb();
    if (db) await txPut(db, STORE_CONFIG, record);
  } catch {
  }
}

async function readPersistedByokConfig(): Promise<Partial<ByokConfig> | undefined> {
  const db = await openAgentDb().catch(() => null);
  if (db) {
    try {
      const row = await txGet<Partial<ByokConfig>>(db, STORE_CONFIG, "byok");
      return row;
    } catch {
      return undefined;
    }
  }
  return memConfig.get("byok");
}

export async function loadByokConfig(): Promise<ByokConfig> {
  try {
    const raw = await readPersistedByokConfig();
    if (!raw) return defaultByokConfig();
    const hydrated = hydrateConfig(raw);
    const status = await getVaultStatus();
    const storedIds = await listStoredSecretIds();
    let migrated = false;
    const resolved: ProviderProfile[] = [];
    for (const profile of listProfiles(hydrated)) {
      const plain = (profile.apiKey ?? "").trim();
      if (plain) {
        const sealed = await sealSecret(profile.profileId, plain);
        if (sealed) storedIds.add(profile.profileId);
        migrated = true;
        resolved.push({ ...profile, apiKey: plain, apiKeyStored: true });
        continue;
      }
      if (storedIds.has(profile.profileId)) {
        let key = "";
        if (!(status.mode === "passphrase" && status.locked)) {
          key = (await unsealSecret(profile.profileId)) ?? "";
        }
        resolved.push({ ...profile, apiKey: key, apiKeyStored: true });
        continue;
      }
      const { apiKeyStored: _stored, apiKeyCleared: _cleared, ...rest } = profile;
      void _stored;
      void _cleared;
      resolved.push(rest);
    }
    const active =
      resolved.find((p) => p.profileId === hydrated.activeProfileId && isProfileEnabled(p)) ??
      resolved.find(isProfileEnabled);
    const next: ByokConfig = {
      ...hydrated,
      profiles: resolved,
      apiKey: active?.apiKey ?? ""
    };
    if (migrated) {
      await writePersistedByokConfig(sanitizeByokConfigForStorage(next));
    }
    return next;
  } catch {
    return defaultByokConfig();
  }
}

function normalizeEndpoint(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

function endpointMoved(previous: ProviderProfile | undefined, next: ProviderProfile): boolean {
  if (!previous) return false;
  return (
    previous.provider !== next.provider ||
    normalizeEndpoint(previous.baseUrl) !== normalizeEndpoint(next.baseUrl)
  );
}

async function previousPersistedProfiles(): Promise<ProviderProfile[]> {
  const raw = await readPersistedByokConfig();
  if (!raw) return [];
  try {
    return listProfiles(hydrateConfig(raw));
  } catch {
    return [];
  }
}

async function persistByokConfig(cfg: ByokConfig): Promise<void> {
  const profiles = listProfiles(cfg);
  const profileIds = new Set(profiles.map((p) => p.profileId));
  const storedIds = await listStoredSecretIds();
  const previous = await previousPersistedProfiles();
  for (const profile of profiles) {
    const key = (profile.apiKey ?? "").trim();
    const moved = endpointMoved(
      previous.find((p) => p.profileId === profile.profileId),
      profile
    );
    if (key) {
      const sealed = await sealSecret(profile.profileId, key);
      if (sealed) storedIds.add(profile.profileId);
    } else if ((moved || profile.apiKeyCleared) && storedIds.has(profile.profileId)) {
      await deleteStoredSecret(profile.profileId);
      storedIds.delete(profile.profileId);
    }
  }
  for (const id of [...storedIds]) {
    if (!profileIds.has(id)) await deleteStoredSecret(id);
  }
  await writePersistedByokConfig(sanitizeByokConfigForStorage(cfg));
}

let configWriteChain: Promise<void> = Promise.resolve();

export function saveByokConfig(cfg: ByokConfig): Promise<void> {
  configWriteChain = configWriteChain.then(() => persistByokConfig(cfg)).catch(() => {});
  return configWriteChain;
}

export { getVaultStatus, MIN_PASSPHRASE_LENGTH } from "./secret-vault";
export type { VaultError, VaultStatus } from "./secret-vault";

export async function unlockApiVault(passphrase: string): Promise<boolean> {
  return unlockVault(passphrase);
}

export function lockApiVault(): void {
  lockVault();
}

export async function enableApiPassphrase(passphrase: string): Promise<VaultError | null> {
  return enableVaultPassphrase(passphrase);
}

export async function changeApiPassphrase(current: string, next: string): Promise<VaultError | null> {
  return changeVaultPassphrase(current, next);
}

export async function disableApiPassphrase(current: string): Promise<VaultError | null> {
  return disableVaultPassphrase(current);
}

export async function resetApiVault(): Promise<void> {
  await resetVault();
}

function hashStorageId(value: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < value.length; i += 1) {
    const c = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 + c, 2654435761) >>> 0;
  }
  return `${value.length.toString(36)}_${h1.toString(36)}_${h2.toString(36)}`;
}

export function splitTranscriptImagesForStorage(
  transcript: TranscriptState,
  namespace = ""
): { stored: TranscriptState; images: StoredImageRecord[] } {
  const images: StoredImageRecord[] = [];
  const seen = new Set<string>();
  const stored: TranscriptState = {
    ...transcript,
    messages: transcript.messages.map((m) => {
      if (m.role !== "user" || !m.images || m.images.length === 0) return m;
      const mapped = m.images.map((img) => {
        if (!img.startsWith("data:") || img.length <= 2048) return img;
        const rawId = hashStorageId(img);
        const id = namespace ? `${namespace}_${rawId}` : rawId;
        if (!seen.has(id)) {
          seen.add(id);
          images.push({ id, dataUrl: img });
        }
        return `${IMG_REF_PREFIX}${id}`;
      });
      return { ...m, images: mapped };
    })
  };
  return { stored, images };
}

export function rehydrateTranscriptImages(
  transcript: TranscriptState,
  lookup: (id: string) => string | undefined
): TranscriptState {
  return {
    ...transcript,
    messages: transcript.messages.map((m) => {
      if (m.role !== "user" || !m.images || m.images.length === 0) return m;
      const resolved: string[] = [];
      for (const img of m.images) {
        if (img.startsWith(IMG_REF_PREFIX)) {
          const found = lookup(img.slice(IMG_REF_PREFIX.length));
          if (found) resolved.push(found);
        } else {
          resolved.push(img);
        }
      }
      return {
        role: "user",
        content: m.content,
        ...(resolved.length > 0 ? { images: resolved } : {})
      };
    })
  };
}

export async function putStoredImage(rec: StoredImageRecord): Promise<void> {
  memImages.set(rec.id, rec.dataUrl);
  try {
    const db = await openAgentDb();
    if (db) await txPut(db, STORE_IMAGES, rec);
  } catch {
  }
}

export async function deleteStoredImage(id: string): Promise<void> {
  memImages.delete(id);
  try {
    const db = await openAgentDb();
    if (db) await txDelete(db, STORE_IMAGES, id);
  } catch {
  }
}

export async function readStoredImages(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const missing: string[] = [];
  for (const id of ids) {
    const mem = memImages.get(id);
    if (mem !== undefined) out.set(id, mem);
    else missing.push(id);
  }
  if (missing.length > 0) {
    try {
      const db = await openAgentDb();
      if (db) {
        for (const id of missing) {
          const rec = await txGet<StoredImageRecord>(db, STORE_IMAGES, id);
          if (rec?.dataUrl) out.set(id, rec.dataUrl);
        }
      }
    } catch {
    }
  }
  return out;
}

async function persistThreadSession(
  fileId: string,
  messages: ChatMessage[],
  transcript: TranscriptState
): Promise<void> {
  const namespace = `f_${hashStorageId(fileId)}`;
  const { stored, images } = splitTranscriptImagesForStorage(transcript, namespace);
  const referenced = new Set<string>();
  for (const img of images) {
    await putStoredImage(img);
    referenced.add(img.id);
  }
  for (const m of stored.messages) {
    if (m.role !== "user" || !m.images) continue;
    for (const img of m.images) {
      if (img.startsWith(IMG_REF_PREFIX)) referenced.add(img.slice(IMG_REF_PREFIX.length));
    }
  }
  const prev = await readThreadRecord(fileId);
  for (const id of prev?.imageIds ?? []) {
    if (!referenced.has(id)) await deleteStoredImage(id);
  }
  await writeThreadRecord({
    fileId,
    messages: messages.slice(-60),
    transcript: stored,
    imageIds: [...referenced],
    schema: 2,
    updatedAt: Date.now()
  });
}

async function readThreadRecord(fileId: string): Promise<ThreadRecord | undefined> {
  try {
    const db = await openAgentDb();
    if (!db) return memThreads.get(fileId);
    const row = await txGet<ThreadRecord>(db, STORE_THREADS, fileId);
    return row ?? memThreads.get(fileId);
  } catch {
    return memThreads.get(fileId);
  }
}

async function writeThreadRecord(rec: ThreadRecord): Promise<void> {
  memThreads.set(rec.fileId, rec);
  try {
    const db = await openAgentDb();
    if (db) await txPut(db, STORE_THREADS, rec);
  } catch {
  }
}

export async function loadThread(fileId: string): Promise<ChatMessage[]> {
  return (await readThreadRecord(fileId))?.messages ?? [];
}

export async function loadThreadSession(
  fileId: string
): Promise<{ messages: ChatMessage[]; transcript: TranscriptState }> {
  const rec = await readThreadRecord(fileId);
  const messages = rec?.messages ?? [];
  const stored = rec?.transcript;
  let transcript: TranscriptState = isTranscriptState(stored)
    ? {
        ...stored,
        version: 1 as const,
        sessionId: stored.sessionId || createSessionId(),
        messages: Array.isArray(stored.messages) ? stored.messages : []
      }
    : messages.length > 0
      ? transcriptFromHistory(messages)
      : createEmptyTranscript();
  const refIds = new Set<string>();
  for (const m of transcript.messages) {
    if (m.role !== "user" || !m.images) continue;
    for (const img of m.images) {
      if (img.startsWith(IMG_REF_PREFIX)) refIds.add(img.slice(IMG_REF_PREFIX.length));
    }
  }
  if (refIds.size > 0) {
    const images = await readStoredImages([...refIds]);
    transcript = rehydrateTranscriptImages(transcript, (id) => images.get(id));
  }
  return { messages, transcript };
}

export async function saveThread(fileId: string, messages: ChatMessage[]): Promise<void> {
  const existing = await readThreadRecord(fileId);
  const transcript =
    existing && isTranscriptState(existing.transcript)
      ? existing.transcript
      : messages.length > 0
        ? transcriptFromHistory(messages)
        : createEmptyTranscript();
  await persistThreadSession(fileId, messages, transcript);
}

export async function saveThreadSession(
  fileId: string,
  session: { messages: ChatMessage[]; transcript: TranscriptState }
): Promise<void> {
  await persistThreadSession(fileId, session.messages, session.transcript);
}

export async function saveRunLog(log: AgentRunLog): Promise<void> {
  memLogs.set(log.id, log);
  if (memLogs.size > MAX_STORED_LOGS) {
    const oldest = [...memLogs.values()].sort((a, b) => a.startedAt - b.startedAt)[0];
    if (oldest) memLogs.delete(oldest.id);
  }
  try {
    const db = await openAgentDb();
    if (!db) return;
    await txPut(db, STORE_LOGS, log);
    const all = await txGetAll<AgentRunLog>(db, STORE_LOGS);
    if (all.length > MAX_STORED_LOGS) {
      const stale = all.sort((a, b) => a.startedAt - b.startedAt).slice(0, all.length - MAX_STORED_LOGS);
      for (const item of stale) await txDelete(db, STORE_LOGS, item.id);
    }
  } catch {
  }
}

export async function loadRunLogs(fileId?: string): Promise<AgentRunLog[]> {
  let list: AgentRunLog[] = [];
  try {
    const db = await openAgentDb();
    list = db ? await txGetAll<AgentRunLog>(db, STORE_LOGS) : [...memLogs.values()];
  } catch {
    list = [...memLogs.values()];
  }
  const filtered = fileId ? list.filter((l) => l.fileId === fileId) : list;
  return filtered.sort((a, b) => b.startedAt - a.startedAt);
}

export async function loadRunLogById(id: string): Promise<AgentRunLog | undefined> {
  const cached = memLogs.get(id);
  if (cached) return cached;
  try {
    const db = await openAgentDb();
    if (!db) return undefined;
    return await txGet<AgentRunLog>(db, STORE_LOGS, id);
  } catch {
    return undefined;
  }
}
