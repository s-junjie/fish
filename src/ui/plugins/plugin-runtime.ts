import { batch, signal } from "@preact/signals";
import { openPlugin } from "../../core/plugins/loader";
import type { PluginManifest, PluginModule, PluginPlacement } from "../../core/plugins/manifest";
import type {
  AgentPresenceItem,
  PluginHandoff
} from "../../core/plugins/plugin-contract";
import { inspectorTab } from "../inspector/inspector-tab";

export const AGENT_PLUGIN_ID = "fish.agent";

function readStoredAgentPlacement(): { value: PluginPlacement; explicit: boolean } {
  return { value: "floating", explicit: false };
}

function writeStoredAgentPlacement(_next: PluginPlacement): void {}

export type PluginRuntime =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; manifest: PluginManifest; mod: PluginModule }
  | { status: "error"; error: string };

export const pluginRuntime = signal<PluginRuntime>({ status: "idle" });
export const activePluginId = signal<string | null>(null);
export const pendingHandoff = signal<PluginHandoff | null>(null);

export const agentRuntime = signal<PluginRuntime>({ status: "idle" });
export const agentPanelOpen = signal<boolean>(false);
export const mcpPanelOpen = signal<boolean>(false);
export const agentPlacement = signal<PluginPlacement>(readStoredAgentPlacement().value);
export const agentPendingHandoff = signal<PluginHandoff | null>(null);
export const agentPresence = signal<readonly AgentPresenceItem[]>([]);
export const agentWindowWide = signal<boolean>(false);

const presenceSelectListeners = new Set<(sessionId: string, workerId: string) => void>();

export function setAgentPresence(items: readonly AgentPresenceItem[]): void {
  agentPresence.value = items;
}

export function setAgentWindowWide(wide: boolean): void {
  agentWindowWide.value = wide;
}

export function selectAgentPresence(sessionId: string, workerId: string): void {
  openAgentPanel();
  for (const cb of presenceSelectListeners) cb(sessionId, workerId);
}

export function subscribeSelectAgentPresence(
  cb: (sessionId: string, workerId: string) => void
): () => void {
  presenceSelectListeners.add(cb);
  return () => {
    presenceSelectListeners.delete(cb);
  };
}

let requested: string | null = null;
let openSeq = 0;
let agentRequested = false;

export function loadAgentPlugin(force = false): void {
  const cur = agentRuntime.peek();
  if (!force && (cur.status === "ready" || cur.status === "loading")) return;
  agentRequested = true;
  agentRuntime.value = { status: "loading" };
  void openPlugin(AGENT_PLUGIN_ID)
    .then(({ manifest, mod }) => {
      if (!agentRequested) return;
      agentRuntime.value = { status: "ready", manifest, mod };
    })
    .catch((err: unknown) => {
      if (!agentRequested) return;
      agentRuntime.value = { status: "error", error: err instanceof Error ? err.message : String(err) };
    });
}

export function openAgentPanel(handoff?: PluginHandoff): void {
  agentPanelOpen.value = true;
  if (handoff) agentPendingHandoff.value = handoff;
  loadAgentPlugin();
  if (agentPlacement.peek() === "dock-right") {
    inspectorTab.value = "agent";
  }
}

export function closeAgentPanel(): void {
  agentPanelOpen.value = false;
  if (inspectorTab.peek() === "agent") {
    inspectorTab.value = "design";
  }
}

export function toggleAgentPanel(): void {
  if (agentPlacement.peek() === "dock-right") {
    if (agentPanelOpen.peek() && inspectorTab.peek() === "agent") closeAgentPanel();
    else openAgentPanel();
    return;
  }
  if (agentPanelOpen.peek()) closeAgentPanel();
  else openAgentPanel();
}

export function openMcpPanel(): void {
  mcpPanelOpen.value = true;
  loadAgentPlugin();
}

export function closeMcpPanel(): void {
  mcpPanelOpen.value = false;
}

export function toggleMcpPanel(): void {
  if (mcpPanelOpen.peek()) closeMcpPanel();
  else openMcpPanel();
}

export function toggleAgentPlacement(): void {
  const next: PluginPlacement = agentPlacement.peek() === "dock-right" ? "floating" : "dock-right";
  agentPlacement.value = next;
  writeStoredAgentPlacement(next);
  agentPanelOpen.value = true;
  if (next === "dock-right") {
    inspectorTab.value = "agent";
  } else if (inspectorTab.peek() === "agent") {
    inspectorTab.value = "design";
  }
}

export function consumeAgentHandoff(id: number): void {
  if (agentPendingHandoff.peek()?.id === id) agentPendingHandoff.value = null;
}

export function resetAgentRuntime(): void {
  agentRequested = false;
  agentRuntime.value = { status: "idle" };
}

export function reloadInstalledPlugin(id: string): void {
  if (id === AGENT_PLUGIN_ID) {
    if (agentRuntime.peek().status !== "idle") loadAgentPlugin(true);
    return;
  }
  if (activePluginId.peek() !== id) return;
  const seq = ++openSeq;
  requested = id;
  pluginRuntime.value = { status: "loading" };
  void openPlugin(id)
    .then(({ manifest, mod }) => {
      if (seq !== openSeq || requested !== id) return;
      pluginRuntime.value = { status: "ready", manifest, mod };
    })
    .catch((err: unknown) => {
      if (seq !== openSeq || requested !== id) return;
      pluginRuntime.value = { status: "error", error: err instanceof Error ? err.message : String(err) };
    });
}

export function openPluginPanel(id: string, handoff?: PluginHandoff): void {
  if (id === AGENT_PLUGIN_ID) {
    openAgentPanel(handoff);
    return;
  }
  const seq = ++openSeq;
  requested = id;
  const current = pluginRuntime.peek();
  const alreadyReady = current.status === "ready" && current.manifest.id === id;
  batch(() => {
    activePluginId.value = id;
    if (handoff) pendingHandoff.value = handoff;
    if (!alreadyReady) pluginRuntime.value = { status: "loading" };
  });
  if (alreadyReady) return;
  void openPlugin(id)
    .then(({ manifest, mod }) => {
      if (seq !== openSeq || requested !== id) return;
      pluginRuntime.value = { status: "ready", manifest, mod };
    })
    .catch((err: unknown) => {
      if (seq !== openSeq || requested !== id) return;
      pluginRuntime.value = { status: "error", error: err instanceof Error ? err.message : String(err) };
    });
}

export function consumeHandoff(id: number): void {
  if (pendingHandoff.peek()?.id === id) pendingHandoff.value = null;
}

export function closePluginPanel(): void {
  openSeq += 1;
  requested = null;
  batch(() => {
    activePluginId.value = null;
    pendingHandoff.value = null;
    pluginRuntime.value = { status: "idle" };
  });
}
