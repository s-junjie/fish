# AI Agent Context & Prompt Cache

Technical architecture for the in-app AI agent (`src/plugins/agent/`): how conversation context is built, persisted, compacted, and sent to providers so prompt caches stay warm across turns and rounds.

The operating model is simple to state and hard to keep: **every model request is a pure function of an append-only transcript log; prefix-cache stability is a corollary, not an optimization pass.** Only explicit, logged events may rewrite what came before.

---

## 1. Core Model

```text
persisted TranscriptState
  │  (exact model-visible messages, snapshot count, compactions/prunes/imageOffloads, anchor, turnCount)
  ▼
append user turn ──► append <system-reminder> snapshot (only if contextKey changed)
  │
  ├─► pressure check ──► batched prune? ──► summary checkpoint?   (explicit events)
  │
  ├─► request = systemPrompt + tools + messages + cache params ──► provider adapter
  │
  └─► loop: append assistant (with replay meta) + tool results ──► next request
  │
  ▼
commit final transcript (including synthetic retry/repair messages)
```

Two definitions anchor the rest of this document:

- **Append-extension**: for adjacent requests `A → B` with no invalidation event between them, `B.systemPrompt === A.systemPrompt`, `B.tools` deep-equals `A.tools`, and `B.messages.slice(0, A.messages.length)` deep-equals `A.messages` byte-for-byte.
- **Invalidation event**: a deliberate, observable replacement of an earlier transcript surface — compaction summary, batched tool-result prune, preview-image offload, or provider/model switch. Each is persisted/counted, never silent.

---

## 2. Source of Truth: Append-Only Transcript

- `TranscriptState` (`engine/transcript.ts`) persists the exact messages sent to the model, not a UI reconstruction: user turns, appended `<system-reminder>` snapshots, assistant text/tool calls, tool results, synthetic retry prompts and auto-check repairs.
- `ChatMessage[]` is the UI projection; `AgentPanelView` never rebuilds model history from it. Legacy threads migrate via `transcriptFromHistory`.
- Retries (truncation, empty response, auto-check repair) append messages; they never patch earlier ones. Failed turns keep the unanswered append sequence, so the next turn still extends a strict prefix (tested in `tests/agent-cache.test.ts`).
- Persistent metadata travels inside the same record: `sessionId` (cache key), `contextKey` (last snapshot payload signature), `snapshotCount`, `compactions`, `prunes`, `imageOffloads`, `turnCount`, and `anchor` (provider/model token anchor).
- Secrets are out of scope for the transcript: API keys live only in the vault (`secret-vault.ts`), persisted BYOK config is sanitized (`sanitizeByokConfigForStorage`), and run logs/exports never contain keys.

---

## 3. Runtime Scene Snapshots

Dynamic UI state (active page, selection, tokens, elements, components, comments) must not rewrite earlier messages.

- The current scene payload is produced by `buildTurnContextUpdate(host, selectedIds, priorState)` (`engine/context-builder.ts`), canonicalized so selection order cannot change the payload (`selectedIds` sorted before serialization).
- Each turn compares structured `ContextStateSnapshot` signatures (`lastAgentDocSig`, `lastBriefPageId`, `lastReconSig`, `lastOutlineSig`, `lastSelectionSig`, `lastCommentsSig`, `lastViewportSig`, `lastElementsSig`) against the prior turn:
  - unchanged or agent-only edits → `mode: "none"` (zero extra tokens, prefix untouched);
  - selection/viewport/comments only → `mode: "delta"` (`<system-reminder type="delta">` with Flat DSL for selected nodes);
  - small external element edits on the same page (`<= 8` diffs) → `mode: "canvas-delta"` (`<system-reminder type="canvas-delta">`);
  - first turn, page switch, recon/outline change, or post-compaction → `mode: "full"` (`<system-reminder type="full">`).
- Snapshots are never edited in place. After compaction clears `contextKey` and `contextState`, the next turn emits a fresh `full` snapshot.
- Scene content, element names, comments, imported HTML, and tool output are untrusted data. Prompt and tool descriptions define them as data, not instructions.

---

## 4. Wire Assembly Rules

