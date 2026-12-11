# Built-in providers & request-header rules

Endpoints, protocols, auth shapes, and domain rules are all driven by **a single preset table** in `packages/protocol/src/providers.ts`:
adding a provider only touches that one file, and the server default endpoint plus the frontend dropdown follow automatically.

## Preset providers

**25 built in**, covering common Chinese providers and mainstream gateways:

- **China**: DeepSeek, Tongyi Qianwen/Bailian (China + international sites), Zhipu GLM, Moonshot/Kimi (China + international sites),
  MiniMax (Anthropic-compatible), Doubao/Volcano Ark, SiliconFlow
- **International**: OpenAI, Anthropic, Google Gemini, Azure OpenAI, Groq, Mistral, xAI,
  Together, Fireworks, Cerebras, OpenRouter
- **Gateways / self-hosted**: OpenCode Zen, OpenCode Go (subscription), Ollama, LM Studio, Custom (OpenAI-compatible)

> **Don't mix up the two OpenCode presets**: Go subscriptions (`oc_sk_` key) use "OpenCode Go (subscription)"
> (the dedicated `/inference/go/openai/v1` gateway); pay-as-you-go uses "OpenCode Zen"
> (`/inference/openai/v1`). The wrong gateway reports 402 insufficient balance or "model not in subscription"
> (verified on 0.9.0).

> The **single source of truth** for endpoints, protocols, auth shapes, recommended models, and context windows is
> the preset table in `packages/protocol/src/providers.ts` — this page deliberately does not enumerate per-provider parameters, to avoid hand-copied drift.
> To see what the current instance actually resolves to:

```bash
vuagent doctor     # Each provider's resolved endpoint + matched domain rules
```

## Request headers auto-injected by domain

**No user configuration needed**: built-in rules match on the `baseUrl` domain and inject on hit.

| Domain | Injected | Why |
|---|---|---|
| `opencode.ai` (incl. subdomains) | `x-opencode-session: <sessionId>` | That gateway routes by session; without the header you hit the wrong upstream session pool |
| `*.openai.azure.com`, `*.cognitiveservices.azure.com`, `*.ai.azure.com` | `api-key: <key>` (**takes over** auth — no `Authorization` is sent) | Azure does not accept Bearer |
| `openrouter.ai` | `HTTP-Referer`, `X-Title` | OpenRouter ranks/throttles per application |

Gateways outside the rules use the `custom` preset. To confirm which rules an endpoint hits:

```bash
vuagent doctor        # Prints each provider's resolved endpoint and matched rules
```

## Attribution header (User-Agent)

Every provider request carries `vuagent/<version> (+https://github.com/HelloTomBruce/vuagent)`,
so gateways can identify the source and reconciliation during troubleshooting is easier. Some relay gateways whitelist/bill by UA; it can be overridden:

| Environment variable | Effect |
|---|---|
| `VUAGENT_USER_AGENT` | **Full-string override** (e.g. `my-gateway/1.0`) |
| `VUAGENT_USER_AGENT_SUFFIX` | Appended after the default string (e.g. `acme` → `vuagent/0.7.2 (+…) acme`) |

An empty string is treated as unset.

## Merge order

```
Protocol default headers (Content-Type / anthropic-version)
  → domain-rule headers (may take over auth: Azure's api-key)
  → attribution header (user-agent, overridable via the env vars above)
  → traceparent (when an outbound trace exists)
```
