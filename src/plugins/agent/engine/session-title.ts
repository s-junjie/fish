import type { ByokConfig } from "../storage";
import { streamChatCompletion } from "../transport/adapters";

const TITLE_SYSTEM_PROMPT =
  "Generate a concise chat session title (3–6 words in English, or up to 10 characters in Chinese/Japanese/Korean) summarizing the user's design request. Use the same language as the user's request. Output ONLY the plain title text — no quotes, no markdown, no prefixes, no trailing punctuation.";

const TITLE_TIMEOUT_MS = 8000;
const MAX_TITLE_CHARS = 32;

export function pickAuxiliaryModel(config: ByokConfig): string {
  const lightRe = /(?:mini|flash-lite|flash|haiku|nano|lite)/i;
  if (lightRe.test(config.model)) return config.model;
  const candidate = config.modelsCache.find((m) => lightRe.test(m.id));
  return candidate?.id ?? config.model;
}

export function sanitizeSessionTitle(raw: string): string {
  const firstLine = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0) ?? "";
  let cleaned = firstLine
    .replace(/^(?:title|session title|标题)\s*[:：]\s*/i, "")
    .replace(/^["'`「『【《*\-–—•]+/, "")
    .replace(/["'`」』】》*。！？!?.,;:]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length > MAX_TITLE_CHARS) {
    cleaned = `${cleaned.slice(0, MAX_TITLE_CHARS - 1).trim()}…`;
  }
  return cleaned;
}

export async function generateAiSessionTitle(params: {
  config: ByokConfig;
  userPrompt: string;
  assistantSummary?: string;
}): Promise<string | null> {
  const { config, userPrompt, assistantSummary } = params;
  if (config.provider === "acp" || !config.model) return null;
  const promptTrimmed = userPrompt.trim();
  if (!promptTrimmed) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TITLE_TIMEOUT_MS);
  try {
    const snippet = promptTrimmed.slice(0, 400);
    const contextLines = [`User request: ${snippet}`];
    if (assistantSummary && assistantSummary.trim()) {
      contextLines.push(`Assistant outcome: ${assistantSummary.trim().slice(0, 200)}`);
    }
    const turn = await streamChatCompletion(
      {
        provider: config.provider,
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        model: pickAuxiliaryModel(config),
        systemPrompt: TITLE_SYSTEM_PROMPT,
        messages: [{ role: "user", content: contextLines.join("\n") }],
        tools: [],
        maxTokens: 512,
        thinking: false,
        reasoningReplay: "never",
        signal: controller.signal
      },
      () => {}
    );
    const title = sanitizeSessionTitle(turn.text);
    return title.length >= 2 ? title : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
