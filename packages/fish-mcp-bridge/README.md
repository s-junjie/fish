# fish-mcp-bridge

Zero-dependency local MCP server for [FISH](https://fish.themindstudio.cc) — **Figma In a Single HTML**.

Connects MCP-compatible AI agents (Claude Code, Cursor, Codex, and others) directly to an open `.fish.html` canvas so edits land live as undoable steps.

## Requirements

- Node.js >= 20

## Quick Start

Add `fish-mcp-bridge` to your MCP client configuration:

```json
{
  "mcpServers": {
    "fish": {
      "command": "npx",
      "args": ["-y", "fish-mcp-bridge"]
    }
  }
}
```

## CLI Usage

```sh
# Open a .fish.html document in your browser and host it for live MCP editing
# (creates a blank file from the latest release if it does not exist yet)
npx -y fish-mcp-bridge open ./design.fish.html

# Start the local bridge hub (for ACP local agents & Live Link)
npx -y fish-mcp-bridge serve
```

When the document opens, click **Allow** in the FISH top banner to authorize the local MCP connection.

## Tools

- `list_open_documents` / `attach_document` — discover and select open FISH documents.
- `get_brief` / `query_nodes` / `inspect_node` / `schema_lookup` — inspect the document and query Flat DSL syntax.
- `edit_canvas` — apply batched design edits as a single undo step.
- `import_asset` / `export_artifact` — import images and export PNG/SVG artifacts.
- `check_design` / `capture_preview` — validate layout and capture live previews.

## Agent Skill

For full agent workflow guidelines, see [SKILL.md](./SKILL.md) or the latest published copy at <https://fish.themindstudio.cc/skill.md>.

## Links

- Website: <https://fish.themindstudio.cc>
- Source: <https://github.com/s-junjie/fish>
- Issues: <https://github.com/s-junjie/fish/issues>

## License

Apache-2.0
