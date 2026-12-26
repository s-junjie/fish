import { streamSse } from "./sse-client";
import type {
  StreamCompletionRequest,
  StreamCompletionResult,
  TokenUsage,
  ToolCall
} from "./contracts";
import { finalizeToolCalls, readNum, splitDataUrl } from "./shared";

export async function streamGemini(
  base: string,
  req: StreamCompletionRequest,
  onTextDelta: (delta: string) => void,
  onToolArgsDelta?: (toolName: string, buffer: string) => void,
  onThinkingDelta?: (delta: string) => void
): Promise<StreamCompletionResult> {
  const contents: unknown[] = [];
  const pushUserParts = (parts: unknown[]) => {
    const last = contents[contents.length - 1] as { role?: string; parts?: unknown[] } | undefined;
    if (last && last.role === "user" && Array.isArray(last.parts)) {
      last.parts.push(...parts);
      return;
    }
    contents.push({ role: "user", parts });
  };
  for (const m of req.messages) {
    if (m.role === "user") {
      const parts: unknown[] = [{ text: m.content }];
      for (const url of m.images ?? []) {
        const parsed = splitDataUrl(url);
        if (parsed) parts.push({ inlineData: { mimeType: parsed.mimeType, data: parsed.data } });
      }
      pushUserParts(parts);
    } else if (m.role === "assistant") {
      const parts: unknown[] = [];
      if (m.content) parts.push({ text: m.content });
      for (const tc of m.toolCalls ?? []) {
        parts.push({
          functionCall: { name: tc.name, args: tc.arguments },
          ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {})
        });
      }
      contents.push({ role: "model", parts });
    } else {
      pushUserParts([{ functionResponse: { name: m.name, response: { result: m.content } } }]);
    }
  }

  let text = "";
  let usage: TokenUsage | undefined;
  let finishReason: string | undefined;
  const toolCalls: ToolCall[] = [];
  let callIdx = 0;

  const generationConfig: Record<string, unknown> = {
    thinkingConfig:
      req.thinking === false
        ? /flash|lite/i.test(req.model)
          ? { includeThoughts: false, thinkingBudget: 0 }
          : { includeThoughts: false }
        : { includeThoughts: true }
  };
  if (req.maxTokens !== undefined && req.maxTokens > 0) {
    generationConfig.maxOutputTokens = req.maxTokens;
  }

  await streamSse(
    `${base}/models/${encodeURIComponent(req.model)}:streamGenerateContent?alt=sse`,
    {
      method: "POST",
      signal: req.signal,
      headers: {
        "Content-Type": "application/json",
        ...(req.apiKey.trim() ? { "x-goog-api-key": req.apiKey.trim() } : {})
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: req.systemPrompt }] },
        contents,
        ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
        tools: [
          {
            functionDeclarations: req.tools.map((t) => ({
              name: t.name,
              description: t.description,
              parameters: t.parameters
            }))
          }
        ]
      })
    },
    (ev) => {
      let chunk: Record<string, unknown>;
      try {
        chunk = JSON.parse(ev.data) as Record<string, unknown>;
      } catch {
        return;
      }
      const um = chunk.usageMetadata as Record<string, unknown> | undefined;
      if (um) {
        const inputTokens = readNum(um.promptTokenCount);
        const outputTokens = readNum(um.candidatesTokenCount);
        const totalTokens = readNum(um.totalTokenCount) || inputTokens + outputTokens;
        const cachedTokens = readNum(um.cachedContentTokenCount ?? um.cacheReadInputTokenCount);
        if (totalTokens > 0) {
          usage = {
            inputTokens,
            outputTokens,
            totalTokens,
            ...(cachedTokens > 0 ? { cachedTokens } : {})
          };
        }
      }
      const candidates = Array.isArray(chunk.candidates) ? (chunk.candidates as Array<Record<string, unknown>>) : [];
      if (typeof candidates[0]?.finishReason === "string" && candidates[0].finishReason) {
        finishReason = candidates[0].finishReason;
      }
      const content = candidates[0]?.content as { parts?: Array<Record<string, unknown>> } | undefined;
      for (const part of content?.parts ?? []) {
        if (typeof part.text === "string" && part.text) {
          if (part.thought === true) {
            onThinkingDelta?.(part.text);
          } else {
            text += part.text;
            onTextDelta(part.text);
          }
        }
        const fc = part.functionCall as { name?: string; args?: Record<string, unknown> } | undefined;
        if (fc?.name) {
          const sig =
            typeof part.thoughtSignature === "string"
              ? part.thoughtSignature
              : typeof part.thought_signature === "string"
                ? (part.thought_signature as string)
                : "";
          const args = fc.args ?? {};
          toolCalls.push({
            id: `gemini_call_${callIdx++}`,
            name: fc.name,
            arguments: args,
            ...(sig ? { thoughtSignature: sig } : {})
          });
          onToolArgsDelta?.(fc.name, JSON.stringify(args));
        }
      }
    }
  );

  const { toolCalls: finalCalls, truncatedToolCalls } = finalizeToolCalls(toolCalls, finishReason);
  return {
    text,
    toolCalls: finalCalls,
    ...(truncatedToolCalls ? { truncatedToolCalls } : {}),
    ...(usage ? { usage } : {}),
    ...(finishReason ? { finishReason } : {})
  };
}
