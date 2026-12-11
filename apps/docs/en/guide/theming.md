# Theming

Vuagent's entire library is driven by CSS variables — **no JS theme engine**. Override the variables to reskin.

Three-layer theme model:

- **L1 base tokens** (`packages/ui/src/styles/tokens.css`) — color / radius / spacing / shadow; reskinning only touches this layer;
- **L2 semantic tokens** (typography / sizing / z-index / motion sections in the same file) — canonical tiers derived from L1; components must not bypass them and hard-code font sizes / weights / control heights;
- **L3 component hooks** — `--va-<component>-*` (defined inside each component's CSS), affecting a single component only.

## Light/dark switching

Light is the `:root` default; dark is triggered by a `data-theme="dark"` attribute or a `.dark` class on any ancestor (dual selectors, matching shadcn-ecosystem conventions), with zero component awareness.

A complete three-state host example (light / dark / follow system):

```ts
// Host app: three-state switching + localStorage persistence + follow system
const KEY = "vuagent:theme";
type Pref = "light" | "dark" | "system";

const mq = window.matchMedia("(prefers-color-scheme: dark)");
// Read persisted preference: whitelist parsing, invalid values fall back to "system"
let pref: Pref = ((): Pref => {
  const raw = localStorage.getItem(KEY);
  return raw === "light" || raw === "dark" || raw === "system" ? raw : "system";
})();

function apply() {
  const theme = pref === "dark" || (pref === "system" && mq.matches) ? "dark" : "light";
  document.documentElement.dataset.theme = theme;
  // color-scheme makes native scrollbars / form controls / spellcheck highlights follow the theme
  document.documentElement.style.colorScheme = theme;
}

// "Follow system" must listen to change events to track OS theme switches in real time
mq.addEventListener("change", () => {
  if (pref === "system") apply();
});

function setPreference(value: Pref) {
  pref = value;
  localStorage.setItem(KEY, value);
  apply();
}
```

> The Playground host implements exactly this pattern — see `apps/playground/src/console/composables/useTheme.ts`;
> `apps/playground/index.html` inlines an equivalent first-paint script, so a persisted dark preference renders dark on the very first frame with no flash (FOUC protection).

## L2 semantic token cheatsheet

### Typography (font size / line height / weight / tracking)

| Token | Value | Purpose |
| --- | --- | --- |
| `--va-fs-2xs` ~ `--va-fs-2xl` | 10 / 11 / 12 / 13 / 14 / 16 / 20px | Seven-step font-size scale |
| `--va-lh-tight` / `--va-lh-normal` | 1.3 / 1.5 | Line height |
| `--va-fw-medium` / `-semibold` / `-bold` | 500 / 600 / 700 | Font weight |
| `--va-tracking-wide` / `-wider` | 0.04em / 0.06em | Label / uppercase letter-spacing |

### Sizing (control height / icons / z-index)

| Token | Value | Purpose |
| --- | --- | --- |
| `--va-h-sm` / `-md` / `-lg` | 30 / 36 / 44px | Unified height for buttons / inputs / selects |
| `--va-icon-sm` / `-md` / `-lg` | 14 / 16 / 18px | Three icon sizes |
| `--va-z-raised` → `--va-z-toast` | 10 / 50 / 70 / 80 / 90 / 1000 | Mutually exclusive overlay ladder — never invent new values |

### Motion (orchestration protocol)

| Token | Value | Purpose |
| --- | --- | --- |
| `--va-dur-1` / `-2` / `-3` | 120 / 200 / 300ms | Hover/press micro-interactions and overlay enter/exit |
| `--va-dur-4` | 600ms | Slow status bars (progress shrink / countdown feel, e.g. ContextWindow shrinking) |
| `--va-dur-in` + `--va-ease-out-quart` | 180ms | Overlay entrance |
| `--va-dur-out` + `--va-ease-in-quad` | 140ms | Overlay exit (faster and shorter) |
| `--va-ease-spring` | Spring curve | Overshoot for success/emphasis feedback |
| `--va-dur-loop` | 1.8s | Base speed for looping animations (shimmer/spinner/pulse; components fine-tune via calc multipliers; literal durations are blocked by the `tokens:check` gate) |
| `--va-dist-s` / `-m` | 4 / 8px | Enter/exit travel distance |

Under `prefers-reduced-motion: reduce`: decorative animations (loops like shimmer/breathe) are all disabled; functional animations (overlay enter/exit, press feedback) degrade to pure opacity transitions so state changes stay perceivable.

### Motion/light-and-shadow tokens

Canonical tiers for blur steps, glows, gradient endpoints, stage surfaces, and stagger steps (light/dark values differ; see comments in `tokens.css`):

| Token | Value | Purpose |
| --- | --- | --- |
| `--va-blur-1` ~ `-4` | 2 / 8 / 16 / 48px (same in light/dark) | `filter`/`backdrop-filter` blur steps — never invent new values (1 = overlay dim, 2 = top bar / blur-in, 3 = frosted glass reserved, 4 = stage-level ambient halo) |
| `--va-stagger` | 40ms (same in light/dark) | Stagger step for list items (the `useStagger` default) |
| `--va-glow-accent` | Accent-derived dual-ring glow (stroke .35 + soft halo .22) | Emphasis-surface glow: hover light-up, spotlight-card stroke |
| `--va-glow-soft` | Neutral soft halo | Subtle ambient light for cards / heroes |
| `--va-grad-accent-from/-to` | accent → info | Brand gradient (tokenized version of the current `VaGradientText`/`VaGradientFloor` combo) |
| `--va-grad-info-from/-to` | info → success | Cool-toned gradient (secondary emphasis / data scenarios) |
| `--va-shadow-4` | `0 30px 80px …` (light/dark independent) | Stage-level deep shadow: large surfaces like hero / spotlight cards |
| `--va-stage` / `--va-stage-raised` | light `#efede7`/`#ffffff` · dark `#141311`/`#1c1a17` | Stage surface pair: large surface base + raised surface on top |

Shared motion utility classes ship with `@vuagent/ui/styles.css` (`packages/ui/src/styles/motion.css`): `.va-enter-up/-left/-scale`, `.va-exit-*` (shorter, faster exits mapping to the `--va-dur-in/out` skeleton), `.va-crossfade` (skeleton → content crossfade), `.va-fade-in` (empty-state / lightweight fade-in, softened opacity-only tier), `.va-shake` (horizontal ±3px micro-shake on validation failure, × `--va-dur-2`); under reduced-motion, enter/exit degrade to pure opacity and `.va-shake` does not play (error perceivability is carried by the error styling itself).

```html
<!-- Enter/exit: Vue Transition (fill-mode both — no enter-from/leave-to classes needed) -->
<Transition enter-active-class="va-enter-up" leave-active-class="va-exit-up">
  <div v-if="open">…</div>
</Transition>

<!-- Skeleton → content crossfade -->
<div v-if="ready" class="va-crossfade">…</div>

<!-- Staggered list entrance -->
<div v-for="(item, i) in items" :key="item.id" class="va-enter-up" :style="delayStyle(i)">…</div>

<!-- Empty-state fade-in (softened opacity-only tier) -->
<p v-if="!items.length" class="va-xxx__empty va-fade-in">Nothing here yet</p>
```

```ts
// Step defaults to 40ms (--va-stagger), auto-zeroed under reduced-motion; SSR-safe
const { delayStyle } = useStagger();

// Error micro-shake: call the component-exposed shake() on validation failure
// (already exposed by VaStepperForm / VaOtpInput)
stepperRef.value?.shake();
```

### Press feedback / error shake / spotlight / copy feedback

- **Press feedback**: action buttons uniformly carry the `.va-act` base class (`styles/button.css`); `:active` is uniformly `translateY(0.5px) scale(0.985)` (`--va-dur-1`); under reduced-motion the translate is dropped, leaving opacity feedback only. Components no longer invent their own scale values.
- **Row-level press (separate track)**: full-width interactive rows (file tree / notifications / session rows) and overlay option rows (command-menu/dropdown/select) do no translate/scale; `:active` uniformly "mixes the surface 15% toward `--va-ink`" — ink flips with the theme, so the direction adapts (darker in light, lighter in dark); selected/highlighted rows keep their own hue (accent surfaces mix toward accent).
- **Error shake**: on validation failure the target element gets `.va-shake` once — a ±3px horizontal shake (`--va-dur-2` × 2). Inside the library it is triggered programmatically via `useShake()` (VaStepperForm / VaOtpInput `defineExpose({ shake })`, hosts call `ref.value.shake()`); hand-drawn forms can attach the class directly. The shake only directs attention — error semantics must also be conveyed via text/aria.
- **Static spotlight**: attach `.va-spotlight` + `useSpotlight()` to a host element (a composable that writes `--va-spot-x/y` throttled by rAF); `:hover` lights up a radial spotlight. Disabled under `hover: none` and reduced-motion (JS/CSS dual fallback); SSR-safe. Size/color go through the L3 hooks `--va-spot-size` / `--va-spot-color`.
- **Copy feedback**: put copy→check content in a `.va-copy` structure (`__idle`/`__done` stacked in the same cell, zero jump on switch); when copied, attach `.va-copy--done` — a 120ms crossfade plus an ease-spring micro-bounce on the check side. Library consumers: terminal-log / code-diff / message-actions.

```css
/* Glow + stage-level shadow + raised surface combo (spotlight card form) */
.spot-card {
  background: var(--va-stage-raised);
  box-shadow: var(--va-glow-accent), var(--va-shadow-4);
}
```

```vue
<!-- Static spotlight: rAF-throttled pointer tracking, lit on hover
     (auto-disabled on touch / reduced-motion) -->
<template>
  <div
    class="spot-card va-spotlight"
    @pointerenter="spot.onPointerEnter"
    @pointermove="spot.onPointerMove"
    @pointerleave="spot.onPointerLeave"
  >…</div>
</template>
<script setup lang="ts">
const spot = useSpotlight();
</script>
```

### Light-and-shadow components and Glass / Noise surfaces

The three light-and-shadow primitives distilled from the "light-chasing" technique (in the `effects` category, see [Effects & illustration components](/en/components/effects)) directly consume the tokens in the tables above, so hosts don't need to compose shadows themselves:

| Component | Consumed tokens | Semantics |
| --- | --- | --- |
| `VaSpotlightCard` | `--va-glow-accent` + `--va-shadow-1..4` + `--va-card` / `--va-stage-raised` | Spotlight card: glow stroke + tiered shadow + hover pointer spotlight (`elevation` 1-4 switches tiers) |
| `VaScrimEdge` | `--va-scrim` | Edge-fade scrim primitive: media covers / card text protection, configurable in four directions |
| `VaGradientBorder` | `--va-grad-accent-from/-to` (or the info family) + `--va-dur-loop` | Gradient border: `static` two-tone stroke; `running` conic halo = Agent "running" |

```html
<!-- Spotlight card × dark stage coordination: swap the card face to the raised
     stage surface (the component doesn't force it — the host decides) -->
<VaSpotlightCard style="--va-spot-card-bg: var(--va-stage-raised);">
  …
</VaSpotlightCard>

<!-- Media cover text protection: parent needs position:relative -->
<div style="position:relative;">
  <img src="cover.jpg" alt="" />
  <VaScrimEdge direction="bottom" :height="96" />
</div>

<!-- Agent Ops "running": the halo cycle follows --va-dur-loop; static under reduced-motion -->
<VaGradientBorder variant="running"><task-card /></VaGradientBorder>
```

**Glass / Noise restraint rules** (use only on stage / hero-level large surfaces — frosting the whole page blurs the hierarchy into mush; ordinary cards/lists should express layering through `--va-shadow-*` and stroke tiers):

| Token / utility class | Value | Notes |
| --- | --- | --- |
| `--va-surface-glass` | light `rgba(255,255,255,.68)` · dark `rgba(28,26,23,.68)` | Translucent glass surface (carrier for backdrop blur) |
| `--va-surface-raised` | light `#ffffff` · dark `#1c1a17` | Solid fallback surface (scrim backstop where backdrop-filter is unavailable) |
| `.va-glass` | Utility class (ships with `styles.css`) | Translucent surface + blur tier 3 + stroke + top-edge inner highlight; automatically falls back to the `--va-surface-raised` solid scrim under `@supports not (backdrop-filter)` |
| `.va-noise` | Utility class (same as above) | Inline SVG feTurbulence noise (data-URI, 342 bytes < 2KB); overlay opacity hook `--va-noise-o` (default 0.05, recommended ≤0.08), dimmed ×0.6 in dark; swap the texture via `--va-noise-url` |

```html
<!-- Stage/hero-level large surface: noise layered over glass
     (parent position:relative) -->
<section class="va-glass" style="position:relative;border-radius:16px;padding:48px;">
  <div class="va-noise" style="position:absolute;inset:0;" aria-hidden="true"></div>
  <div style="position:relative;">Hero content (below the noise, still selectable)</div>
</section>
```

Static textures and the motion cadence rules do not conflict (`.va-noise` contains no animation/transition, so `reduced-motion` needs no exemption).

### Semantic contrast colors and scrims

| Token | Light | Dark | Purpose |
| --- | --- | --- | --- |
| `--va-accent-contrast` | `#ffffff` | `#1a1917` | Text/icons on solid accent surfaces (`background: var(--va-accent); color: var(--va-accent-contrast)`) |
| `--va-success/warning/danger/info-contrast` | white | dark tones | Same as above, for solid semantic-color surfaces |
| `--va-scrim` | `rgba(26,25,23,.45)` | `rgba(0,0,0,.6)` | Page dimming scrim for dialogs/popovers |
| `--va-skel-bg` / `-hl` | gray base, white highlight | white overlay | Skeleton screens |

## Global reskinning

Override `--va-*` design tokens (full list in `packages/ui/src/styles/tokens.css`):

```css
:root {
  --va-accent: #0f766e;     /* Change the accent color — the whole library follows */
  --va-radius-m: 12px;      /* Rounder controls */
}
```

## Component-level overrides

Every component exposes local variables:

```html
<VaButton style="--va-btn-ink: #4338ca">Purple primary button</VaButton>
```

## Accessibility

All motion respects the system "reduce motion" setting (`prefers-reduced-motion`); interactive components provide full keyboard operation and aria semantics.
