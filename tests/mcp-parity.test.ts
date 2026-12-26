import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { MCP_SYSTEM_INSTRUCTIONS } from "../src/plugins/agent/engine/prompts";
import { AGENT_TOOLS } from "../src/plugins/agent/engine/tool-schemas";

const REGEN = "run `node scripts/build-mcp-bridge.mjs` to regenerate defaults.json";
const defaultsPath = path.resolve(__dirname, "../packages/fish-mcp-bridge/src/defaults.json");
const defaults = JSON.parse(fs.readFileSync(defaultsPath, "utf8")) as {
  instructions: string;
  tools: unknown[];
};

describe("MCP bridge fallback defaults mirror the MCP agent surface", () => {
  it("carries the exact MCP instructions", () => {
    expect(defaults.instructions, REGEN).toBe(MCP_SYSTEM_INSTRUCTIONS);
  });

  it("carries the exact tool schemas", () => {
    expect(defaults.tools, REGEN).toEqual(JSON.parse(JSON.stringify(AGENT_TOOLS)));
  });

  it("keeps shared tool descriptions free of in-app-only assumptions", () => {
    for (const tool of AGENT_TOOLS) {
      expect(tool.description, tool.name).not.toContain("<system-reminder>");
      expect(tool.description, tool.name).not.toContain("1–4 KB");
    }
  });
});
