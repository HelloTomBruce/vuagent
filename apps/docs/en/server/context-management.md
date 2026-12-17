# Token Budget & Context Governance

> Runaway long sessions are the most common invisible killer of agent production systems. Without strict governance, a single request after several tool calls can instantly burn hundreds of thousands of tokens — not only making responses painfully slow, but also generating shocking bills and even triggering Context Length Exceeded crashes.

---

## Why "keep the last N turns" doesn't work

Many entry-level agent systems adopt a strategy like "keep only the last 10 turns". In agent scenarios this is completely unreliable:
* A simple user Q&A may consume only 200 tokens;
* But a single `glob`, `fs_read`, or database query by the model can return a JSON result of **30,000–50,000 tokens**;
* The token volume difference between turns can span **2 to 3 orders of magnitude**. Slicing by turn count gives you no way to predict when the context will burst.

---

## A sliding compactor based on real token budgets

`@vuagent/server` insists on **token-based accounting (tokenizer counting plus precise estimation)** as the only budgeting basis:

```text
 ┌──────────────────────────────────────────────────────────────────────────┐
 │ Context window total capacity (e.g. 128K)                                │
 ├──────────────────────┬──────────────────────┬────────────────────────────┤
 │ System prompt &      │ History summary      │ Recent-turn sliding window │
 │ tools                │ fold zone            │ zone (kept in full)        │
 │ (kept at highest     │ (compacted into a    │ (preserves coherence of    │
 │  priority)           │  few bullet lines)   │  the current task)         │
 └──────────────────────┴──────────────────────┴────────────────────────────┘
```

### 1. Automatic sliding window & summary folding
* **Threshold control**: when total context tokens reach the configured safety watermark (e.g. 70% of the full window), the compactor steps in automatically;
* **Summary folding**: older turns are distilled into key goals, core constraints, and completed conclusions, converted into lightweight summary messages; the folded original turns exit the context entirely;
* **Recent turns kept verbatim**: the core interactions of the most recent turns and the currently pending tool calls are preserved in full, ensuring the agent's ReAct reasoning never loses continuity.

### 2. Truncation of oversized tool output
For `grep`, `bash`, or large data-query tools, the server enforces a hard length cap before results enter the context (e.g. any single result over 8KB is truncated automatically, with a note attached: "content truncated; please refine your query"), preventing a single tool call from blowing up the context.

### 3. Multimodal attachment (image) estimation & degradation
* Each input multimodal image is budgeted at roughly 1,000 tokens;
* When history is compacted and folded, image data in historical turns is automatically degraded to the text placeholder `[image]`, freeing large amounts of context and avoiding the memory bloat caused by replaying many images.

---

## Real-time three-segment watermark & frontend gauge

The server emits a `usage` event at every step, splitting the context into three segments:
1. **`system`**: system prompt and global rule consumption;
2. **`history`**: conversation history and context occupation;
3. **`tools`**: tool definitions and execution result occupation.

The frontend component `VaContextWindow` can consume these three segments directly, rendering an intuitive colored segmented progress bar so users and administrators can see the current context watermark at a glance.

---

## System Prompt Assembly & Cache Governance

`@vuagent/server` splits the system prompt into a **static prefix** and a **dynamic runtime snapshot**, preventing per-turn state from invalidating the model provider's prompt cache:

- **Static system prompt**: identity, platform/workspace paths, operating discipline, tool-usage guidance (pruned by tool visibility), skill catalog, project instruction files, and custom instructions — assembled in explicit order by a lightweight `PromptSectionRegistry`.
- **Dynamic runtime snapshot**: current time (with timezone), effective permission mode, workspace permission, and Bash sandbox policy (`direct` / `seatbelt` / `windows-account`, network allowlist mode), injected as a separate second `system` message. Stale snapshots are skipped during history replay and refreshed every turn.

### Key `prompt` namespace settings

| Setting | Default | Description |
| --- | --- | --- |
| `prompt.includeRuntimeContext` | `true` | Enables the static/dynamic split; set `false` to fall back to the legacy inline timestamp and permission block |
| `prompt.includeInstructionFiles` | `true` | Auto-discovers `AGENTS.md` / `CLAUDE.md` (with `.local.md` overlays) from the global data directory (`~/.vuagent/AGENTS.md`) and along the project-root-to-workspace path |
| `prompt.instructionFilesMaxBytes` | `32768` | Total byte budget for project instruction files; truncated with omitted files noted when exceeded |
| `prompt.includeEnvironmentBlock` / `includePermissionBlock` | `true` | Controls the environment and permission blocks (in split mode, permissions are carried by the dynamic snapshot) |
| `prompt.customInstructions` | `""` | Global custom instructions appended at the end of the system prompt (up to 4,000 characters) |

### Tool ordering contract

Tool definitions sent to the model follow a deterministic code-unit lexicographic order (never `localeCompare`): base tools are sorted by name, while deferred tools activated mid-turn via `tool_search` are appended in activation order, keeping the prompt prefix stable across machines and restarts.
