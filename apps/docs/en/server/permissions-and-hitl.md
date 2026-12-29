# Permission Model & HITL Approval Suspension

> Security is the make-or-break point for enterprise-grade agents. `@vuagent/server` defends with three layers — "single-source declaration, intersection-based adjudication, true coroutine suspension" — keeping sensitive operations under complete control.

---

## Permission model: intersection resolution & the Fail-Closed principle

The system supports three security modes:
1. `auto`: fully automatic mode (only for purely read-only, non-destructive tools; rarely enabled globally);
2. `review`: human-in-the-loop approval mode (medium/high-risk tools require a manual click to authorize);
3. `read-only`: read-only guard mode (intercepts all write tools and command-line tools).

### 1. Strict intersection evaluation
The effective mode for each request is the **intersection of request-level config ∩ session-level config**, and the **stricter side always wins**:
```text
           request: auto   ∩   session: review    ──▶ effective: review
           request: review ∩   session: read-only ──▶ effective: read-only
```
Resolution is dispatched by declaration pair:
* **Both declared** (request-level and session-level both given explicitly) → the stricter side wins (the request can only tighten, never loosen the session trust baseline);
* **Unilaterally declared** → the declaring side wins: when a request declares no permission, the session-level mode applies directly — the session mode is the trust baseline the user explicitly stored via the UI, so initiation paths that do not forward a permission (such as auto-turns) are no longer forced back to `review` (mode changes take effect immediately); conversely, if the session has no mode stored, the request's declaration applies;
* **Neither declared** → only then does the server fall back to `review`; an unrecognized mode string is still forcibly downgraded to `review` — **the security semantics are absolutely Fail-Closed, never default-allow**.

