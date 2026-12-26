export interface AgentStrings {
  title: string;
  newChat: string;
  sessionsTitle: string;
  newSession: string;
  deleteSession: string;
  toggleSessions: string;
  busyInSession: (title: string) => string;
  settings: string;
  backToChat: string;
  modelUnconfigured: string;
  byokTitle: string;
  addProvider: string;
  editProvider: string;
  editAction: string;
  deleteAction: string;
  enableProvider: string;
  disableProvider: string;
  providerDisabledTag: string;
  providerNameLabel: string;
  providerUnconfigured: string;
  providerLabel: string;
  baseUrlLabel: string;
  apiKeyLabel: string;
  apiKeyPlaceholder: string;
  apiKeyLocalHint: string;
  apiKeyStoredPlaceholder: string;
  apiKeyLockedPlaceholder: string;
  apiKeyEndpointChangedPlaceholder: string;
  clearKey: string;
  vaultDeviceOn: string;
  vaultUnavailable: string;
  vaultPassphraseOn: string;
  vaultLocked: string;
  vaultUnlock: string;
  vaultLockNow: string;
  vaultSetPassphrase: string;
  vaultChangePassphrase: string;
  vaultDisablePassphrase: string;
  vaultReset: string;
  vaultResetConfirmText: string;
  vaultResetConfirmAction: string;
  vaultPassphraseCurrent: string;
  vaultPassphraseNew: string;
  vaultPassphraseConfirm: string;
  vaultPassphrasePlaceholder: string;
  vaultPassphraseHint: (min: number) => string;
  vaultProtectHint: string;
  vaultPassphraseMismatch: string;
  vaultApply: string;
  vaultCancel: string;
  vaultErrWrong: string;
  vaultErrTooShort: (min: number) => string;
  vaultErrUnavailable: string;
  vaultErrFailed: string;
  vaultLockedRun: string;
  testAndFetch: string;
  testing: string;
  connectedModels: (n: number) => string;
  modelLabel: string;
  contextWindowLabel: string;
  contextWindowAuto: (size: string) => string;
  saveConfig: string;
  savedConfig: string;
  emptyTitle: string;
  emptySubtitle: string;
  configureByokCta: string;
  contextAllPage: string;
  detachSelection: string;
  pickElement: string;
  pickElementActive: string;
  pickElementHint: string;
  insertLayerMention: string;
  removeMention: string;
  mentionNoMatches: string;
  attachImage: string;
  removeImage: string;
  composerPlaceholder: string;
  composerNeedKeyPlaceholder: string;
  send: string;
  stop: string;
  stepsLabel: (n: number) => string;
  stepsFailed: (n: number) => string;
  stepRunning: string;
  workedSummary: (duration: string | null, steps: number) => string;
  workingSummary: (duration: string | null, steps: number) => string;
  failedSummary: (steps: number) => string;
  stepLimitReached: (max: number) => string;
  usageSessionHeading: (calls: number) => string;
  usageInputLabel: string;
  usageCachedSummary: (cached: string, pct: number) => string;
  usageOutputLabel: string;
  usageContextLabel: string;
  usageContextValue: (used: string, limit: string, pct: number) => string;
  closeAction: string;
  usageInline: (calls: number, tokens: string | null, cachePct: number) => string;
  jumpToLatest: string;
  userSelectionBadge: (n: number) => string;
  userImagesBadge: (n: number) => string;
  traceInput: string;
  traceOutput: string;
  retryAction: string;
  queuedNotice: string;
  queuedSendNow: string;
  continuePrompt: string;
  imageOnlyPrompt: string;
  modelSearchPlaceholder: string;
  modelNoMatches: string;
  textOnlyTag: string;
  inputImageUnsupported: string;
  thinking: string;
  thinkingHistoryLabel: string;
  thinkingRoundLabel: (round: number) => string;
  thoughtLabel: string;
  copyAction: string;
  copiedAction: string;
  exportLog: string;
  exportAllLogs: string;
  noLogsYet: string;
  logsExported: (n: number) => string;
  responding: string;
  workingTool: (tool: string) => string;
  streamingOps: (count: number) => string;
  pausedAtLimit: string;
  continueAction: string;
  repeatedErrorStopped: string;
  noProgressStopped: string;
  emptyModelResponse: (reason?: string) => string;
  abortedKept: string;
  doneDefault: string;
  sandboxRejected: string;
  stepMatches: (n: number) => string;
  stepOpsApplied: (n: number) => string;
  dslAppliedSummary: (applied: number) => string;
  dslPartialSummary: (applied: number, failed: number, skipped: number) => string;
  dslCodeBlockLabel: (blocks: number, page?: string) => string;
  stepCheckCounts: (errors: number, warnings: number) => string;
  receiptSummary: (added: number, modified: number, removed: number) => string;
  receiptTokens: (n: number) => string;
  receiptChecked: (errors: number, warnings: number) => string;
  stepOk: string;
  stepError: string;
  diffOtherPages: (n: number) => string;
  diffCompare: string;
  diffExitCompare: string;
  diffCompareAll: string;
  diffSelectChanged: string;
  diffUndo: string;
  diffRedo: string;
  diffUndone: string;
  diffUndoAll: string;
  diffRedoAll: string;
  diffDeleteFrame: string;
  diffSummary: (added: number, removed: number, modified: number) => string;
  subAgentsLabel: string;
  subAgentsAuto: string;
  subAgentsOff: string;
  subAgentsToggleTitle: string;
  subAgentsSummary: (done: number, total: number) => string;
  subAgentsBackground: (running: number) => string;
  subAgentsStopBackground: string;
  corsFileHint: string;
  corsGenericHint: string;
  rateLimitHint: string;
  insufficientBalanceHint: string;
  aborted: string;
  noModelSelected: string;
  mcpTitle: string;
  mcpHint: string;
  mcpLiveLink: string;
  mcpStatusConnected: (endpoint: string) => string;
  mcpStatusConnecting: string;
  mcpStatusOff: string;
  mcpStatusError: (msg: string) => string;
  mcpStatusBridgeNotRunning: (endpoint: string) => string;
  mcpEnable: string;
  mcpDisable: string;
  mcpCopyConfig: string;
  mcpCopyHint: string;
  mcpCopied: string;
  mcpAgentActive: (name: string) => string;
  mcpAgentIdle: string;
  mcpBadgeLive: string;
  mcpBadgeActive: string;
  acpPresetLabel: string;
  acpCommandLabel: string;
  acpCommandPlaceholder: string;
  acpArgsLabel: string;
  acpArgsPlaceholder: string;
  acpCwdLabel: string;
  acpCwdPlaceholder: string;
  acpLocalHint: string;
  acpTestAction: string;
  acpTesting: string;
  acpConnected: (agent: string) => string;
  acpCommandRequired: string;
  acpBridgeRequired: string;
  acpBridgeOutdated: string;
  acpCopyBridgeCmd: string;
  acpStartFailed: string;
  acpPromptFailed: string;
  acpPermissionHeading: string;
  acpPermissionFallback: string;
  acpPresets: {
    antigravity: string;
    codex: string;
    deepseek: string;
    opencode: string;
    custom: string;
  };
  providers: {
    openai: string;
    anthropic: string;
    deepseek: string;
    gemini: string;
    openrouter: string;
    custom: string;
    acp: string;
  };
}

