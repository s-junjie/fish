import { DEFAULT_ENDPOINTS, type ByokConfig, type FetchedModel, type ProviderId } from "../storage";
import { readJsonWithStatus } from "./sse-client";

const NON_CHAT_RE = /(?:embedding|embed|tts|whisper|moderation|dall-e|imagen|rerank|bge-|speech|audio-only|transcribe|sora|veo)/i;

function normalizeBaseUrl(provider: ProviderId, baseUrl: string): string {
  return (baseUrl.trim() || DEFAULT_ENDPOINTS[provider]).replace(/\/+$/, "");
}

function readPositiveInt(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= 4096 ? Math.floor(v) : undefined;
}

function annotateModel(
  id: string,
  displayName?: string,
  explicitVision?: boolean,
  contextWindow?: number
): FetchedModel {
  const vision = explicitVision ?? true;
  const label = displayName && displayName !== id ? `${displayName} (${id})` : id;
  return { id, label, vision, ...(contextWindow ? { contextWindow } : {}) };
}

export function inferContextWindow(provider: ProviderId, modelId: string): number {
  const id = modelId.toLowerCase();
  if (/gemini-(?:2|3|4)/.test(id) || provider === "gemini") return 1_000_000;
  if (/claude/.test(id) || provider === "anthropic") return 200_000;
  return 128_000;
}

export function resolveModelContextWindow(config: ByokConfig): number {
  const entry = config.modelsCache.find((m) => m.id === config.model);
  if (entry?.contextWindow && entry.contextWindow >= 4096) return entry.contextWindow;
  return inferContextWindow(config.provider, config.model);
}

export function resolveEffectiveContextWindow(config: ByokConfig): number {
  if (config.contextWindowOverride && config.contextWindowOverride >= 4096) {
    return config.contextWindowOverride;
  }
  return resolveModelContextWindow(config);
}

export function formatContextWindowLabel(tokens: number): string {
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  return `${Math.round(tokens / 1000)}k`;
}

function sortModels(models: FetchedModel[]): FetchedModel[] {
  return [...models].sort((a, b) => Number(b.vision) - Number(a.vision) || a.id.localeCompare(b.id));
}

export function pickDefaultModel(models: FetchedModel[]): string {
  return models[0]?.id ?? "";
}

export async function fetchAvailableModels(params: {
  provider: ProviderId;
  baseUrl: string;
  apiKey: string;
  signal?: AbortSignal;
}): Promise<FetchedModel[]> {
  const { provider, apiKey, signal } = params;
  const base = normalizeBaseUrl(provider, params.baseUrl);
  if (!base) throw new Error("Endpoint URL is required");
  if (!apiKey.trim()) {
    throw new Error("API key is required");
  }

  if (provider === "gemini") {
    const data = await readJsonWithStatus(`${base}/models`, {
      method: "GET",
      signal,
      headers: { "x-goog-api-key": apiKey.trim() }
    });
    const rawList = Array.isArray(data.models) ? (data.models as Array<Record<string, unknown>>) : [];
    const list: FetchedModel[] = [];
    for (const item of rawList) {
      const fullName = String(item.name ?? "");
      const id = fullName.replace(/^models\//, "");
      if (!id || NON_CHAT_RE.test(id)) continue;
      const methods = Array.isArray(item.supportedGenerationMethods) ? (item.supportedGenerationMethods as string[]) : [];
      if (methods.length > 0 && !methods.includes("generateContent")) continue;
      list.push(
        annotateModel(
          id,
          typeof item.displayName === "string" ? item.displayName : undefined,
          true,
          readPositiveInt(item.inputTokenLimit)
        )
      );
    }
    return sortModels(list);
  }

  if (provider === "anthropic") {
    const data = await readJsonWithStatus(`${base}/models`, {
      method: "GET",
      signal,
      headers: {
        "x-api-key": apiKey.trim(),
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true"
      }
    });
    const rawList = Array.isArray(data.data) ? (data.data as Array<Record<string, unknown>>) : [];
    const list = rawList
      .map((item) => {
        const id = String(item.id ?? "");
        if (!id || NON_CHAT_RE.test(id)) return null;
        return annotateModel(
          id,
          typeof item.display_name === "string" ? item.display_name : undefined,
          true,
          readPositiveInt(item.max_input_tokens ?? item.context_window)
        );
      })
      .filter((m): m is FetchedModel => m !== null);
    return sortModels(list);
  }

  const headers: Record<string, string> = {};
  if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;
  const data = await readJsonWithStatus(`${base}/models`, { method: "GET", headers, signal });
  const rawList = Array.isArray(data.data) ? (data.data as Array<Record<string, unknown>>) : [];
  const list: FetchedModel[] = [];
  for (const item of rawList) {
    const id = String(item.id ?? "");
    if (!id || NON_CHAT_RE.test(id)) continue;
    const arch = item.architecture as { modality?: string; input_modalities?: unknown[] } | undefined;
    const explicitVision =
      Array.isArray(arch?.input_modalities)
        ? arch!.input_modalities.includes("image")
        : typeof arch?.modality === "string"
          ? arch.modality.includes("image")
          : undefined;
    const topProvider = item.top_provider as { context_length?: unknown } | undefined;
    const contextWindow = readPositiveInt(
      item.context_length ?? item.context_window ?? item.max_context_length ?? topProvider?.context_length
    );
    list.push(
      annotateModel(
        id,
        typeof item.name === "string" ? item.name : undefined,
        explicitVision,
        contextWindow
      )
    );
  }
  return sortModels(list);
}
