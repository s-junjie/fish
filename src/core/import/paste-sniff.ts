const FISH_EXPORT_FORMAT = "fish.figma.export";
const FISH_HTML_CLIP_FORMAT = "fish-html-clip";
const FISH_HTML_CLIP_SIGNATURE = "<!-- FISH_HTML_CLIP_V1 -->";

export function isFigmaExportText(text: string): boolean {
  if (!text || !text.includes(FISH_EXPORT_FORMAT)) return false;
  try {
    const parsed = JSON.parse(text) as { format?: unknown } | null;
    return Boolean(parsed && typeof parsed === "object" && parsed.format === FISH_EXPORT_FORMAT);
  } catch {
    return false;
  }
}

export function isHtmlClipText(text: string): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  if (trimmed.startsWith(FISH_HTML_CLIP_SIGNATURE)) return true;
  if (trimmed.includes(FISH_HTML_CLIP_FORMAT)) {
    try {
      const parsed = JSON.parse(trimmed) as { format?: unknown; html?: unknown } | null;
      return Boolean(parsed && parsed.format === FISH_HTML_CLIP_FORMAT && typeof parsed.html === "string" && parsed.html.trim());
    } catch {
    }
  }
  if (/<iframe\b/i.test(trimmed)) return false;
  const cleaned = trimmed
    .replace(/^(?:<!--((?!-->)[\s\S])*?-->\s*|<meta\b[^>]*>\s*)+/i, "")
    .replace(/\s*<!--((?!-->)[\s\S])*?-->$/, "")
    .trim();
  if (/^<!DOCTYPE\s+html/i.test(cleaned) || /^<html[\s>]/i.test(cleaned)) return true;
  if (/^<svg\b[\s\S]*<\/svg>$/i.test(cleaned)) return true;
  return /^<(div|section|article|header|footer|nav|main|aside|table|form|figure|p|ul|ol|button)\b[\s\S]*<\/[a-zA-Z0-9_-]+>$/i.test(cleaned);
}
