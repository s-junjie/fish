# FISH — Figma In a Single HTML

FISH is a modern, high-performance vector design editor that lives entirely inside a single standalone HTML file.

Open it in Chrome, create professional vector designs, save directly to your local disk, or send the file to anyone. **No installation, no account, no cloud lock-in, and zero external dependencies.**

[**Official Website**](https://fish.themindstudio.cc) • [**Live Editor**](https://dl.fish.themindstudio.cc/stable/fish.html) • [**AI Agents**](#2-design-with-ai-agents) • [**Figma & Chrome Plugins**](#3-import-from-figma--the-web-companion-plugins) • [**Releases**](https://github.com/s-junjie/fish/releases/latest)

---

## Highlights

- **Single-File Self-Contained Document**: Your designs, components, assets, and the full vector editor runtime are packaged together into a single `*.fish.html` file.
- **Figma-Grade Vector Editing**: Frames, Auto-Layout (flex and grid stacks), typography, complex vector paths, boolean operations, and modern multi-layer paint stacks (gradients, image fills, blend modes).
- **Local-First & Private**: Direct file access via the File System Access API (Chromium only). Everything stays on your local machine with automatic backup protection and local version history.
- **Full Offline Portability**: Works completely offline. Double-click the file to open your canvas anywhere, on any modern operating system.
- **Self-Updating Files**: A `.fish.html` file can pull a newer editor shell and re-pour your document into it. 

---

## What's Not Included (Yet)

- **No Real-Time Collaboration (Yet)**: FISH is strictly local-first and single-player for now. There is no cloud backend, multi-user live cursors, or shared editing.
- **No Multi-Language Yet**: The workbench currently operates only in English (internationalization dictionary and locale switching are not yet exposed).

---

## Quick Start

### 1. Instant Start (Zero Installation)

FISH requires no installation, accounts, or cloud setup:

1. **Open the editor**: Visit the [official website](https://fish.themindstudio.cc) or launch [`fish.html`](https://dl.fish.themindstudio.cc/stable/fish.html) directly in **Google Chrome** (or Chromium-based browsers).
2. **Enable auto-save**: Click the **"Grant Access"** button in the top toolbar to authorize writing to your `.fish.html` file.
   > **Why?** Due to browser sandbox security policies, Chromium's File System Access API requires explicit user consent before allowing a local page to modify files on your disk. Granting permission allows FISH to save changes directly back to your file in place and auto-save silently as you edit — zero duplicate downloads, zero cloud upload, and completely private.
3. **Create & Save**: Press `F` to create Frames, `R` for Rectangles, `T` for Typography, or drag and drop SVGs, images, and HTML files onto the canvas. Press `Cmd + S` (macOS) or `Ctrl + S` (Windows/Linux) to save in place anytime.

### 2. Design with AI Agents

FISH supports AI-assisted design in three ways: **in-app BYOK API**, **in-app local agent frameworks (ACP)**, and **external coding agents (MCP Server)** via `fish-mcp-bridge`.

#### Option A: In-App AI Agent (BYOK API)

Design and iterate directly on the canvas using your own model API key:

1. **Install & Open**: Click the **AI Agent** button in the bottom toolbar and install the plugin from the catalog *(or load a local build via `npm run plugin:build`)*.
2. **Configure Provider (BYOK)**: Open the plugin settings to connect **OpenRouter**, **Gemini**, **Anthropic**, **OpenAI**, **DeepSeek**, local **Ollama** (no key required), or a **Custom** endpoint. API keys are encrypted locally in your browser.
3. **Edit on Canvas**: Chat in the Agent panel (dockable in the right Inspector or floating). Use `@` layer mentions, the element picker, and image attachments to give context, then review or undo edits with the diff bar.

#### Option B: In-App Local Agent Frameworks (ACP)

Run your existing local coding agent directly inside the FISH Agent panel using your local CLI login — no API keys stored in the browser:

1. **Start the Local Bridge**: Run the bridge daemon once in your terminal:
   ```bash
   npx -y fish-mcp-bridge serve
   ```
2. **Add a Local Agent (ACP)**: In the Agent plugin settings, choose **Local Agent (ACP)** and pick a preset: **Antigravity (`agy`)**, **Codex (`codex-acp`)**, **DeepSeek Harness (`dsh`)**, **OpenCode**, or **Custom ACP CLI**.
3. **Test & Design**: Click **Test Local Agent** to verify the connection and load available models. FISH automatically injects its MCP tools into the local agent session and streams thoughts, tool calls, permission prompts, and token usage inside the panel.

#### Option C: External Coding Agents (MCP Server)

Connect Claude Code, Cursor, Codex, OpenCode, DeepSeek Harness, or any MCP-compatible client directly to a live FISH canvas:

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

Or read the published single-file skill guide directly at [`https://dl.fish.themindstudio.cc/skill.md`](https://dl.fish.themindstudio.cc/skill.md).

**Sample Prompt for Your Agent:**

> *"Use `fish-mcp-bridge` to open `pricing.fish.html`, inspect the brief, and design a pricing page for a two-person photo studio with three plans and the middle one highlighted. Verify layout with `check_design` and inspect with `capture_preview`."*

### 3. Import from Figma & the Web (Companion Plugins)

FISH includes two companion plugins for bringing existing Figma designs and live web pages onto your canvas. Neither is published to the Figma Community or Chrome Web Store yet — grab the pre-built archives from [**GitHub Releases**](https://github.com/s-junjie/fish/releases/latest) (or load them from a local clone of this repository) in developer mode.

#### Figma Plugin — FISH Export (Figma & Figma Slides → FISH)

Exports your current selection, page, or entire file (including Figma Slides decks) as a `.zip` archive to drag onto FISH, or copies it directly to the clipboard for `Cmd/Ctrl + V` pasting.

1. **Download**: Grab **`fish-figma-plugin.zip`** from the [latest release](https://github.com/s-junjie/fish/releases/latest) and unzip it anywhere on your computer *(or run `npm run figma:plugin` in a local clone to build `dist-plugins/figma-plugin/`)*.
2. **Load in Figma Desktop**: Open the Figma desktop app → **Plugins** → **Development** → **Import plugin from manifest...** and select the `manifest.json` file inside the unzipped folder.
3. **Export or Copy**: Run **FISH Export** in Figma, choose your scope (**Current selection**, **Current page**, or **Whole file**), and click **Copy** (then press `Cmd/Ctrl + V` in FISH) or **Export** (then drag the downloaded `fish-figma-export-*.zip` onto the FISH canvas).

#### Chrome Extension — FISH Capture (Web HTML/CSS → FISH)

Captures any live web element or full page with its computed styles and places it on the clipboard as editable FISH vector layers.

1. **Download**: Grab **`fish-chrome-extension.zip`** from the [latest release](https://github.com/s-junjie/fish/releases/latest) and unzip it *(or use the [`chrome-extension/`](chrome-extension/) folder directly from a local clone)*.
2. **Load in Chrome**: Open `chrome://extensions/`, toggle on **Developer mode** (top right), click **Load unpacked** (top left), and select the unzipped folder.
3. **Capture & Paste**: Click **FISH Capture** in your browser toolbar on any webpage, choose **Pick Element** or **Capture Full Page**, then switch to FISH and press `Cmd/Ctrl + V`. See [`chrome-extension/README.md`](chrome-extension/README.md) for details.

---

## Browser Support

**Chrome is the only browser FISH is optimised for.** Every behaviour is developed and verified there.

Other Chromium browsers — Edge, Brave, Arc, Opera — expose the same APIs and behave like Chrome. Safari and Firefox open, edit and export documents, but the two features built on Chromium-only APIs are not available:

| Feature | API it needs | Chrome / Edge | Safari | Firefox |
|---|---|---|---|---|
| Write back to the file you opened, auto-save | File System Access API | ✅ | ❌ `Cmd+S` downloads a copy | ❌ `Cmd+S` downloads a copy |
| Your installed fonts in the font menu | Local Font Access API | ✅ | ❌ built-in presets only | ❌ built-in presets only |

Without the font API the menu offers the built-in presets, and any preset whose face is not installed falls back to your system font.

Everything else — the canvas, vector editing, components, auto-layout, effects, import and export — is plain web platform and works in all four.

---

## Contributing

Issues and pull requests are welcome. For repo conventions (architecture, DSL pipeline, design tokens), read [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and [`docs/DESIGN.md`](docs/DESIGN.md) first.

---

## License

The source code is released under the **Apache License 2.0** — see the [`LICENSE`](LICENSE) file and the [`NOTICE`](NOTICE) file.

**Brand reservation**: The product name "FISH", its logo, wordmark, and associated brand assets are **not** covered by the open-source license — all rights are reserved, and using them (including on forks or redistributions) requires prior written permission. Forks must carry their own distinct branding.
