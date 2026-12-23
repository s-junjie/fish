import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_PORT = 41937;

export interface HubState {
  port: number;
  token: string;
  pid: number;
  startedAt: number;
}

export function statePath(port: number): string {
  return path.join(os.tmpdir(), `fish-mcp-bridge-${port}.json`);
}

export function randomToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export function readState(port: number): HubState | null {
  try {
    const raw = fs.readFileSync(statePath(port), "utf8");
    const state = JSON.parse(raw) as Partial<HubState>;
    if (typeof state.token !== "string" || !state.token) return null;
    return {
      port,
      token: state.token,
      pid: typeof state.pid === "number" ? state.pid : 0,
      startedAt: typeof state.startedAt === "number" ? state.startedAt : 0
    };
  } catch {
    return null;
  }
}

export function writeState(state: HubState): void {
  const file = statePath(state.port);
  fs.writeFileSync(file, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {}
}

export function clearState(port: number, token?: string): void {
  const file = statePath(port);
  try {
    if (token) {
      const cur = readState(port);
      if (cur && cur.token !== token) return;
    }
    fs.unlinkSync(file);
  } catch {}
}