const en: AgentStrings = {
  title: "Agent",
  newChat: "New conversation",
  sessionsTitle: "Conversations",
  newSession: "New conversation",
  deleteSession: "Delete conversation",
  toggleSessions: "Toggle conversations",
  busyInSession: (title) => `Busy in "${title}"`,
  settings: "Settings",
  backToChat: "Back",
  modelUnconfigured: "Verify API key first",
  byokTitle: "Model Settings",
  addProvider: "Add Provider",
  editProvider: "Edit Provider",
  editAction: "Edit",
  deleteAction: "Delete",
  enableProvider: "Enable provider",
  disableProvider: "Disable provider",
  providerDisabledTag: "Disabled",
  providerNameLabel: "Display Name",
  providerUnconfigured: "Needs API key / models",
  providerLabel: "Provider",
  baseUrlLabel: "Endpoint URL",
  apiKeyLabel: "API Key",
  apiKeyPlaceholder: "sk-… / AIza… / sk-ant-…",
  apiKeyLocalHint: "Encrypted before saving in this browser. Set a passphrase to lock saved keys; prefer a scoped, revocable key.",
  apiKeyStoredPlaceholder: "Saved key (encrypted). Type a new key to replace.",
  apiKeyLockedPlaceholder: "Saved key is locked. Unlock to replace.",
  apiKeyEndpointChangedPlaceholder: "Provider or endpoint changed. Enter the key again.",
  clearKey: "Clear Key",
  vaultDeviceOn: "API keys are encrypted locally. Set a passphrase to prevent others using this browser from accessing them.",
  vaultUnavailable: "This environment cannot encrypt saved keys; keys stay for this session only",
  vaultPassphraseOn: "Passphrase protection is on. Keys lock after 30 minutes idle.",
  vaultLocked: "API keys are locked",
  vaultUnlock: "Unlock",
  vaultLockNow: "Lock now",
  vaultSetPassphrase: "Set passphrase",
  vaultChangePassphrase: "Change passphrase",
  vaultDisablePassphrase: "Turn off passphrase",
  vaultReset: "Reset vault",
  vaultResetConfirmText: "Reset vault? All saved API keys will be removed.",
  vaultResetConfirmAction: "Remove all keys",
  vaultPassphraseCurrent: "Current passphrase",
  vaultPassphraseNew: "New passphrase",
  vaultPassphraseConfirm: "Confirm passphrase",
  vaultPassphrasePlaceholder: "Passphrase",
  vaultPassphraseHint: (min) => `At least ${min} characters. Forgot it means re-entering API keys.`,
  vaultProtectHint: "Protects saved keys if local data is copied. It cannot stop scripts in this page.",
  vaultPassphraseMismatch: "Passphrases do not match.",
  vaultApply: "Confirm",
  vaultCancel: "Cancel",
  vaultErrWrong: "Wrong passphrase. Try again.",
  vaultErrTooShort: (min) => `Use at least ${min} characters.`,
  vaultErrUnavailable: "Encryption is unavailable in this environment.",
  vaultErrFailed: "Could not update the vault. Saved keys were left unchanged.",
  vaultLockedRun: "API keys are locked. Unlock to continue.",
  testAndFetch: "Connect & Fetch Models",
  testing: "Fetching…",
  connectedModels: (n) => `${n} model${n === 1 ? "" : "s"} available`,
  modelLabel: "Model",
  contextWindowLabel: "Context Window",
  contextWindowAuto: (size) => `Auto (${size})`,
  saveConfig: "Save Settings",
  savedConfig: "Settings saved",
  emptyTitle: "Agent",
  emptySubtitle: "What would you like to design?",
  configureByokCta: "Configure Model",
  contextAllPage: "No selection",
  detachSelection: "Clear selection",
  pickElement: "Pick layer from canvas or layers panel",
  pickElementActive: "Picking layers (click again or Esc to exit)",
  pickElementHint: "Click any layer on canvas or in Layers to insert @id…",
  insertLayerMention: "Insert @id into prompt",
  removeMention: "Remove layer mention",
  mentionNoMatches: "No matching layers on page",
  attachImage: "Attach reference image",
  removeImage: "Remove image",
  composerPlaceholder: "Ask anything…",
  composerNeedKeyPlaceholder: "Configure an API key in Settings first…",
  send: "Send",
  stop: "Stop",
  stepsLabel: (n) => `${n} step${n === 1 ? "" : "s"}`,
  stepsFailed: (n) => `${n} step${n === 1 ? "" : "s"} · failed`,
  stepRunning: "Working…",
  workedSummary: (duration, steps) => {
    const base = duration ? `Worked ${duration}` : "Worked";
    return steps > 0 ? `${base} · ${steps} step${steps === 1 ? "" : "s"}` : base;
  },
  workingSummary: (duration, steps) => {
    const base = duration ? `Working ${duration}` : "Working…";
    return steps > 0 ? `${base} · ${steps} step${steps === 1 ? "" : "s"}` : base;
  },
  failedSummary: (steps) =>
    steps > 0 ? `Failed · ${steps} step${steps === 1 ? "" : "s"}` : "Failed",
  stepLimitReached: (max) => `Stopped after reaching the ${max}-round step limit before completion.`,
  usageSessionHeading: (calls) => `Conversation total · ${calls} call${calls === 1 ? "" : "s"}`,
  usageInputLabel: "Input",
  usageCachedSummary: (cached, pct) => `(${cached} cached · ${pct}%)`,
  usageOutputLabel: "Output",
  usageContextLabel: "Context window",
  usageContextValue: (used, limit, pct) => `${used} / ${limit} (${pct}%)`,
  closeAction: "Close",
  usageInline: (calls, tokens, cachePct) =>
    `${calls} call${calls === 1 ? "" : "s"}${tokens ? ` · ${tokens} tok` : ""} · cache ${cachePct}%`,
  jumpToLatest: "Jump to latest",
  userSelectionBadge: (n) => `${n} layer${n === 1 ? "" : "s"}`,
  userImagesBadge: (n) => `${n} image${n === 1 ? "" : "s"}`,
  traceInput: "Input",
  traceOutput: "Output",
  retryAction: "Retry",
  queuedNotice: "Queued for next turn",
  queuedSendNow: "Send now",
  continuePrompt: "continue",
  imageOnlyPrompt: "Recreate or refine based on this reference image.",
  modelSearchPlaceholder: "Filter models…",
  modelNoMatches: "No matching models",
  textOnlyTag: "text only",
  inputImageUnsupported: "Selected model does not support image input",
  thinking: "Thinking…",
  thinkingHistoryLabel: "Thinking",
  thinkingRoundLabel: (round) => `Thought · #${round}`,
  thoughtLabel: "Thought",
  copyAction: "Copy",
  copiedAction: "Copied",
  exportLog: "Export log",
  exportAllLogs: "Export work logs",
  noLogsYet: "No work logs recorded yet.",
  logsExported: (n) => `Exported ${n} run log${n === 1 ? "" : "s"}`,
  responding: "Writing response…",
  workingTool: (tool) => `Running ${tool}…`,
  streamingOps: (n) => (n > 0 ? `Drawing on canvas… (${n} op${n === 1 ? "" : "s"})` : "Drafting canvas ops…"),
  pausedAtLimit: "Paused after reaching the round limit. Current progress was kept.",
  continueAction: "Continue",
  repeatedErrorStopped: "Stopped after hitting the same error repeatedly. Earlier progress was kept.",
  noProgressStopped: "Stopped because the canvas was not changing. Earlier progress was kept.",
  emptyModelResponse: (reason) =>
    reason
      ? `Model stopped without text or tool call (${reason}). Retry to continue.`
      : "Model stopped without returning text or a tool call. Retry to continue.",
  abortedKept: "Stopped. Changes drawn so far were kept.",
  doneDefault: "Done.",
  sandboxRejected: "sandbox rejected",
  stepMatches: (n) => `${n} match(es)`,
  stepOpsApplied: (n) => `${n} op(s) applied`,
  dslAppliedSummary: (applied) => `${applied} block${applied === 1 ? "" : "s"} applied`,
  dslPartialSummary: (applied, failed, skipped) => {
    const parts = [`${applied} applied`, `${failed} failed`];
    if (skipped > 0) parts.push(`${skipped} skipped`);
    return parts.join(", ");
  },
  dslCodeBlockLabel: (blocks, page) =>
    `${blocks} DSL block${blocks === 1 ? "" : "s"}${page ? ` · ${page}` : ""}`,
  stepCheckCounts: (errors, warnings) => `${errors} err · ${warnings} warn`,
  receiptSummary: (added, modified, removed) => {
    const parts: string[] = [];
    if (added > 0) parts.push(`+${added} layer${added === 1 ? "" : "s"}`);
    if (modified > 0) parts.push(`~${modified} edited`);
    if (removed > 0) parts.push(`-${removed} removed`);
    return parts.length > 0 ? parts.join(" · ") : "No layer changes";
  },
  receiptTokens: (n) => `${n} token change${n === 1 ? "" : "s"}`,
  receiptChecked: (errors, warnings) => {
    const parts: string[] = [];
    if (errors > 0) parts.push(`${errors} error${errors === 1 ? "" : "s"}`);
    if (warnings > 0) parts.push(`${warnings} warning${warnings === 1 ? "" : "s"}`);
    return parts.length > 0 ? `Check: ${parts.join(" · ")}` : "Check passed: 0 errors · 0 warnings";
  },
  stepOk: "ok",
  stepError: "error",
  diffOtherPages: (n) => `${n} change${n === 1 ? "" : "s"} on other page${n === 1 ? "" : "s"}`,
  diffCompare: "Compare",
  diffExitCompare: "Exit compare",
  diffCompareAll: "Compare all",
  diffSelectChanged: "Highlight",
  diffUndo: "Undo",
  diffRedo: "Redo",
  diffUndone: "Undone",
  diffUndoAll: "Undo all",
  diffRedoAll: "Redo all",
  diffDeleteFrame: "Delete frame",
  diffSummary: (a, r, m) => `+${a} -${r} ~${m}`,
  subAgentsLabel: "Sub-agents",
  subAgentsAuto: "Sub-agents: Auto",
  subAgentsOff: "Sub-agents: Off",
  subAgentsToggleTitle: "Allow this conversation to delegate parallel sub-agents",
  subAgentsSummary: (done, total) => `${done}/${total} done`,
  subAgentsBackground: (running) => `${running} running in background…`,
  subAgentsStopBackground: "Stop",
  corsFileHint:
    "Blocked by CORS from file:// (Origin: null). Use a CORS-friendly provider (OpenRouter, Gemini, DeepSeek, or Anthropic Direct).",
  corsGenericHint:
    "Network or CORS error calling this endpoint. Check the endpoint URL, API key, or local CORS policy.",
  rateLimitHint:
    "Upstream rate limit reached (429). Retry shortly or switch to another model.",
  insufficientBalanceHint:
    "Upstream rejected the request because the account balance or quota is insufficient (429). Top up the provider account or switch API key/model.",
  aborted: "Stopped.",
  noModelSelected: "Connect an API key and select a model in Settings first.",
  mcpTitle: "MCP Server",
  mcpHint: "Let external agents edit this open document through the local bridge.",
  mcpLiveLink: "MCP Server",
  mcpStatusConnected: (endpoint) => `Bridge connected · ${endpoint}`,
  mcpStatusConnecting: "Bridge connecting…",
  mcpStatusOff: "Bridge off",
  mcpStatusError: (msg) => `Unavailable: ${msg}`,
  mcpStatusBridgeNotRunning: (endpoint) => `Local bridge not running (${endpoint}) · retrying…`,
  mcpEnable: "Enable",
  mcpDisable: "Disable",
  mcpCopyConfig: "Copy MCP Config",
  mcpCopyHint: "Copy MCP Config and send to your agent to connect.",
  mcpCopied: "Copied",
  mcpAgentActive: (name) => `Agent connected · ${name}`,
  mcpAgentIdle: "Waiting for an external agent",
  mcpBadgeLive: "MCP · Live",
  mcpBadgeActive: "MCP · Active",
  acpPresetLabel: "Agent Framework",
  acpCommandLabel: "CLI Command",
  acpCommandPlaceholder: "agy / codex-acp / dsh / opencode",
  acpArgsLabel: "Arguments",
  acpArgsPlaceholder: "acp",
  acpCwdLabel: "Working Directory (optional)",
  acpCwdPlaceholder: "Defaults to document folder",
  acpLocalHint: "Runs locally via fish-mcp-bridge over ACP and auto-injects the FISH MCP server. Uses your local CLI sign-in without storing API keys.",
  acpTestAction: "Test Local Agent",
  acpTesting: "Testing…",
  acpConnected: (agent) => `Connected · ${agent}`,
  acpCommandRequired: "Enter a local ACP CLI command in Settings first.",
  acpBridgeRequired: "Local bridge not running. Run `npx -y fish-mcp-bridge serve` in a terminal, then retry.",
  acpBridgeOutdated: "Running fish-mcp-bridge is outdated. Restart it with `npx -y fish-mcp-bridge@latest serve`.",
  acpCopyBridgeCmd: "Copy command",
  acpStartFailed: "Failed to start local ACP agent session.",
  acpPromptFailed: "ACP agent turn failed.",
  acpPermissionHeading: "Permission Required",
  acpPermissionFallback: "Tool call approval",
  acpPresets: {
    antigravity: "Antigravity (agy)",
    codex: "Codex (codex-acp)",
    deepseek: "DeepSeek Harness (dsh)",
    opencode: "OpenCode",
    custom: "Custom ACP CLI"
  },
  providers: {
    openai: "OpenAI",
    anthropic: "Anthropic",
    deepseek: "DeepSeek",
    gemini: "Gemini",
    openrouter: "OpenRouter",
    custom: "Custom",
    acp: "Local Agent (ACP)"
  }
};

export function getStrings(_locale = "en"): AgentStrings {
  return en;
}
