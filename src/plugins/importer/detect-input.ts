import { looksLikeZip } from "./figma/figma-bundle";
import { isFigmaExportText, isFigmaPluginExport } from "./figma/figma-export";

const FISH_HTML_CLIP_FORMAT = "fish-html-clip";
const FISH_HTML_CLIP_SIGNATURE = "<!-- FISH_HTML_CLIP_V1 -->";

export type DetectedInput =
  | { kind: "figma-file"; file: File; envelope?: unknown }
  | { kind: "figma-text"; text: string }
  | { kind: "html-file"; file: File }
  | { kind: "html-clip"; text: string }
  | { kind: "html-code"; text: string }
  | { kind: "unknown" };

function isForeignFigmaShape(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const value = raw as { document?: unknown; pages?: unknown };
  return Boolean(value.document) && !Array.isArray(value.pages);
}

export async function detectInputFile(file: File): Promise<DetectedInput> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (looksLikeZip(head)) return { kind: "figma-file", file };

  const lowerName = (file.name || "").toLowerCase();
  if (lowerName.endsWith(".html") || lowerName.endsWith(".htm") || lowerName.endsWith(".svg")) {
    return { kind: "html-file", file };
  }

  const text = await file.text();
  if (text.trimStart().startsWith("<")) {
    return { kind: "html-file", file };
  }

  try {
    const raw = JSON.parse(text);
    if (isFigmaPluginExport(raw) || isForeignFigmaShape(raw)) {
      return { kind: "figma-file", file, envelope: raw };
    }
  } catch {
  }

  if (lowerName.endsWith(".zip") || lowerName.endsWith(".json")) {
    return { kind: "figma-file", file };
  }

  return { kind: "unknown" };
}

export function detectInputText(text: string): DetectedInput {
  if (!text || !text.trim()) return { kind: "unknown" };
  if (isFigmaExportText(text)) return { kind: "figma-text", text };

  const trimmed = text.trim();
  if (trimmed.startsWith(FISH_HTML_CLIP_SIGNATURE)) {
    return { kind: "html-clip", text };
  }
  if (trimmed.includes(FISH_HTML_CLIP_FORMAT)) {
    try {
      const parsed = JSON.parse(trimmed) as { format?: unknown; html?: unknown } | null;
      if (parsed && parsed.format === FISH_HTML_CLIP_FORMAT && typeof parsed.html === "string" && parsed.html.trim()) {
        return { kind: "html-clip", text };
      }
    } catch {
    }
  }

  if (trimmed.startsWith("<") && /<[a-zA-Z]/.test(trimmed)) {
    return { kind: "html-code", text };
  }

  return { kind: "unknown" };
}
