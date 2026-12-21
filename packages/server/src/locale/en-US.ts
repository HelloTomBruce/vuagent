import type { ServerCopyKey } from "./zh-CN.js";

/**
 * English (US) catalog — mirrors zh-CN.ts key-for-key.
 * The Record<ServerCopyKey, string> annotation enforces key-set parity at
 * compile time (missing/extra keys fail typecheck).
 *
 * Placeholders share zh-CN semantics: `{name}` tokens are substituted by the
 * interpolator; absent params keep the raw token so missed wiring stays visible.
 */
export const serverEnUS: Record<ServerCopyKey, string> = {
  // ---------- server.ts ----------
  "s.server.protocolVersionMismatch":
    "Protocol version mismatch: request sent {requested}, server supports {supported} (major version must match)",
  "s.server.internalError": "Internal server error (see server logs for details)",
  "s.server.payloadTooLarge1MB": "Request body too large (1 MB limit)",
  "s.server.payloadTooLarge32MB": "Request body too large (32 MB limit): compress images or reduce attachments per turn",
  "s.server.metricsUnauthorized": "Unauthorized: /metrics requires a Bearer token (VUAGENT_TOKEN)",
  "s.server.healthProbeFailed": "Probe failed (see server logs for details)",
  "s.server.approvalsBodyObject": "body must be a { enabled?, timeoutMs?, requiresApproval? } object",
  "s.server.approvalsUnknownField": "Unknown field [{key}] (supported: {allowed})",
  "s.server.approvalsFieldBoolean": "body.{key} must be a boolean",
  "s.server.approvalsTimeoutRange": "body.timeoutMs must be a finite number ≥ 1000 (ms)",
  "s.server.approvalsAtLeastOne": "body must include at least one of enabled/timeoutMs/requiresApproval",
  "s.server.toolsBodyObject": "body must be a { enabled } object",
  "s.server.toolsBodyOnlyEnabled": "body only accepts { enabled: boolean }",
  "s.server.toolsEnabledBoolean": "body.enabled must be a boolean",
  "s.server.skillDisabledByManifest":
    "Skill [{name}] is disabled via SKILL.md disable-model-invocation and cannot be enabled here",
  "s.server.mcpNotConfigured": "This server has no MCP config path enabled (mcpConfigPath was not provided)",
  "s.server.mcpCreateBodyObject": "body must be an MCP Server config object",
  "s.server.mcpUpdateBodyObject": "body must be an MCP Server update object",
  "s.server.mcpUnknownField": "Unknown field [{key}]",
  "s.server.modelOverrideUnknownProfile": 'Forbidden: modelOverride.id "{id}" is not a model profile registered on the server',
  "s.server.modelNoImageSupport":
    'Model "{name}" has not declared image input support: enable it under "Model settings → capabilities" and retry',
  "s.server.claimSessionRunning":
    "Session is already running; wait for the current turn to finish or stop it before sending (or pass preempt:true to take over)",
  "s.server.claimPreemptTimeout": "Preempt timed out: the previous turn did not finish wrapping up in time; please retry later",
  "s.server.patchUnsupported":
    "patch (L3 incremental edit) is only available for collaborative components while a suspend is pending; use submit/cancel to finish the interaction",
  "s.server.patchLocalMode":
    "This component declares local-first editing (edits-until-submit): edits accumulate on the client only and patch is not supported; submit the full value once on confirm/retry",
  "s.server.patchOwnedByOtherInstance":
    "This pending turn is owned by another instance (instanceId={instanceId}); this replica cannot accept the patch. Retry routed to the owning instance",
  "s.server.patchValuesInvalid": "Patch content failed validation; fix it and resubmit",
  "s.server.submitValuesInvalid": "Submitted content failed validation; fix it and resubmit",
  "s.server.actionPayloadMismatch":
    "A different decision payload was already recorded for this actionId; submission rejected (possible retry overwrite)",
  "s.server.actionDuplicateSubmit":
    "This decision was already recorded (earlier orphan path); this is a duplicate submission and was not re-processed",
  "s.server.decisionOwnedByOtherInstance":
    "This pending turn is owned by another instance (instanceId={instanceId}); this replica cannot finalize it. Retry routed to the owning instance, or wait for its timeout",
  "s.server.decisionRecordedAfterRestart":
    "Decision recorded and approval card updated; its turn was interrupted by a process restart (honestly marked by recovery) and will not resume",
  "s.server.decisionConcurrentDuplicate":
    "Concurrent duplicate submission: this decision was already delivered and recorded by a concurrent request; returning idempotently",
  "s.server.terminalSpawnFailed": "Terminal failed to start",
  "s.server.terminalDataTooLong": "data must be a string of ≤ 8192 characters",
  "s.server.terminalSizeInvalid": "cols/rows must be numbers",
  "s.server.pickerBusy": "A folder picker dialog is already waiting; finish or cancel it first",
  "s.server.compressSessionRunning": "Session is running; wait for the current turn to finish before compacting",
  "s.server.compressNoHistory": "Session has no compactable history yet",
  "s.server.contextItemNotFound": "Context block [{itemId}] does not exist",
  "s.server.contextToolNotVisible": "Tool [{itemId}] is not in the currently visible set",
  "s.server.historyItemNotFound": "History block [{itemId}] does not exist",
  "s.server.contextItemUnsupported": "Context item [{itemId}] cannot be fetched by id",
  "s.server.imagesMustBeArray": "images must be an array",
  "s.server.imagesTooMany": "At most {max} images per turn",
  "s.server.imageUnsupportedType": "Unsupported image type: {type} (supported: png/jpeg/webp/gif)",
  "s.server.imageMissingData": 'Image "{name}" is missing base64 data',
  "s.server.imageInvalidBase64": 'Image "{name}" has invalid base64 data',
  "s.server.imageTooLarge": 'Image "{name}" exceeds the 5 MB limit',
  "s.server.providerNameRequired": "Provider name cannot be empty",
  "s.server.providerBaseUrlHttpOnly": "API base URL only supports the http(s) protocol",
  "s.server.providerHasBoundModels":
    "This provider still has {count} models bound; migrate them or pass an explicit cascade delete first",
  "s.server.modelNameRequired": "Model name and model id cannot be empty",
  "s.server.capabilityAccepted": "Endpoint accepts this capability parameter",
  "s.server.capabilityAuthFailed": "Authentication failed ({status}); cannot determine capability: {text}",
  "s.server.capabilityRejected": "Endpoint rejected this capability parameter (HTTP {status}): consider unchecking it. {text}",
  "s.server.capabilityNotPointed": "HTTP {status}; the error did not point at the tested capability parameter; cannot determine: {text}",
  "s.server.capabilityProbeHttp": "HTTP {status}: {text}",
  "s.server.capabilityNoResponseBody": "no response body",
  "s.server.capabilityProbeFailed": "Probe failed: {reason}",
  "s.server.capabilityNoneSelected": "No probeable capability checked (output cap cannot be verified cheaply); no request sent",
  "s.server.modelTestMissingModel":
    "Missing model id: pick or fetch a model from the provider before testing the connection",

  // ---------- security.ts ----------
  "s.security.originForbidden":
    'Forbidden: Origin "{origin}" is not whitelisted (same-origin loopback requests are allowed automatically). For local development use {allowed}; for remote access set VUAGENT_TOKEN to enable Bearer auth.',
  "s.security.bearerUnauthorized":
    "Unauthorized: missing or invalid Bearer token; send Authorization: Bearer <VUAGENT_TOKEN>",
  "s.security.byoForbidden":
    "Forbidden: the default security baseline forbids frontend-supplied providerConfig/baseUrl model overrides. " +
    "To enable bring-your-own provider, start the server with VUAGENT_ALLOW_BYO_PROVIDER=1; " +
    'or limit modelOverride to a server-registered profile (e.g. { "id": "prof-xxx" }), or use modelProfileId directly.',

  // ---------- http-body-guards.ts ----------
  "s.httpBodyGuards.bodyObject": "body must be a JSON object",
  "s.httpBodyGuards.nameRequired": "name must be a non-empty string",
  "s.httpBodyGuards.nameTooLong": "name must be at most 200 characters",
  "s.httpBodyGuards.rootPathRequired": "rootPath must be a non-empty string",
  "s.httpBodyGuards.rootPathAbsolute": "rootPath must be an absolute path (received: {raw})",
  "s.httpBodyGuards.rootPathNotWhitelisted":
    'rootPath "{root}" is not within the VUAGENT_WORKSPACE_ROOTS whitelist (allowed prefixes: {prefixes})',
  "s.httpBodyGuards.permissionUnsupported": "permission only supports {allowed} (received: {received})",
  "s.httpBodyGuards.ignorePatternsInvalid": "ignorePatterns must be an array of strings",
  "s.httpBodyGuards.systemInstructionInvalid": "systemInstruction must be a string",
  "s.httpBodyGuards.workspaceIdRequired": "workspaceId must be a non-empty string",
  "s.httpBodyGuards.titleMustBeString": "title must be a string",
  "s.httpBodyGuards.titleTooLong": "title must be at most 200 characters",
  "s.httpBodyGuards.activeModelProfileIdRequired": "activeModelProfileId, when present, must be a non-empty string",
  "s.httpBodyGuards.systemContextInvalid": "systemContext must be a string",
  "s.httpBodyGuards.titleRequiredWhenPresent": "title, when present, must be a non-empty string",
  "s.httpBodyGuards.statusUnsupported": "status only supports {allowed} (received: {received})",
  "s.httpBodyGuards.pinnedBoolean": "pinned must be a boolean",
  "s.httpBodyGuards.archivedBoolean": "archived must be a boolean",
  "s.httpBodyGuards.modelRequired": "model must be a non-empty string",
  "s.httpBodyGuards.providerRequired": "provider must be a non-empty string",
  "s.httpBodyGuards.providerTypeUnknown": 'Unknown provider type "{type}"',
  "s.httpBodyGuards.baseUrlInvalid": "baseUrl must be a valid http(s) URL",
  "s.httpBodyGuards.apiKeyInvalid": "apiKey must be a string",
  "s.httpBodyGuards.contextWindowPositive": "contextWindow must be a positive number",
  "s.httpBodyGuards.capabilitiesObject": "capabilities must be an object",
  "s.httpBodyGuards.parametersObject": "parameters must be an object",
  "s.httpBodyGuards.temperatureNumber": "temperature must be a number",
  "s.httpBodyGuards.isDefaultBoolean": "isDefault must be a boolean",
  "s.httpBodyGuards.providerIdRequired": "providerId, when present, must be a non-empty string",

  // ---------- config-resolver.ts ----------
  "s.configResolver.bodyObject": "body must be a { key: value } object",
  "s.configResolver.unknownKey": "Unknown config key [{key}] (namespace {namespace})",
  "s.configResolver.envLocked": "Config key [{key}] is locked by environment variable {env} and cannot be changed here",
  "s.configResolver.needBoolean": "Config key [{key}] must be a boolean",
  "s.configResolver.needNumber": "Config key [{key}] must be a finite number",
  "s.configResolver.needString": "Config key [{key}] must be a string",
  "s.configResolver.needEnumOption": "Config key [{key}] must be one of the listed options",

  // ---------- admission.ts ----------
  "s.admission.concurrencyLimitReached":
    "Global concurrent turn limit reached; wait for existing tasks to finish or raise the concurrency limit",
  "s.admission.quotaExhausted":
    "Quota exhausted (rolling-window total reached its cap); retry later or adjust the cost quota settings",

  // ---------- rate-limit.ts ----------
  "s.rateLimit.tooManyRequests": "Too many requests ({limit} per {seconds}s window); please retry later",

  // ---------- tool-registry.ts ----------
  "s.toolRegistry.paramsInvalid":
    "Parameter validation failed: {detail}{suffix}. Fix the arguments and retry (do not invent parameters the tool does not support).",
  "s.toolRegistry.paramsErrorCount": " ({count} issues in total; fix them all in one go)",

  // ---------- tool-guards.ts ----------
  "s.toolGuards.disabledByTurnPolicy": "Tool [{name}] is disabled by the current turn policy",
  "s.toolGuards.disabledGlobal": "Tool [{name}] is disabled (re-enable it under Settings → Tools)",
  "s.toolGuards.workspaceReadOnly": "[Workspace permission] This workspace is read-only; write tool [{name}] was blocked",
  "s.toolGuards.readOnlyMode": "[Read-only mode] Current permission mode is read-only; write tool [{name}] was blocked",
  // M1 hard floor (sandbox-hardfloor-plan §4.1): approval-card human-readable titles; key suffix = DangerousCategory
  "s.toolGuards.hardFloor.recursiveDelete": "[Hard floor] Dangerous command: recursive mass deletion ({detail}) — suspended for mandatory human approval; cannot be skipped in any permission mode (incl. auto)",
  "s.toolGuards.hardFloor.pipeRemoteExec": "[Hard floor] Dangerous command: piping remote script into a shell ({detail}) — suspended for mandatory human approval; cannot be skipped in any permission mode (incl. auto)",
  "s.toolGuards.hardFloor.diskDestructive": "[Hard floor] Dangerous command: disk/boot destruction ({detail}) — suspended for mandatory human approval; cannot be skipped in any permission mode (incl. auto)",
  "s.toolGuards.hardFloor.privilegeAccount": "[Hard floor] Dangerous command: permission/account destruction ({detail}) — suspended for mandatory human approval; cannot be skipped in any permission mode (incl. auto)",
  "s.toolGuards.hardFloor.securitySoftware": "[Hard floor] Dangerous command: disabling security software ({detail}) — suspended for mandatory human approval; cannot be skipped in any permission mode (incl. auto)",
  "s.toolGuards.hardFloor.credentialTouch": "[Hard floor] Dangerous command: touching credential directories ({detail}) — suspended for mandatory human approval; cannot be skipped in any permission mode (incl. auto)",
  "s.toolGuards.hardFloor.sensitivePath": "[Hard floor] Sensitive path write ({detail}) — suspended for mandatory human approval; cannot be skipped in any permission mode (incl. auto)",

  // ---------- agent-loop.ts (SSE trajectory card titles) ----------
  "s.agentLoop.userInputTitle": "User input",
  "s.agentLoop.historyTrajLabel": "对话历史",
  "s.agentLoop.modelFallbackTitle": "Model fallback: {from} → {to}",
  "s.agentLoop.modelRetryTitle": "Model request failed; retrying in {seconds}s (attempt {attempt}/{max})",
  "s.agentLoop.planTitleFallback": "Task plan",
  "s.agentLoop.lengthTruncatedNote": "*(Output was cut off at the model's max_tokens limit — with long context, reasoning models can burn a large thinking budget. Raise maxTokens in the model config parameters, or lower the reasoning effort, then retry.)*",
  "s.agentLoop.lengthTruncatedTitle": "Output truncated by max_tokens",
  "s.agentLoop.eofTruncatedNote": "*(The model output stream was interrupted (connection closed without a completion marker) — proxies or gateways may cut long responses under heavy context. Please retry; if it keeps happening, lower the reasoning effort or shrink the context.)*",
  "s.agentLoop.eofTruncatedTitle": "Output stream interrupted (no completion marker)",
  "s.agentLoop.modelThinkingTitle": "Model thinking reply",
  "s.agentLoop.deliverableAssertionBlocked": "Deliverable assertion failed (natural-stop intercepted)",

  // ---------- tool-step-executor.ts (SSE card titles) ----------
  "s.toolStep.approvalTitle": "Tool approval requested: {name}",
  "s.toolStep.execTitle": "Tool execution: {name}",
  "s.toolStep.terminalTitle": "Terminal execution: {name}",
  "s.toolStep.terminalStatusLine": "$ [status: {status} · enforcement: {enforcement}]",
  "s.toolStep.enforcement.direct": "direct (unsandboxed)",
  "s.toolStep.enforcement.seatbelt": "macOS system sandbox",
  "s.toolStep.enforcement.windows-account": "Windows account sandbox",

  // ---------- context-handle.ts (context_recall tool result hint) ----------
  "s.contextHandle.recallEmptyHint":
    "No matching archives. Available archives are listed under context_status's archives list (with tags).",

  // ---------- sse-response.ts (SSE error event) ----------
  "s.sse.turnPreempted": "This session's execution was taken over by a newer request; this connection carries no event stream",

  // ---------- native-picker.ts (native picker reason/hint, delivered via 503 response) ----------
  "s.nativePicker.unsupportedPlatform": "Platform {platform} does not support a native folder picker",
  "s.nativePicker.dialogTitle": "Choose a local project folder as workspace",
  "s.nativePicker.pickerName": "picker",
  "s.nativePicker.zenityMissingHint":
    "zenity is missing: on Debian/Ubuntu run `sudo apt install zenity`; on Fedora run `sudo dnf install zenity`. Retry after installing, or enter an absolute path manually.",
  "s.nativePicker.notFoundReason": "Cannot find {cmd}",
  "s.nativePicker.guiUnavailableHint":
    "Make sure the server was started from a GUI terminal (SSH / headless environments cannot show dialogs); or enter an absolute path manually.",
  "s.nativePicker.desktopUnavailableHint":
    "Make sure the server runs in an interactive desktop session; or enter an absolute path manually.",
  "s.nativePicker.timeoutReason": "Picker timed out (no selection within 10 minutes)",
  "s.nativePicker.timeoutHint": 'Click "New workspace" again to retry, or enter an absolute path manually.',
  "s.nativePicker.spawnFailReason": "System folder picker failed to run",
  "s.nativePicker.failHint": "Retryable; if it keeps failing, enter an absolute path manually.",

  // ---------- tools/system/tool-search-tool.ts (tool result hint) ----------
  "s.toolSearch.activationHint": "Pass query or names to activate the tools you need.",
  "s.toolSearch.activatedHint": "Activated tools' full parameter schemas will be injected next step; you can call them now.",
  "s.toolSearch.noActivationHint": "No tools were activated this time; check the tool names or try different keywords.",

  // ---------- tools/web/search-tools.ts (tool result error) ----------
  "s.webSearch.queryRequired": "query cannot be empty",
  "s.config.execution.__title": "Execution",
  "s.config.execution.__desc": "ReAct loop steps, timeouts, and context budget",
  "s.config.execution.maxSteps.title": "Max steps per turn",
  "s.config.execution.maxSteps.desc": "Cap on model-tool round-trips within a single turn; once reached, the run is force-finished (finishReason=truncated); 0 = no step limit (bounded by turn timeout / token budget / manual abort)",
  "s.config.execution.approvalTimeoutMs.title": "Approval pending timeout (ms)",
  "s.config.execution.approvalTimeoutMs.desc": "How long a pending HITL approval waits for a human decision before being auto-rejected",
  "s.config.execution.modelRequestTimeoutMs.title": "Model request timeout (ms)",
  "s.config.execution.modelRequestTimeoutMs.desc": "Time-to-first-byte cap for a model HTTP request; timeouts are retried with backoff as network errors (increase for slow gateways)",
  "s.config.execution.modelMaxRetries.title": "Model max retries",
  "s.config.execution.modelMaxRetries.desc": "Maximum backoff retries for network/rate-limit/server errors (excluding the initial request); 0 = no retries",
  "s.config.execution.contextBudgetRatio.title": "Context budget ratio",
  "s.config.execution.contextBudgetRatio.desc": "Usable budget relative to the model's context window; sliding-window trimming kicks in once exceeded",
  "s.config.execution.preserveRecentTurns.title": "Recent turns kept when trimming",
  "s.config.execution.preserveRecentTurns.desc": "Number of most recent conversation turns always preserved during sliding-window trimming",
  "s.config.execution.maxToolResultChars.title": "Historical tool result truncation length",
  "s.config.execution.maxToolResultChars.desc": "Max characters kept per historical tool result when compaction trims early turns (default 2000)",
  "s.config.execution.liveToolResultMaxChars.title": "Per-step live tool result cap",
  "s.config.execution.liveToolResultMaxChars.desc": "Immediate head+tail pruning cap applied when a tool result first enters context in the current step (default 30000, can be raised to 100000; 0 = no pruning; earlier history is still narrowed to the historical tool result truncation length)",
  "s.config.execution.contextManagementMode.title": "Context management mode",
  "s.config.execution.contextManagementMode.desc": "hybrid = the model can observe and archive context on its own via tools like context_status, with the framework sliding window unchanged as fallback; model = fully model-driven (the framework only steps in on overflow); harness = framework rules only (context.* tools are hidden from the model)",
  "s.config.execution.contextManagementMode.opt.hybrid": "hybrid (model-driven + framework fallback)",
  "s.config.execution.contextManagementMode.opt.model": "model (model-driven only)",
  "s.config.execution.contextManagementMode.opt.harness": "harness (framework rules only)",
  "s.config.execution.contextHybridCompactRatio.title": "Hybrid mode compaction watermark",
  "s.config.execution.contextHybridCompactRatio.desc": "Watermark that triggers the framework sliding window in hybrid mode (relative to the model window): raising it widens the model's self-archiving range so the sliding window does not trim early blocks the model intends to archive first. In harness mode the context budget ratio applies instead; in model mode the sliding window does not run (only provider overflow triggers self-healing)",
  "s.config.execution.contextPressureWarnRatio.title": "Context pressure warning threshold",
  "s.config.execution.contextPressureWarnRatio.desc": "Occupancy ratio relative to the model window; once exceeded, an archiving hint is injected into the model once (takes effect only in hybrid/model modes)",
  "s.config.execution.contextPressureWarnCooldownSteps.title": "Pressure warning cooldown steps",
  "s.config.execution.contextPressureWarnCooldownSteps.desc": "Minimum number of model-tool steps between two pressure warning injections (prevents repeat spam)",
  "s.config.execution.contextArchiveMinFreedTokens.title": "Archive minimum freed tokens",
  "s.config.execution.contextArchiveMinFreedTokens.desc": "Rejects an archive when the total context token reduction falls below this value (too small an archive is not worth invalidating the prefix cache)",
  "s.config.execution.contextArchiveKeepRecentTurns.title": "Archive tail protected blocks",
  "s.config.execution.contextArchiveKeepRecentTurns.desc": "The most recent N archivable blocks at the tail are protected from archiving (the current context is never collapsed)",
  "s.config.execution.contextArchiveMaxOriginalBytes.title": "Archive original size cap",
  "s.config.execution.contextArchiveMaxOriginalBytes.desc": "Byte cap on the serialized original content of a single archive; archives over the cap are rejected (prevents one archive from bloating the session document)",
  "s.config.execution.turnTimeoutMs.title": "Turn execution timeout (ms)",
  "s.config.execution.turnTimeoutMs.desc": "Watchdog cap for a whole turn: on timeout the turn aborts automatically while keeping completed progress, so a stalled stream cannot hang the turn forever. Request-level timeoutMs can override per request (still clamped); 0 = watchdog disabled (a companion for long-running tasks without a step limit, where stalled-stream hangs are at your own risk)",
  "s.config.execution.maxConcurrentTurns.title": "Global concurrent turn limit",
  "s.config.execution.maxConcurrentTurns.desc": "Cap on turns concurrently in running state: 0 = unlimited; new requests beyond the cap are rejected with 429 (changes take effect immediately while running)",
  "s.config.execution.maxRunTokens.title": "Per-turn token budget cutoff",
  "s.config.execution.maxRunTokens.desc": "When cumulative consumption in a turn (input+output on the billing meter, summed across steps) reaches the cap, the turn aborts automatically while keeping completed progress: 0 = unlimited; a runaway guard complementing the watchdog's wall-clock cap",
  "s.config.execution.modelFallbackIds.title": "Fallback model profiles (ordered)",
  "s.config.execution.modelFallbackIds.desc": "Comma-separated fallback profile ids tried in order when the primary profile fails before the stream starts (rate-limit / server / network errors); no transparent switch once the stream has started emitting text (honest retry boundary)",
  "s.config.execution.parallelTools.title": "Parallel tool execution",
  "s.config.execution.parallelTools.desc": "Within a step, tools with distinct names run in parallel (same-name tools stay mutually exclusive and serial); disabling falls back to the legacy behavior of strictly serial per-tool execution",
  "s.config.execution.finishTaskMode.title": "Explicit terminal protocol (finish_task)",
  "s.config.execution.finishTaskMode.desc": "enforced = the model must call finish_task and pass delivery assertions to declare completion; empty-run wrap-ups without substantive output are rejected and the model is nudged to continue (guardrail against empty runs); off = natural stop (the turn completes when the model stops calling tools; default, backward compatible)",
  "s.config.execution.finishTaskMode.opt.off": "off (natural stop)",
  "s.config.execution.finishTaskMode.opt.enforced": "enforced (explicit terminal + delivery assertions)",
  "s.config.execution.promptCaching.title": "Prompt caching (Anthropic)",
  "s.config.execution.promptCaching.desc": "auto = places cache_control breakpoints at the tail of system and at the last / second-to-last message boundaries in Anthropic requests (capped at 4 total, an Anthropic constraint); cache hits sharply cut input cost for repeated prefixes; off = no breakpoints injected, request shape stays identical to the legacy behavior",
  "s.config.execution.promptCaching.opt.auto": "auto (automatic breakpoints)",
  "s.config.execution.promptCaching.opt.off": "off (no injection)",
  "s.config.security.__title": "Security",
  "s.config.security.__desc": "Default permission mode, Bash sandbox and network boundaries; entries locked by environment variables cannot be changed here",
  "s.config.security.defaultPermissionMode.title": "Default permission mode",
  "s.config.security.defaultPermissionMode.desc": "Default permission mode for new sessions (can still be adjusted per session)",
  "s.config.security.defaultPermissionMode.opt.review": "Strict approval (Review)",
  "s.config.security.defaultPermissionMode.opt.auto": "Autonomous execution (Auto)",
  "s.config.security.defaultPermissionMode.opt.read-only": "Read-only sandbox (Read-Only)",
  "s.config.security.allowPrivateFetch.title": "Allow fetching private addresses",
  "s.config.security.allowPrivateFetch.desc": "Lets web_fetch access intranet/localhost addresses (widens the SSRF surface; enable only for intranet debugging)",
  "s.config.security.allowByoProvider.title": "Allow client-supplied provider config",
  "s.config.security.allowByoProvider.desc": "Lets requests carry their own baseUrl/apiKey (SSRF surface; rejected by default)",
  "s.config.tools.__title": "Tool policy",
  "s.config.tools.__desc": "Global tool execution and deferred loading policy; enable/disable individual tools on the Tools page",
  "s.config.tools.bashTimeoutCeilingMs.title": "Bash timeout ceiling (ms)",
  "s.config.tools.bashTimeoutCeilingMs.desc": "Global ceiling for bash_run command timeouts: neither the model-requested value nor a per-tool timeoutMs override may exceed it (the executor timeout ceiling shares the same source)",
  "s.config.tools.bashEnvPolicy.title": "Bash environment variable policy",
  "s.config.tools.bashEnvPolicy.desc": "Environment for bash_run child processes: safe = safe allowlist (default; secret-like variables are always stripped); strict = minimal set; inherit = full inheritance of the server process environment (the model could read API keys and other secrets via printenv, at your own risk)",
  "s.config.tools.bashEnvPolicy.opt.safe": "safe (allowlist)",
  "s.config.tools.bashEnvPolicy.opt.strict": "strict (minimal set)",
  "s.config.tools.bashEnvPolicy.opt.inherit": "inherit (full inheritance; use with caution)",
  // Sandbox config fields (sandbox-hardfloor-plan §5.4): user-facing copy, no milestone codes or internal jargon
  "s.config.security.sandboxProvider.title": "Bash sandbox",
  "s.config.security.sandboxProvider.desc":
    "Isolate bash commands with a system sandbox (macOS sandbox or Windows account sandbox): commands can only read/write the workspace, cannot reach sensitive directories such as ~/.ssh, and network access follows \"Sandbox network access\". If the sandbox cannot be established the command is refused rather than run unsandboxed. Enabling this forces \"Bash environment variable policy\" from inherit down to safe.",
  "s.config.security.sandboxProvider.opt.direct": "Off (run directly)",
  "s.config.security.sandboxProvider.opt.seatbelt": "On (macOS sandbox)",
  "s.config.security.sandboxProvider.opt.windows-account": "On (Windows account sandbox)",
  "s.config.security.sandboxNetworkProfile.title": "Sandbox network access",
  "s.config.security.sandboxNetworkProfile.desc":
    "Whether commands inside the sandbox can reach the network: Restricted = only the allowlisted addresses are reachable, everything else is blocked (default); Open = full network, while the file restrictions still apply.",
  "s.config.security.sandboxNetworkProfile.opt.allowlist": "Restricted (allowlist only)",
  "s.config.security.sandboxNetworkProfile.opt.open": "Open (full network)",
  "s.config.security.sandboxNetworkHosts.title": "Sandbox network allowlist",
  "s.config.security.sandboxNetworkHosts.desc":
    "Comma-separated host:port entries (e.g. registry.npmjs.org:443); empty means no network at all. Takes effect on the next command.",
  "s.config.security.sandboxExtraReadPaths.title": "Sandbox extra readable directories",
  "s.config.security.sandboxExtraReadPaths.desc":
    "Comma-separated absolute paths (e.g. ~/.nvm, ~/.cargo): readable but not writable inside the sandbox, so toolchains like node and git keep working. Takes effect on the next command.",
  "s.config.tools.deferredLoadingMode.title": "Tool deferred loading mode",
  "s.config.tools.deferredLoadingMode.desc": "Reduces schema token usage from a large set of rarely used UI/MCP tools: off = disabled (default; all schemas injected directly); auto = tools activate on demand via tool_search once visible tools exceed the threshold; always = on-demand loading is always enabled for deferrable tools",
  "s.config.tools.deferredLoadingMode.opt.off": "off (disabled, inject all)",
  "s.config.tools.deferredLoadingMode.opt.auto": "auto (load on demand past threshold)",
  "s.config.tools.deferredLoadingMode.opt.always": "always (always load on demand)",
  "s.config.tools.deferredToolThreshold.title": "Deferred loading tool threshold",
  "s.config.tools.deferredToolThreshold.desc": "With deferredLoadingMode=auto, deferred loading triggers only when the number of visible tools after filtering exceeds this value (default 20)",
  "s.config.prompt.__title": "Prompt",
  "s.config.prompt.__desc": "System prompt assembly blocks and global custom instructions",
  "s.config.prompt.customInstructions.title": "Global custom instructions",
  "s.config.prompt.customInstructions.desc": "User instructions appended to the end of the system prompt (plain text; cannot override the built-in security and tool contract blocks)",
  "s.config.prompt.includeRuntimeContext.title": "Split dynamic runtime context",
  "s.config.prompt.includeRuntimeContext.desc": "When enabled, injects current time, permission mode, and Bash sandbox policy as a separate snapshot (keeps the static system prompt byte-stable for caching); when disabled, falls back to the legacy inline form",
  "s.config.prompt.includeEnvironmentBlock.title": "Include environment block",
  "s.config.prompt.includeEnvironmentBlock.desc": "Injects runtime environment info such as OS / shell / timezone into the system prompt",
  "s.config.prompt.includePermissionBlock.title": "Include permission block",
  "s.config.prompt.includePermissionBlock.desc": "Explains to the model, inside the system prompt, the behavioral boundaries of the current permission mode",
  "s.config.prompt.includeInstructionFiles.title": "Auto-load project instruction files",
  "s.config.prompt.includeInstructionFiles.desc": "Discovers AGENTS.md / CLAUDE.md (with .local.md overlays) from the global data directory and along the project-root-to-workspace path, and injects them into the system prompt",
  "s.config.prompt.instructionFilesMaxBytes.title": "Project instruction files byte budget",
  "s.config.prompt.instructionFilesMaxBytes.desc": "Total byte budget for project instruction files injected into the system prompt; truncated with omitted files noted when exceeded",
  "s.config.references.__title": "External knowledge sources",
  "s.config.references.__desc": "Declarative knowledge sources: named local directories plus usage guidance; the description goes into the system prompt to guide when to retrieve, and retrieval reuses glob/grep/fs_read",
  "s.config.references.declarations.title": "Knowledge source declarations (JSON)",
  "s.config.references.declarations.desc": "A JSON array; each entry like {\"alias\":\"docs\",\"path\":\"../docs\",\"description\":\"when to use\"}. path accepts workspace-root-relative / absolute / ~-expanded paths and must be an existing directory; alias forbids spaces, slashes, and backticks; description states when to use it (goes into the system prompt); up to 32 entries. Entries with broken JSON or missing directories are skipped gracefully",
  "s.config.finops.__title": "Cost quotas",
  "s.config.finops.__desc": "Rolling-window token/cost quota admission; 0 = unlimited, everything off by default for backward compatibility",
  "s.config.finops.windowTokenLimit.title": "Window token limit",
  "s.config.finops.windowTokenLimit.desc": "Cumulative token cap for the whole tenant within the rolling window (locally, the single user is the global tenant); new requests are rejected with 429 once reached; 0 = unlimited",
  "s.config.finops.windowUsdLimit.title": "Window cost limit (USD)",
  "s.config.finops.windowUsdLimit.desc": "Cumulative cost cap within the rolling window (spend is only metered when the pricing table config/model-pricing.json has a match); 0 = unlimited",
  "s.config.finops.windowMs.title": "Quota rolling window (ms)",
  "s.config.finops.windowMs.desc": "Width of the rolling window over which quotas accumulate; defaults to 24 hours",

  // ===== Tool descriptions (s.tools.<name>.description): display-layer EN for /api/tools (Accept-Language) =====
  // zh authoritative source lives at the tool definition sites (model vocabulary); drift is guarded by server tests
  "s.tools.bash_run.description": "Execute a command in the workspace root via the system default shell (POSIX: /bin/sh -c; high-risk action, requires human approval by default).\nExecution contract:\n- Returns { exitCode, stdout, stderr }. A non-zero exit code does NOT throw; all three are returned as usual for you to judge together with the output — legal scenarios such as grep with no matches or conditional checks also yield non-zero exit codes.\n- If it returns sandboxRefused:true (with a hint): the sandbox policy refused or the wall could not be established (fail-closed), and the command was NOT executed on the host; this is a policy refusal — do not retry with a different path or shell syntax to bypass it; explain to the user and ask for approval.\n- When stdout/stderr each exceed about 30000 characters, the tail is kept and the truncated length is noted (failure diagnostics usually appear at the end); empty output does not mean failure — trust exitCode.\n- Every call runs in a fresh shell: cd, export, source, and background jobs do not persist across calls; chain them with && or ; into a single command when needed.\n- && chain semantics: once any step fails (non-zero exit), subsequent commands are not executed and the overall exit code is that of the failed step — before wiring a probe command into an && chain, consider that its failure will silently skip subsequent actions.\n- Default timeout is 30000ms (adjustable via timeoutMs); the timed-out process is killed and the call returns timedOut:true plus whatever partial output was produced. The effective timeout is additionally bounded by the executor's 60s fallback cap.\n- Cannot respond to interactive input: prefer non-interactive usage (-y/--yes, redirection, piping input in); interactive commands suspend until timeout.\n- Commands start in the workspace root; for file read/write and search inside the workspace, prefer the dedicated fs_read/fs_write/fs_edit/glob/grep tools. In direct mode bash is not restricted to workspace paths (path restrictions apply only to the fs_* tools — do not rely on this assumption to protect files outside the workspace; commands touching sensitive paths such as ~/.ssh trigger a hard-line human approval). With the system sandbox enabled, out-of-bounds access or network access outside the allowlist is a policy refusal (fail-closed) — do not retry with a different path or shell syntax to bypass it.\n- Child-process environment variables are sanitized by default (safe: only basic entries such as PATH/HOME are kept on the allowlist; secret-class variables are always stripped, so printenv cannot read API keys); switch to strict (minimal set) or inherit (fully inherit the service process environment; secrets become readable — use with caution) in \"Settings → Tools\".",
  "s.tools.context_archive.description": "Fold earlier turns into a summary you write yourself (the folding channel for model-managed context).\nExecution contract:\n- startBlock must be the first archivable block (expanding contiguously from the oldest unarchived block), and endBlock is the ending block (inclusive);\n- The most recent few blocks at the end are protected and cannot be archived; the summary must preserve the task goal, key decisions, important data, and unfinished items;\n- Archiving is not loss: the original text is kept permanently and can be retrieved at any time by tag/keyword via context_recall;\n- On validation failure a specific reason and correction guidance are returned — adjust the parameters per the guidance and retry; do not give up on archiving.",
  "s.tools.context_recall.description": "Retrieve the archived original text of history (the retrieval channel for model-managed context).\nExecution contract:\n- Without arguments, returns metadata for all archives; tag matches exactly / keyword fuzzy-matches within summaries and original text;\n- full=true returns the original messages of matching archives (paginated via offset/limit, 200 per page max);\n- Archives confirmed useless need no deletion — archives do not consume the current context budget.",
  "s.tools.context_status.description": "View current context usage and structure (the observation entry point for model-managed context).\nReturns: requestTokens (what the model actually received in the request) and totalTokens (including full history already trimmed away by the auto sliding window),\na list of turn blocks (each block's index/size/content preview, for context_archive block selection) and the archive inventory.\nSegmentation (system prompt/conversation history/tool results), remaining budget (remainingTokens, counted per requestTokens),\nUsage guideline: no archiving is needed while the remaining budget is ample; when usage nears the budget (remainingTokens below about 15%)\nand early history no longer has direct relevance to the current task, consider folding with context_archive.",
  "s.tools.finish_task.description": "Announce completion of this task. Substantive output (a body reply or tool artifacts) must already exist before calling; summary states what was done and the result, and deliverables lists the deliverables. If the delivery assertions do not pass, finish the remaining work and call again.",
  "s.tools.fs_edit.description": "Perform exact string replacement on an existing file inside the workspace sandbox (preferred for targeted edits, over fs_write full rewrites).\nExecution contract:\n- oldString/newString are literal text (the exact source, including indentation and newlines), not regex; you must first read the exact content with fs_read before editing.\n- oldString must match uniquely in the file; multiple occurrences are rejected with the match count reported — in that case expand the context (include a few more surrounding lines) to make it unique, or explicitly pass replaceAll=true to replace all.\n- Zero matches raises an error: common causes are inconsistent indentation/newlines/full-width vs half-width characters; copy from the fs_read output, do not reconstruct from memory.\n- Returns { filePath, success, replaced, sizeBytes }; replaced is the actual number of replacements.\n- Paths resolve against the workspace root; paths outside the workspace are rejected with a Security Violation error — confirm with the user in that case, do not switch to bash_run to bypass the boundary.",
  "s.tools.fs_read.description": "Read the content of a file inside the workspace sandbox.\nExecution contract:\n- Returns { filePath, content, sizeBytes, totalLines, truncated }; content is UTF-8 text.\n- Full reads (without offset/limit) are never truncated — large files consume substantial context; for files over 2000 lines always read in pages with offset/limit.\n- offset is the 1-based starting line number and limit is the maximum number of lines to read this call (default 2000); truncated=true means more content follows — continue reading with offset.\n- Paths resolve against the workspace root; paths outside the workspace (e.g. ../, absolute paths pointing outside) are rejected with a Security Violation error — confirm with the user in that case, do not switch to bash_run to bypass the boundary.\n- Nonexistent files or non-UTF-8 content return an error message; empty content is never silently returned.",
  "s.tools.fs_write.description": "Write or modify a file inside the workspace sandbox.\nExecution contract:\n- Full-overwrite semantics: content completely replaces the target file's content, it does not append; read the existing file with fs_read before modifying it.\n- Prefer fs_edit for targeted changes (exact string replacement) to avoid wasting context on full rewrites of large files.\n- Parent directories are created recursively when missing; returns { filePath, success, writtenBytes }.\n- Paths resolve against the workspace root; paths outside the workspace are rejected with a Security Violation error — confirm with the user in that case, do not switch to bash_run to bypass the boundary.",
  "s.tools.glob.description": "Find file paths by glob pattern within the workspace (use grep for content search).\nExecution contract:\n- Patterns are relative to the workspace root and support ** (across directories), * (within a single segment), ? (single character), e.g. `src/**/*.ts`, `packages/*/package.json`.\n- Automatically skips node_modules / .git / dist and similar directories; results are sorted by file modification time descending (most recently changed first), capped at 100 entries.\n- Returns { pattern, count, truncated, files: [{ path, modifiedAt }] }; files is an empty array when there are no matches (not an error).",
  "s.tools.grep.description": "Regex search over workspace file contents (prefer this tool over running grep inside bash_run when locating code).\nExecution contract:\n- pattern is JavaScript regex source (without delimiters), case-sensitive by default; flags accepts 'i' (case-insensitive) etc. ('g' is appended automatically).\n- Optional include filters file names by glob (e.g. `*.ts`); automatically skips node_modules/.git/dist, binary files, and files over 1MB.\n- Hits are grouped by file and output as `relative path:line: line content`, capped at 250 entries (truncated=true means more exist; narrow the pattern or include).\n- Returns { pattern, matchCount, truncated, filesMatched, matches }; no hits return an empty array (not an error).",
  "s.tools.skill.description": "Load a skill's body by name from the \"Available Skills\" catalog (knowledge injected on demand).\nExecution contract:\n- name is a kebab-case skill name from the \"Available Skills\" catalog in the system prompt;\n- Returns the full Markdown body of that skill (frontmatter stripped); unknown skills raise an error;\n- Call only when you need to execute the specific task that skill encapsulates; do not guess skill content from training impressions.",
  "s.tools.tool_search.description": "Search and activate deferred tools from the \"On-Demand Tools\" catalog by name or keyword (making their full parameter schemas available to you on the next turn).\nExecution contract:\n- Pass names (an array of exact tool names) or query (keyword fuzzy-matching names and descriptions), or both;\n- Once activated, the target tool can be called directly from the next turn without re-activation;\n- Activate only the tools the current task actually needs; keep irrelevant tools from occupying the context window.",
  "s.tools.ui_agent_plan.description": "Display the task execution step plan and a real-time progress checklist.\nUpdate discipline (important: the user relies on the plan card to track progress in real time):\n- Call this tool to declare the step checklist before starting task execution, and set the first step to running;\n- After each step completes, immediately call this tool again to update status (set that step to done and the next step to running) — do not wait until everything is done to update in one shot;\n- Only one step may be running at a time; when a step did not actually succeed, set it to error and continue with subsequent steps;\n- On each re-call, steps must carry the complete checklist (including the final status of completed steps), not only the changed steps;\n- With collaborative:true (collaboration mode), you are suspended waiting for the user to edit/confirm the plan on the card — do not poll or call this tool repeatedly;",
  "s.tools.ui_ai_answer.description": "Use when a conclusive answer needs cited sources: [1][2] superscript markers in the body + a source list",
  "s.tools.ui_approval_card.description": "Approval card for sensitive high-risk operations; suspends and waits for a human decision",
  "s.tools.ui_change_summary.description": "Show a change summary card when wrapping up a turn of work: file list, lines added/removed, elapsed time, and tool call count",
  "s.tools.ui_code_diff.description": "Show a before/after comparison of code or config file changes (Diff)",
  "s.tools.ui_comment_thread.description": "Display threads of agent-drafted comments/review feedback, with pending-review items visually distinguished from finalized comments",
  "s.tools.ui_data_table.description": "Call when the user must supply structured row data in bulk (rosters / mapping tables / config item lists): render a table with add/remove rows and suspend awaiting submission",
  "s.tools.ui_deploy_status.description": "Render a dedicated visualization card for microservice deployment progress and health checks",
  "s.tools.ui_file_tree.description": "Display the workspace code directory tree or the structure of changed files",
  "s.tools.ui_form.description": "Call when the user must supply additional structured information (parameters, config, credentials): render a form and suspend awaiting filled-in submission. Prefer ui_data_table for bulk row data collection; prefer ui_wizard for multi-step wizards",
  "s.tools.ui_metric_chart.description": "Display business metrics, latency monitoring, or trend charts",
  "s.tools.ui_option_picker.description": "Call when multiple candidate options require a user decision (technology selection / direction calls): render option cards and suspend awaiting a selection",
  "s.tools.ui_preview_segment.description": "Render a segmented single-choice control and switch data views locally (presentational only; interactions stay client-side)",
  "s.tools.ui_preview_slider.description": "Render a draggable replica-count slider and estimate the monthly cost locally in real time (presentational only; interactions stay client-side)",
  "s.tools.ui_preview_sort.description": "Render a list with move-up/move-down reordering and reorder items locally (presentational only; reordering stays client-side)",
  "s.tools.ui_preview_toggle.description": "Render a toggle control and preview the effect description of enabling/disabling locally (presentational only; interactions stay client-side)",
  "s.tools.ui_task_board.description": "Display task breakdown, assignment, and status transitions as a multi-column board (columns + task cards)",
  "s.tools.ui_trajectory.description": "Display a multi-swimlane timeline ledger and event pipeline",
  "s.tools.ui_wizard.description": "Call when the user must supply a larger amount of structured information step by step (setup wizards / multi-stage settings): render a step-by-step form and submit all step values at once",
  "s.tools.web_fetch.description": "Fetch a public http(s) URL and return the content decoded as text (for reading web pages / API responses).\nExecution contract:\n- Supports http(s) only; rejects private-network/localhost addresses by default (SSRF protection, including per-hop re-checks on redirects). For intranet debugging, enable \"Allow fetching private addresses\" in settings or set VUAGENT_ALLOW_PRIVATE_FETCH=1.\n- Returns { url, status, contentType, truncated, content }; content is the response body text (HTML is not parsed, returned as-is), truncated beyond 50000 characters (truncated=true), and additionally capped early at a 512KB byte limit.\n- Non-2xx responses do not raise; the real status and response body are returned (error pages are information too); redirects are followed manually hop by hop (SSRF policy re-checked per hop, at most 3 hops); network unreachable/timeout (connection-level timeout ~30s) returns an error message.\n- Pair with web_search for real-time information (if configured); this tool only fetches the given URL and performs no content extraction or summarization.",
};