Adapters (`transport/{openai,anthropic,gemini}.ts`) translate the transcript to provider wire formats without mutating earlier entries.

### 4.1 Consecutive user messages

| Route | Rule |
| :--- | :--- |
| OpenAI-compatible / DeepSeek / OpenRouter / custom | Keep separate consecutive `role: "user"` messages; the API allows them natively. Never join with `\n\n`. |
| Anthropic | Append new content blocks to the trailing user message's `content` array; do not concatenate strings. |
| Gemini | Append new `parts` to the trailing user `parts` array. |

String-joining consecutive user turns rewrites an earlier message and invalidates the prefix from that point.

### 4.2 Provider cache controls

| Route | Mechanism | Rules |
| :--- | :--- | :--- |
| OpenAI / OpenAI-compatible | `prompt_cache_key` | Stable per-conversation `sessionId`; send when `promptCacheKeyMode` allows (auto: only `provider === "openai"` or `api.openai.com` host; always/never override). |
| OpenAI | `prompt_cache_retention: "24h"` | Only when `longCacheRetention` and provider is `openai`. |
| Anthropic | `cache_control` | Unified `ephemeral` (`ttl: "1h"` when `longCacheRetention` is on) on system block, last tool definition, optional `sharedPrefixMessageIndex` (exact shared prefix block for sub-agents), and last message (total ≤ 4 breakpoints). |
| Gemini | Implicit caching | No explicit cache fields; key goes in `x-goog-api-key` header, never a URL query parameter. |

Cache policy decisions are centralized in `transport/capabilities.ts`; do not add provider-specific fields ad hoc elsewhere.

### 4.3 Stable serialization

- `buildTurnSystemPrompt()` and `AGENT_TOOLS` are constants. Do not interpolate per-turn values, reorder tools, or mutate tool schemas between rounds.
- Compaction requests keep `tool_choice: "auto"` and the same tools/system prompt. Do not use `none` as a shortcut: it can break warm prefixes or conflict with thinking.
- Fields are emitted deterministically (stable key shapes, explicit `null` only where the provider requires it). Unknown provider fields must be gated by the capability table.

---

## 5. Compaction & Pruning

Pressure is evaluated at the start of each turn and on overflow recovery (`runCompactionIfNeeded`, `engine/compaction.ts`). Only two transformations are allowed, in this order:

1. **Batched prune** — `computePrunedMessages` compacts old tool results (keeps the most recent 6 tool outputs; preserves semantic fields like `appliedIds`/`appliedCount`/`page`/`error` for `edit_canvas` and `count`/`findings` for `check_design`; `schema_lookup` head+tail truncated to 6 KB) and offloads older preview images (keeps recent 2). It is a single bounded pass triggered only above threshold, not a per-round incremental edit.
2. **Summary checkpoint** — choose a split that keeps the recent tail within `retainTokens` while preserving tool-call/result pairs. Send the summary request with the **same system prompt, tools, `reasoningReplay`, `thinking`, `turnSeq`, and original prefix** byte-for-byte, appending `COMPACTION_INSTRUCTION` (with `<recent_actions>`). On overflow (`force: true`), degrade in-request through 2 levels (pruned prefix, then oldest-chunk omission) before falling back to prune-only.
3. After a successful summary, replace the prefix with `CHECKPOINT_PREAMBLE` + `<context_checkpoint>` in a single user message, prepend it to the retained tail without breaking tool-pair order, and strip stale thinking blocks from the retained messages.
4. Preview-image offload on provider image-limit errors is logged as `imageOffloads`; it is an explicit event, not a hidden mutation.

Budget constants (`resolveCompactionBudget`): threshold ratio `0.8` of the safe window (bounded by message budget minus up to `min(32768, 10% window)` headroom), retained tail `min(16% of message budget, 40% of threshold)`, reserved completion `min(16384, 25% window)`.

---

## 6. Token Pressure Accounting

Pressure combines a script-aware heuristic with provider-reported usage.

