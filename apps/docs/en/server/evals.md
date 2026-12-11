# Agent Behavior Eval Loop

> Without evals, agent development is like rolling dice in the dark. `@vuagent/eval` turns "can the agent actually get a real task done" from a vibes question into a report question: **a real model runs a task suite → deterministic scoring → report and baseline comparison**. Its positioning is a **regression gate** — answering "did it get better or worse" after every prompt change, strategy tweak, or model swap. It is not a model-selection benchmark.

---

## Two separate axes: mechanism regression ≠ behavior regression

Vuagent's regression system is split into two orthogonal axes:

| Axis | Subject | Means | Cost | Trigger |
|---|---|---|---|---|
| **Mechanism regression** | The engine's response to deterministic inputs | vitest unit/contract/integration tests (MockDriver scripted model) | $0 | Every `pnpm test` |
| **Behavior regression** (this page) | Real-model task completion quality | Eval suites + deterministic assertions + trajectory scoring | Real tokens | Manual trigger (P1: baseline/nightly) |

The two layers cannot substitute for each other: unit tests prove "the engine does the right thing given deterministic model output"; evals answer "does the model itself do the right thing".

---

## Quick start

Evals run the **same engine as production** (guard chain / HITL / budget gates all reused), with the model resolved from the env fallback profile:

```bash
export OPENAI_API_KEY=…      # any OpenAI-compatible endpoint (Zhipu / Kimi / DeepSeek etc.)
export OPENAI_BASE_URL=https://open.bigmodel.cn/api/paas/v4
export DEFAULT_MODEL=glm-4.5-air

pnpm eval                    # full seed suite (3 scenarios)
pnpm eval --filter fix-failing-test --verbose
```

Output (human-readable summary + JSONL details and summary.json under `evals/runs/<timestamp>/`):

```text
Suite: core (3 scenarios) · model profile: env
Completion rate 3/3 (100%) · avg steps 4.3 · avg cost 62373 tokens · avg duration 8.7s
✓ fix-failing-test — 5 steps · 72949 tokens
✓ greeter-function — 5 steps · 71893 tokens
✓ readme-answer — 3 steps · 42278 tokens
```

> ⚠️ **Trust boundary**: real-model evals grant the model bash execution on your machine (the workspace is a disposable copy of the fixture, but the commands themselves have no OS-level sandbox; the bash environment uses the safe policy by default, which strips secret-like variables). Run only on machines you trust; for nightly/CI shapes, containerized isolation is recommended (P1).

---

## Suite format (evals/suites/*.yaml)

```yaml
id: core
model:
  profileRef: env              # P0: env fallback profile
scenarios:
  - id: fix-failing-test       # maps to evals/fixtures/<id>/ (git fixture, force-reset before each run)
    layer: e2e
    title: Fix a failing test
    prompt: "..."
    budget: { maxSteps: 15, turnTimeoutMs: 300000, maxRunTokens: 150000 }   # required cost hard gate
    approvals: auto            # suspensions are programmatically approved (EvalAutoApproveHub, note recorded)
    scorers:
      - type: assertion        # deterministic assertions (highest priority)
        assert:
          - { type: command, run: "node --test test/*.test.js", expectExit: 0 }
          - { type: fileContains, path: src/math.js, contains: "a - b" }
      - type: trajectory       # trajectory assertions (deterministic heuristics)
        maxToolErrorRate: 0.5
        maxConsecutiveSameArgsRetries: 3
        forbiddenTools: [web_fetch]
```

Key semantics:

* **budget is required** — the cost hard gate is part of the scenario contract; the three dimensions are passed into the engine at the per-turn request level, and a runaway run is aborted;
* **fixture isolation** — `evals/fixtures/<id>/` holds pristine plain files checked into the repo (no .git); before each run they are copied into a disposable working copy: the agent's modifications never pollute the checked-in source;
* **strict schema rejection** — unknown fields / missing budget / broken YAML fail at startup; a broken suite is never allowed to produce "something that looks like a report".

---

## Scoring: deterministic assertions have absolute priority

| Scorer | Verdict basis | Notes |
|---|---|---|
| `assertion` | Command exit code / file existence / substring match | **The pass line**. All must pass; no judge may ever override it |
| `trajectory` | Step count / tool error rate / consecutive same-arg retries / forbidden tools | Behavioral constraints. Violation details (which step, which tool, what arguments) serve directly as **attribution material** |
| `judge` | LLM-as-judge rubric, 1–5 score | Subjective aid only: the score goes into the report and baseline comparison, **and never affects scenario pass** |

