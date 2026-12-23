import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_PORT, readState, statePath } from "./state";
import type { BridgeToolDef, HubDoc, ToolCallResult } from "./hub";

export async function probeHub(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(800)
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean };
    return Boolean(data?.ok);
  } catch {
    return false;
  }
}

function cliEntryPath(): string {
  const arg = process.argv[1];
  if (arg && fs.existsSync(arg)) return path.resolve(arg);
  return fileURLToPath(import.meta.url);
}

export async function ensureHub(port = DEFAULT_PORT): Promise<{ port: number; token: string }> {
  const existing = readState(port);
  if (existing && (await probeHub(port))) return { port, token: existing.token };
  try {
    const child = spawn(process.execPath, [cliEntryPath(), "__hub", "--port", String(port)], {
      detached: true,
      stdio: "ignore",
      env: process.env
    });
    child.unref();
  } catch (err) {
    throw new Error(`failed to start fish-mcp-bridge hub: ${err instanceof Error ? err.message : String(err)}`);
  }
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 80));
    const state = readState(port);
    if (state && (await probeHub(port))) return { port, token: state.token };
  }
  throw new Error(
    `fish-mcp-bridge hub did not start on 127.0.0.1:${port} (state: ${statePath(port)})`
  );
}

export async function hubInfo(
  port: number,
  token: string,
  agent?: string
): Promise<{
  instructions?: string;
  tools: BridgeToolDef[];
  docs: HubDoc[];
}> {
  const query = agent ? `?agent=${encodeURIComponent(agent)}` : "";
  const res = await fetch(`http://127.0.0.1:${port}/api/info${query}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) throw new Error(`hub info failed (${res.status})`);
  const data = (await res.json()) as {
    instructions?: string;
    tools?: BridgeToolDef[];
    docs?: HubDoc[];
  };
  return { instructions: data.instructions, tools: data.tools ?? [], docs: data.docs ?? [] };
}

export async function hubCall(
  port: number,
  token: string,
  docId: string | undefined,
  tool: string,
  args: Record<string, unknown>,
  agent?: string
): Promise<ToolCallResult> {
  const res = await fetch(`http://127.0.0.1:${port}/api/call`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ docId, tool, args, ...(agent ? { agent } : {}) })
  });
  if (!res.ok) throw new Error(`hub call failed (${res.status})`);
  return (await res.json()) as ToolCallResult;
}

export async function requestOpen(
  port: number,
  token: string,
  filePath: string
): Promise<{ ok: boolean; sessionId?: string; url?: string; filePath?: string; created?: boolean; error?: string }> {
  const res = await fetch(`http://127.0.0.1:${port}/api/open`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ filePath })
  });
  return (await res.json()) as {
    ok: boolean;
    sessionId?: string;
    url?: string;
    filePath?: string;
    created?: boolean;
    error?: string;
  };
}

export async function pairToken(port: number): Promise<{ endpoint: string; port: number; token: string }> {
  const res = await fetch(`http://127.0.0.1:${port}/api/pair`, { method: "POST" });
  if (!res.ok) throw new Error(`pairing failed (${res.status})`);
  return (await res.json()) as { endpoint: string; port: number; token: string };
}