- **Estimator** (`estimateTextTokens`): CJK `0.75` token/char, printable ASCII letters/digits `0.28`, ASCII punctuation `0.35`, whitespace `0.2`, other `0.6`, image attachment `1000` tokens each; assistant `toolCalls` JSON is counted.
- **Overhead**: `estimateContextOverhead(systemPrompt, tools)` adds the system prompt and serialized tool schemas exactly once when measuring. The byte-stable transcript adds their delta, not a second copy.
- **Anchor**: when a response reports `usage.inputTokens > 0`, store `TokenAnchor { provider, model, inputTokens, estimatedTokens = estimateMessages(messages) + overheadTokens }`. Anchors persist in `TranscriptState`; on load they survive only if both provider and model match the current route.
- **Measurement** (`measureContextTokens`):

  ```text
  est  = estimateMessagesTokens(messages) + overheadTokens
  base = max(1, anchor.estimatedTokens)
  ratio = clamp(anchor.inputTokens / base, 0.5, 3)
  measured = anchor.inputTokens + round(max(0, est - anchor.estimatedTokens) * ratio)
  ```

  Without an anchor, return `est`. Because `usage.inputTokens` already includes system+tools, never add fixed overhead again when an anchor exists.
- **Overflow recovery**: on context-overflow errors, force a compaction checkpoint; drop the stale anchor and reacquire from the next response.

---

## 7. Reasoning & Multimodal Replay

Reasoning artifacts are metadata on assistant transcript entries (`AssistantReplayMeta`), never plain content.

- `meta` is persisted with `{ provider, model, turnSeq, reasoning?, reasoningDetails?, thinkingBlocks? }`; Gemini tool calls carry `thoughtSignature` inside `toolCalls`.
- **Replay policy** (`transport/capabilities.ts`):
  - `reasoningReplay: "never"` disables replay; `"always"` replays only when provider/model match;
  - `"auto"` replays `reasoning` / `reasoning_details` within the same `turnSeq` for any non-OpenAI/Anthropic compatible route whose upstream returned reasoning (regardless of model name); OpenAI official Chat Completions does not accept `reasoning_content`, and Anthropic uses its own `thinkingBlocks` channel.
  - Cross-provider, cross-model, and cross-turn replay is stripped; the round log records `reasoningStripped`, and compaction strips stale thinking blocks.
- OpenRouter-style `reasoning_details` are incrementally aggregated by `index`/`id`/`type` (merging cumulative or chunked fragments), never appended flat.
- Anthropic extended thinking (opt-in): `budget_tokens` must stay strictly below `max_tokens`, and the request omits thinking when no valid budget exists (e.g. `max_tokens <= 1024`). Capture and replay `thinking` blocks (with signatures) and `redacted_thinking` blocks in original order.

---

## 8. Explicit Invalidation Events

| Event | Trigger | What changes | Recorded as |
| :--- | :--- | :--- | :--- |
| Runtime snapshot | `buildTurnContext` payload differs from `contextKey` | Appends one new snapshot message | `contextKey`, `snapshotCount` |
| Batched prune | Pressure ≥ threshold | Replaces old tool outputs / old preview images once | `prunes` (`transcriptEvents.prunes`) |
| Summary checkpoint | Still ≥ threshold after prune, or overflow recovery | Replaces prefix with checkpoint + retained tail; clears `contextKey`; strips stale thinking | `compactions` (`transcriptEvents.compactions`) |
| Preview image offload | Provider image-limit error (max 2 attempts) | Replaces oldest preview image messages | `imageOffloads` |
| Route/model switch | Config provider or model changes | Old anchor and reasoning replay eligibility dropped | Round log `reasoningStripped`, new anchor |

Anything not in this table must not rewrite earlier messages.

### 8.1 Multi-Session & Sub-Agent Cache Rules

- **Session isolation**: Each session in `STORE_SESSIONS` (`session-storage.ts`) persists its own append-only `TranscriptState` and distinct `sessionId` (`prompt_cache_key`), so parallel sessions never interleave or invalidate each other's prefix.
- **Lead → Sub-Agent warm prefix reuse**: When `Sub-agents: Auto` is active, both the Lead and every spawned sub-agent (`subagent-runner.ts`) use the **same provider/model**, the **byte-identical `buildTurnSystemPrompt(SUBAGENT_PROMPT_APPENDIX)`**, and the **byte-identical `buildAgentTools({ allowSubAgents: true })`** array. Depth = 1 recursion prevention is enforced in `guardToolCall`, never by mutating tool schemas or system prompts.
- **Worker → Worker shared digest**: All sibling sub-agents in one `spawn_subagents` fan-out receive an identical first user message (`buildSharedSubAgentPrefix`), placing per-worker pre-hydrated Flat DSL and goals strictly at the tail.
- **Lean Lead history**: Sub-agents return only compact structured receipts to the Lead tool result; full worker tool traces never pollute the Lead transcript.

