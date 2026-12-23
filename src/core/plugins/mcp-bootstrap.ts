import { signal } from "@preact/signals";
import type { DesignDocument } from "../dsl/types";
import { awaitPreviewPrime, serializeSelfParts } from "../persistence/container";
import { adoptFileId } from "../persistence/file-identity";
import type { PluginMcpBootstrap, PluginMcpGrant, PluginMcpStatus } from "./plugin-contract";
import { catalogUrl, fetchPluginCatalog } from "./catalog";
import { hydratePlugins, installPluginOnline, pluginList } from "./store";

const AGENT_ID = "fish.agent";

export interface McpBootstrapState {
  endpoint: string;
  token: string;
  sessionId?: string;
  status: "pending" | "working" | "allowed" | "error";
  error?: string;
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function initialBootstrap(): McpBootstrapState | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const rawEndpoint = params.get("mcp")?.trim() ?? "";
  const token = params.get("token")?.trim() ?? "";
  if (!rawEndpoint || !token) return null;
  const endpoint = rawEndpoint.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  if (!/^(?:127\.0\.0\.1|localhost):\d+$/i.test(endpoint)) return null;
  const id = /^\/doc\/([^/]+)/.exec(window.location.pathname)?.[1];
  return { endpoint, token, ...(id ? { sessionId: decodeURIComponent(id) } : {}), status: "pending" };
}

export const mcpBootstrapState = signal<McpBootstrapState | null>(initialBootstrap());
export const mcpLiveStatus = signal<PluginMcpStatus>({
  phase: "off",
  mode: "off",
  activeTool: null,
  agentName: null
});

export function reportMcpLiveStatus(next: PluginMcpStatus): void {
  mcpLiveStatus.value = { ...next };
}

let grant: PluginMcpGrant | null = null;
const grantSubscribers = new Set<(grant: PluginMcpGrant | null) => void>();

function notifyGrant(): void {
  for (const cb of [...grantSubscribers]) {
    try {
      cb(grant);
    } catch {}
  }
}

async function ensureAgentInstalled(endpoint: string): Promise<void> {
  await hydratePlugins();
  if (pluginList.peek().items.some((m) => m.id === AGENT_ID)) return;
  for (const base of [`http://${endpoint}/catalog.json`, catalogUrl()]) {
    try {
      const manifest = (await fetchPluginCatalog(base)).plugins.find((p) => p.id === AGENT_ID);
      if (manifest) {
        await installPluginOnline(manifest, { catalogBaseUrl: base });
        return;
      }
    } catch {}
  }
  throw new Error("Agent plugin unavailable");
}

export async function approveMcpBootstrap(): Promise<void> {
  const current = mcpBootstrapState.peek();
  if (!current || current.status === "working" || current.status === "allowed") return;
  mcpBootstrapState.value = { ...current, status: "working", error: undefined };
  try {
    await ensureAgentInstalled(current.endpoint);
    grant = {
      endpoint: current.endpoint,
      token: current.token,
      ...(current.sessionId ? { sessionId: current.sessionId } : {})
    };
    mcpBootstrapState.value = { ...current, status: "allowed", error: undefined };
    notifyGrant();
  } catch (err) {
    mcpBootstrapState.value = { ...current, status: "error", error: errMsg(err) };
  }
}

export function dismissMcpBootstrap(): void {
  mcpBootstrapState.value = null;
}

export const mcpBootstrapBridge: PluginMcpBootstrap = {
  getGrant: () => grant,
  subscribeGrant: (cb) => {
    grantSubscribers.add(cb);
    return () => {
      grantSubscribers.delete(cb);
    };
  }
};

let lastSavedHtml = "";
let saveTail: Promise<void> = Promise.resolve();
let autosaveTimer: ReturnType<typeof setTimeout> | null = null;
let autosaveDoc: DesignDocument | null = null;

export function isBridgeHosted(): boolean {
  return Boolean(grant?.sessionId);
}

export function scheduleBridgeSave(doc: DesignDocument): void {
  if (!grant?.sessionId) return;
  autosaveDoc = doc;
  autosaveTimer ??= setTimeout(() => {
    autosaveTimer = null;
    const latest = autosaveDoc;
    autosaveDoc = null;
    if (latest) void saveDocumentToBridge(latest);
  }, 600);
}

export async function saveDocumentToBridge(doc: DesignDocument): Promise<{ ok: boolean; error?: string }> {
  const task = async (): Promise<{ ok: boolean; error?: string }> => {
    const active = grant;
    if (!active?.sessionId) return { ok: true };
    try {
      await awaitPreviewPrime(doc);
      const { blob, fileId } = serializeSelfParts(doc);
      const html = await blob.text();
      if (html === lastSavedHtml) return { ok: true };
      const res = await fetch(
        `http://${active.endpoint}/doc/${encodeURIComponent(active.sessionId)}/save`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${active.token}` },
          body: html
        }
      );
      if (!res.ok) return { ok: false, error: `save failed (${res.status})` };
      adoptFileId(fileId);
      lastSavedHtml = html;
      return { ok: true };
    } catch (err) {
      return { ok: false, error: errMsg(err) };
    }
  };
  const result = saveTail.then(task, task);
  saveTail = result.then(() => {});
  return result;
}
