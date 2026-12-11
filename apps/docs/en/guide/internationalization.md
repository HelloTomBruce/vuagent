# Internationalization (i18n)

Vuagent's i18n is a **zero-dependency key-catalog approach** — it does not pull in vue-i18n. The component library injects the copy catalog via `provide/inject`; the default is zh-CN, and the host can switch wholesale or override per key.

## Core concepts

- **Copy catalog (catalog)**: a flat `{ "key": "copy" }` map; keys are `group.entry` dot paths (e.g. `composer.send`);
- **Fallback semantics**: a missing key falls back to the zh-CN default; an unknown key returns the key name as-is (visible during development, never a silent empty string);
- **Interpolation**: `{name}` named placeholders (no plural/ICU syntax — current copy has no need for it).

## Component usage (@vuagent/ui)

Inside components, fetch copy with `useVaCopy()`. **Zero configuration means Chinese** (it falls back to the built-in zh-CN catalog):

```vue
<script setup lang="ts">
import { useVaCopy } from "@vuagent/ui";

const { t } = useVaCopy();
// t("composer.send")                    → "发送"
// t("common.details", { name: "报告" })  → "报告 详情"
</script>
```

## Switching language in the host

Two wiring options:

**① Wrap the component tree in a Provider (renderless; fits the `<Console />` component usage):**

```vue
<script setup lang="ts">
import { VaLocaleProvider, enUS } from "@vuagent/ui";
</script>

<template>
  <VaLocaleProvider :messages="enUS">
    <Console />
  </VaLocaleProvider>
</template>
```

Passing **a subset of keys** overrides those keys locally (shallow-merged over zh-CN); uncovered keys keep the default.

**② The `mountConsole` option (fits the production thin shell's standalone mount):**

```ts
import { mountConsole } from "@vuagent/console-app";

mountConsole("#app", { locale: "en-US" }); // default "zh-CN"
```

## Catalog overrides (custom copy)

The host can provide an override for any key — rewording, hooking up your own translation platform, whatever fits:

```ts
import { VaLocaleProvider } from "@vuagent/ui";

// Override only these two entries; everything else stays zh-CN
const myMessages = {
  "composer.send": "Send it",
  "conversationHeader.untitled": "New chat",
};
```

```vue
<VaLocaleProvider :messages="myMessages">
  <App />
</VaLocaleProvider>
```

## Server & CLI

`@vuagent/server` and `@vuagent/cli` share the same key-catalog pattern (each implements it in place with zero dependencies; no cross-package imports):

**Server (Accept-Language negotiation)**

- The resolver `resolveServerCopy(acceptLanguage)`: scanning tags in order, the first one whose `zh`/`en` prefix matches wins; missing or unrecognizable input falls back to zh-CN;
- Schema metadata of `GET /api/config` (field titles / descriptions / dropdown options) is localized per request header — the built-in Console already sends the current UI language automatically; self-built clients pass the header as needed;
- Structured error responses carry a stable `code` field (e.g. `probe-failed`, `provider-has-bound-models`) so clients can branch programmatically instead of parsing copy;
- Exports: `resolveServerCopy` / `defaultServerCopy` / `ServerCopyFn` / catalogs `serverZhCN` / `serverEnUS`.

**CLI (flag and environment variable)**

```bash
vuagent --lang en doctor     # flag wins
VUAGENT_LANG=en vuagent doctor   # environment variable next (deep modules like lib/lock go through this channel)
vuagent doctor               # defaults to zh-CN
```

An invalid `--lang` value prints the error in the current language and exits with code 2; keys of `--json` machine-readable output are unaffected by language.

## The console host catalog

`@vuagent/console-app` ships a catalog for the `console.*` key space (582 keys, no overlap with the ui key space):

- Mount path: `mountConsole(el, { locale })` merges the `ui catalog + console catalog` internally before providing;
- Component path: console components use `useConsoleCopy()` (exported from console/locale) and fall back to the merged zh catalog when no Provider is present — single-component mounts and tests need no Provider;
- Module-level pure functions (api/reducer) default to `defaultConsoleCopy`; at runtime the caller injects `t` to follow the language.

## Types & API reference

| Export | Description |
|---|---|
| `VaLocaleProvider` | renderless Provider; `props.messages` is a partial override |
| `useVaCopy()` | returns `{ t }`; falls back to the zh-CN ui catalog |
| `provideVaLocale(messages)` | programmatic provide (equivalent to the Provider) |
| `zhCN` / `enUS` | built-in catalogs (574 keys; key sets aligned at compile time) |
| `tDefault` | zh interpolator outside component context (fallback for non-setup modules) |
| `VaMessageKey` / `VaMessages` / `VaMessagesOverride` | catalog types (en is declared as `Record<VaMessageKey, string>`; key drift fails at compile time) |

## Guard

`pnpm locale:check` (already part of the gate chain) verifies: zh/en key sets match, placeholders match, en values contain no Chinese, and ui source contains no bare Chinese literals (except comments and explicit `va-i18n-allow` exemptions). New copy must go through the catalog, or the gate blocks it.

For design details and the decision trail, see [docs/design/i18n-plan.md](https://github.com/HelloTomBruce/vuagent/blob/main/docs/design/i18n-plan.md).