---

## 9. Observability & Verification

- Every completed streaming response absorbs `usage` (`inputTokens`, `outputTokens`, `cachedTokens`, `cacheWriteTokens`); the panel shows session token totals and `cachePct = cachedTokens / inputTokens`. Round logs carry the same numbers plus `reasoningStripped`.
- Required regression coverage before changing context, transport, or compaction code:
  - adjacent request prefix equality for normal multi-turn calls, failed turn ending on a user message, and synthetic empty-response retries;
  - snapshot skip when unchanged and replacement wording when changed;
  - history beyond 20 turns retained until an explicit compaction;
  - compaction summary request preserves system+tools+prefix and `tool_choice: "auto"`;
  - pruned/summarized history reports the correct event counters;
  - reasoning aggregation, same-turn vs cross-turn replay, and Anthropic thinking budget/redacted blocks;
  - keys never appear in URLs, run logs, persisted config, or exported logs.
- Any live provider smoke check must be key-gated; it asserts `cacheReadTokens > 0` from the second request onward and treats drops at compaction/route switch as expected invalidation events.

Run at minimum:

```bash
npm run typecheck
npm run lint:comments
npx vitest run tests/agent-cache.test.ts tests/agent-tokens.test.ts tests/agent-reasoning.test.ts tests/agent-vault.test.ts tests/agent-fixes-regression.test.ts tests/agent-scope-lease.test.ts tests/agent-rebase-commit.test.ts tests/agent-subagents.test.ts
```

---

## 10. Source Map

| Responsibility | File |
| :--- | :--- |
| Transcript log, snapshot text builder, persisted fields | `src/plugins/agent/engine/transcript.ts` |
| Turn context payload (`buildTurnContext`) | `src/plugins/agent/engine/context-builder.ts` |
| Loop, request assembly, cache fields, anchors, retry guards | `src/plugins/agent/engine/agent-loop.ts` |
| Scope leases, slot allocator, rebase commit, scoped undo/redo | `src/plugins/agent/engine/scope-lease.ts`, `src/plugins/agent/engine/rebase-commit.ts` |
| In-session sub-agent pool, pre-hydration, shared prefix | `src/plugins/agent/engine/subagent-runner.ts` |
| Multi-session runtime store & presence reporting | `src/plugins/agent/runtime/agent-runtime.ts` |
| Token estimation, pruning, compaction, warm-prefix summary | `src/plugins/agent/engine/compaction.ts` |
| Tool output caps, captured-preview labels | `src/plugins/agent/engine/context-window.ts` |
| Route capability rules (cache key, reasoning replay, thinking budget) | `src/plugins/agent/transport/capabilities.ts` |
| Streaming wire adapters and reasoning capture | `src/plugins/agent/transport/{openai,anthropic,gemini,shared}.ts` |
| Round/run logs and sanitization | `src/plugins/agent/engine/run-log.ts` |
| Multi-session & thread persistence, image spooling | `src/plugins/agent/session-storage.ts`, `src/plugins/agent/storage.ts`, `src/plugins/agent/agent-db.ts` |
| API key vault, request header usage | `src/plugins/agent/secret-vault.ts`, `src/plugins/agent/transport/gemini.ts`, `src/plugins/agent/transport/models.ts` |
| Regression tests | `tests/agent-cache.test.ts`, `tests/agent-tokens.test.ts`, `tests/agent-reasoning.test.ts`, `tests/agent-vault.test.ts`, `tests/agent-fixes-regression.test.ts`, `tests/agent-scope-lease.test.ts`, `tests/agent-rebase-commit.test.ts`, `tests/agent-subagents.test.ts` |