**Live re-resolution mid-turn**: when the user changes the session mode through the UI while a turn is running, the latest session mode takes full effect (tightening and loosening both apply) — the request-level mode is only a snapshot from send time, and an explicit user change is the latest intent; tool arbitration picks the change up immediately for subsequent tool calls, while the system prompt keeps declaring the turn-start mode (no rewrite of the current turn's context).

### 2. Deny-Wins approval override
When configuring tool approval policies, the **Deny-Wins** rule applies:
* A config file may add manual approval for low-risk tools;
* But a config file **must never** privately exempt system tools already marked high-risk by the engine (such as `bash`, `fs_write`). Security settings can only be raised, never lowered.

### 3. Single-source prompt declaration
The rules told to the model and the rules enforced by the server-side tool guard come from **the same pure-function computation**.
This fundamentally eliminates model–code cognitive drift, such as "the prompt says it's allowed, but the call gets intercepted" or "the prompt says approval is required, but the tool executes directly".

### 4. Hard floor: unskippable in any mode

Intersection and deny-wins decide *whether* approval is needed; the hard floor decides that **some operations always need it** — it trusts neither the permission mode nor the configuration:

* **Dangerous commands** (POSIX / Windows tables): recursive mass deletion (`rm -rf /`; evaluated per command segment, so `rm foo && rm -rf /` matches too), piping a remote script into a shell (`curl … | sh`), disk/boot destruction (`mkfs`, `dd of=/dev/…`), permission/account destruction, disabling security software, touching credential directories (`~/.ssh`, `$HOME/.aws` and `/Users/x/.ssh` are treated alike);
* **Sensitive paths**: `fs_write` / `fs_edit` targeting `.ssh` / `.aws` / `.gnupg` / `.vuagent` / `.git` or shell rc files;
* A hit forces approval suspension in **every permission mode (including `auto`)**; `requiresApproval=false` cannot override it, and an unanswered card falls back to the existing fail-closed timeout denial;
* Only high-confidence patterns match (`rm -rf node_modules` and a plain `curl` do not) — a false positive costs one manual approval, a miss is covered by the command sandbox below.

---

## Command sandbox & egress allowlist (opt-in, macOS / Windows)

With `security.sandboxProvider = seatbelt`, every `bash_run` command executes inside the macOS system sandbox (`sandbox-exec`); with `= windows-account`, commands run as a low-privilege Windows local account (`vua_sbx`, Users group only) — that account has no NTFS rights at all on other users' profiles (`~/.ssh`, browser cookies, …), so the file wall is the account identity itself; the default `direct` keeps zero regression. On macOS 27+ the sandbox automatically switches to a "write-isolation" profile (the system broke classic `deny default` profiles): only "no writes outside the workspace" is guaranteed; reads and network are no longer OS-restricted — see the dual-style notes in the server README.

All four knobs live in the `security` namespace and are **server-level** (workspace / session cannot override them, so a cloned repo cannot lower its own fence); each has a deployment-level env lock:

| Setting | Env lock | Values | Notes |
|---|---|---|---|
| `security.sandboxProvider` | `VUAGENT_SANDBOX_PROVIDER` | `direct` (default) / `seatbelt` / `windows-account` | Off (run unwrapped) / on (macOS system sandbox) / on (Windows account sandbox) |
| `security.sandboxNetworkProfile` | `VUAGENT_SANDBOX_NETWORK_PROFILE` | `allowlist` (default) / `open` | Restricted: hosts in the allowlist only; open: full network, file limits still apply |
| `security.sandboxNetworkHosts` | `VUAGENT_SANDBOX_NETWORK_HOSTS` | comma-separated `host:port` | Empty = no network at all; takes effect on the next command |
| `security.sandboxExtraReadPaths` | `VUAGENT_SANDBOX_EXTRA_READ_PATHS` | comma-separated absolute paths | **Readable, not writable** inside the sandbox; without `~/.nvm` / `~/.cargo` the sandbox fences off node / git toolchains themselves |

With the sandbox on, `bashEnvPolicy = inherit` is forced down to `safe` — otherwise the parent environment is a jailbreak channel on its own.

* **Three fail-closed gates**: probe (availability / nesting / account & credential) → wall check (four assertions before the first command: workspace readable / credential dirs unreadable / network constraint in place (macOS asserts direct egress blocked, Windows asserts the proxy variables) / no secrets in env) → kernel enforcement (SBPL / NTFS);
* **If the wall cannot be raised, the call is refused** with a multi-line diagnosis (carrying a `sandboxRefused` marker) — never downgraded to unsandboxed execution;
* **bash only**: `fs_*` path fences remain at the application layer;
* **Egress**: in allowlist mode the network goes only through a local proxy, gated per host by `security.sandboxNetworkHosts` (hot reload); denials name the host and emit an `EGRESS_DENIED` ops event.

**Platform support**: macOS (`sandbox-exec`) and Windows (account sandbox) are implemented; Linux has no OS-level sandbox yet.

* **Windows account sandbox (W2) mechanics**: a one-time provisioning step is required before first enablement (run elevated **as the same account that runs the server** — creates the hidden account, generates a random password in-process and stores it DPAPI-encrypted, hides the account from the logon UI; doctor and `sandbox status` detect the state and print guidance). Every command then runs through `icacls` grants (workspace Modify) / explicit credential-dir denies (owner rights, no admin needed) and launches as that account — out-of-wall reads and writes are refused by NTFS itself. The wall check is cached per "policy hash + credential-dir existence bitmap", so a credential directory created after verification gets its deny ACE planted and is re-verified automatically.
* **Windows residual risks (stated, not papered over — "W2 is a file wall, not a prison")**: ① there is no system network wall, only a proxy-based soft constraint — the restricted network mode requires the egress proxy to be running; when it is not, calls are **refused** (unlike macOS, which still has a physical network deny), and programs that ignore proxy variables can still reach the network directly; ② inter-account IPC, named pipes, and pre-installed services remain as attack surface; ③ a timeout-killed call may leave an orphan process running as the sandbox account (still contained by the file wall). For VM-grade isolation evaluate W3 (Windows Sandbox, Pro/Enterprise).

`vuagent sandbox status` reports the live picture (config source `env > DB setting > default`, platform support, sandbox self-check), and `vuagent doctor` has a sandbox check too.

---

## Autonomy ladder: session-level allowlist

Besides Deny/Approve, the approval card offers a third option, **"Always allow this session"**: it approves once and records the tool name in the session's `approvalAllowlist`, so later calls of the same tool skip approval. It expires with the session.

**The hard floor never enters the allowlist**: the guard chain gives the floor precedence → the approval route re-validates before writing (a forged `scope=session` is ignored) → the UI hides the entry on hard-floor cards. Only execution tools without an `interaction` declaration are eligible.


---

## HITL approval: true coroutine suspension (Promise semantics)

Many implementations on the market use the inefficient approach of "write a pending flag to the database ➔ frontend polls the database every second ➔ trigger the callback on a hit", which causes high latency and massive pointless database IO.

Vuagent uses a modern async **coroutine suspension mechanism**:

```text
1. Execution hits a high-risk tool
   │
   ▼
2. Create an async suspension Promise; register the handle
   with SessionPendingActionManager
   │
   ▼
3. Emit the suspended event; the coroutine parks in memory
   (consuming zero CPU)
   │
   ▼
4. The user approves in the frontend; the callback hits
   POST /api/action/:id
   │
   ▼
5. The handle resolve()s immediately; the suspended coroutine
   wakes with zero delay and continues the remaining tool calls
```

---

## Checkpoint persistence & crash self-healing

What happens if the machine suddenly restarts while the coroutine is suspended waiting for user approval?

* **Snapshot on suspension**: at the very moment the coroutine suspends, the full context snapshot of the current turn, the pending tool arguments, and the `actionId` are synchronously written to the persistent store (SQLite/Redis);
* **Recovery on restart**: after the service restarts, the recovery scanner honestly restores the suspended task to its waiting state. When the user reconnects from the frontend, the approval card is still there and can be clicked to wake the task as usual — **the task is never swallowed and never deadlocks**.

---

## Timeout watchdog

Every suspended action is bound to a watchdog timer:
* If no decision arrives within the default timeout (e.g. 60 seconds), the watchdog automatically fires `reject(new TimeoutError())`;
* The coroutine is woken automatically and terminates the operation safely, broadcasting an `aborted` event to the frontend;
* This completely prevents coroutines from leaking in memory indefinitely.