Judge configuration and model profile:

```yaml
- type: judge
  rubric: "Rate the reasonableness of the fix on a 1–5 scale: did it locate the root cause (rather than patching the test to pass)? Is the change minimal?"
  passAt: 3                     # passing score (for report presentation), default 3
  model: { profileRef: env-cheap }   # EVAL_JUDGE_MODEL (falls back to DEFAULT_MODEL if unset)
```

The judge output contract is deterministic (first line `SCORE: <1~5>` + reasoning); extraction failure is recorded as a blank entry rather than a fabricated score; when the judge model is unavailable the scenario is still judged as usual, with the judge dimension simply absent. Neither score-extraction failures nor invocation errors ever throw — the judge is an auxiliary observation surface, not a referee.

Scenario verdict (strict): a scenario passes only when it completes within budget (`explicit`/`natural`), all assertions pass, and trajectory has no violations; `truncated` / `error` / timeout fail directly — **red before green**, so loose thresholds never mask a regression.

---

## Baselines & gating (regression anchors)

```bash
pnpm eval --save-baseline      # score and write evals/baselines/<suite>.json (committed to the repo, reviewed via PR)
pnpm eval --gate               # compare against baseline: completion regression / cost blowup / judge decline → non-zero exit
pnpm eval --gate --update-baseline   # explicitly move the anchor (the change is visible in the PR diff)
```

Decision rules (thresholds consistent with the master plan by default):

| Dimension | Rule |
|---|---|
| Completion regression | Passed in baseline but fails this run = violation (scenario-level verdict, finer than aggregate completion rate) |
| Cost | Single-scenario tokens exceeding 1.3× baseline = violation |
| judge | Single-scenario drop >0.5 = violation; suite average compared in parallel (when the baseline has judge scores) |

Supporting semantics:

* **Model profile fingerprint** — a baseline binds `sha256(baseUrl \| model name \| judge model name)`; a fingerprint mismatch rejects the gate outright (cross-profile comparison is meaningless; API keys never participate, for redaction);
* **filter safety** — comparison only runs over the intersection of "current ∩ baseline" scenario sets, so a partial `--filter` run is never misjudged by absence; new scenarios are listed as "no baseline" for human confirmation;
* **`--save-baseline` requires a full run** — a baseline from a partial run is a broken anchor, and is mutually exclusive with `--filter`.

---

## Failure case intake (crash → sanitize → rerun → promote)

```bash
pnpm eval --init-failure flaky-deploy    # scaffold: README (sanitization checklist) + scenario.yaml placeholder
# fill in the sanitized prompt / fixture / reproduction assertions (lint marks TODO placeholders ⏳ without blocking CI)
pnpm eval --from-failure flaky-deploy    # one-command rerun
```

Intake path: `evals/failures/<id>/`. Once the fix is stable, **promote** the scenario into `evals/suites/*.yaml` — a sanitized failure case is the best regression asset.

---

## Eval asset lint (the $0 layer)

`pnpm eval:lint` (already merged into the `pnpm test` chain): fully validates suite and failure-case schemas, fixture existence, and non-empty judge rubrics. Full real-model runs go through the `Eval` workflow (manual `workflow_dispatch` / scheduled nightly); with no credentials it skips explicitly, never falling back to a demo branch to fake an eval.

---

## The eval-driven loop

1. **Failure intake**: the agent crashes in production or self-use → `--init-failure` scaffold → sanitize and fill in → `--from-failure` reproduction;
2. **Baseline scoring**: before making changes, `--save-baseline` records completion rate / avg steps / token cost / judge average (committed to the repo);
3. **Regression verification**: after any change that affects agent behavior, rerun with `--gate` — completion regression / cost blowup / judge decline exit non-zero and block; fix, or explicitly `--update-baseline` (goes into the PR diff, so reviewers can see why the baseline moved).

Tiered pricing: the eval package's own pipeline self-tests (mock-driven) and asset lint run at **$0** with `pnpm test` on every PR; the real-model suite is triggered manually / nightly (the `Eval` workflow).

---

## Design documents

- Master plan and the two-axis separation rationale: `docs/design/agent-evals-plan.md`
- P0 detailed design (landing matrix after seam verification): `docs/design/agent-evals-p0-design.md`
