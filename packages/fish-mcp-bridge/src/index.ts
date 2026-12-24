import { DEFAULT_PORT } from "./state";
import { ensureHub, probeHub, requestOpen } from "./hub-client";
import { startHub } from "./hub";
import { runMcpStdio } from "./mcp-stdio";

const VERSION = "0.1.0";

function parseArgs(argv: string[]): { port: number; rest: string[] } {
  let port = Number(process.env.FISH_MCP_PORT || DEFAULT_PORT) || DEFAULT_PORT;
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port" || arg === "-p") {
      const value = Number(argv[i + 1]);
      if (Number.isFinite(value) && value > 0 && value < 65536) port = value;
      i += 1;
      continue;
    }
    if (arg.startsWith("--port=")) {
      const value = Number(arg.slice("--port=".length));
      if (Number.isFinite(value) && value > 0 && value < 65536) port = value;
      continue;
    }
    rest.push(arg);
  }
  return { port, rest };
}

async function main(): Promise<void> {
  const { port, rest } = parseArgs(process.argv.slice(2));
  const command = rest[0];
  if (command === "--help" || command === "-h") {
    console.error(
      [
        "fish-mcp-bridge — local MCP & ACP bridge for FISH",
        "",
        "Usage:",
        "  fish-mcp-bridge [--port 41937]          Run MCP stdio server (default)",
        "  fish-mcp-bridge serve [--port 41937]    Run local bridge hub for ACP & Live Link",
        "  fish-mcp-bridge open <file.fish.html>   Host a .fish.html and open in browser",
        "  fish-mcp-bridge --version"
      ].join("\n")
    );
    return;
  }
  if (command === "--version") {
    console.log(VERSION);
    return;
  }
  if (command === "open") {
    const file = rest[1];
    if (!file) {
      console.error("usage: fish-mcp-bridge open <file.fish.html>");
      process.exit(1);
    }
    const hub = await ensureHub(port);
    const result = await requestOpen(hub.port, hub.token, file);
    if (!result.ok) {
      console.error(`✗ ${result.error ?? "failed to open document"}`);
      process.exit(1);
    }
    console.error(`Mounting ${result.filePath}${result.created ? " (blank template created)" : ""}`);
    console.error(`Browser: ${result.url}`);
    console.error("Waiting for the user to click Allow in FISH.");
    return;
  }
  if (command === "__hub" || command === "serve") {
    if (await probeHub(port)) {
      console.error(`bridge hub already running on 127.0.0.1:${port}`);
      return;
    }
    const hub = await startHub({ port });
    console.error(`fish-mcp-bridge hub listening on 127.0.0.1:${hub.port}`);
    const shutdown = () => {
      void hub.close().finally(() => process.exit(0));
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    return;
  }
  runMcpStdio({ port });
}

main().catch((err) => {
  console.error(`fish-mcp-bridge: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
