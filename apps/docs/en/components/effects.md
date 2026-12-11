<script setup lang="ts">
import { computed, ref } from "vue";
import {
  VaTextReveal,
  VaBlurCrossfade,
  VaGradientFloor,
  VaGradientText,
  VaGridBackground,
  VaTiltCard,
  VaSpotlightCard,
  VaScrimEdge,
  VaGradientBorder,
  VaVoiceOrb,
  VaAgentTeam,
  VaModelWheel,
} from "@vuagent/ui";

// —— 1. VaTextReveal: click to replay (incrementing key remounts it, replaying on viewport entry) ——
const revealKey = ref(0);

function replayReveal() {
  revealKey.value += 1;
}

// —— 2. VaBlurCrossfade: task phase switching ——
type TaskPhase = "queued" | "running" | "done";

const phase = ref<TaskPhase>("queued");

const phaseMeta: Record<TaskPhase, { label: string; hint: string }> = {
  queued: { label: "Queued", hint: "The task has been submitted to the execution queue and is waiting for an idle Agent to pick it up." },
  running: { label: "Running", hint: "The Agent is working through its toolchain: gathering material → drafting a plan → self-checking." },
  done: { label: "Done", hint: "All assertions passed; the artifacts have been archived and posted back to the session timeline." },
};

const phases: TaskPhase[] = ["queued", "running", "done"];

// —— 3. Gradient decoration: text flow toggle ——
const gradientAnimated = ref(true);

function toggleGradientFlow() {
  gradientAnimated.value = !gradientAnimated.value;
}

// —— 4. VaGridBackground: drift direction switching ——
type GridDir = "diagonal" | "up" | "down" | "left" | "right";

const gridDirection = ref<GridDir>("diagonal");

const gridDirs: Array<{ key: GridDir; label: string }> = [
  { key: "diagonal", label: "Diagonal" },
  { key: "up", label: "Up" },
  { key: "down", label: "Down" },
  { key: "left", label: "Left" },
  { key: "right", label: "Right" },
];

const gridDirLabel = computed(
  () => gridDirs.find((d) => d.key === gridDirection.value)?.label ?? "Diagonal",
);

// —— 5. VaTiltCard: pure pointer interaction (hover driven), no extra state needed ——

// —— 7. VaSpotlightCard: glow/spot toggles + elevation levels ——
const spotGlow = ref(true);
const spotSpot = ref(true);
type SpotElevation = 1 | 2 | 3 | 4;
const spotElevation = ref<SpotElevation>(4);
const spotElevations: SpotElevation[] = [1, 2, 3, 4];

// —— 8. VaScrimEdge: four-direction switching ——
type ScrimDir = "bottom" | "top" | "left" | "right";
const scrimDirection = ref<ScrimDir>("bottom");
const scrimDirs: Array<{ key: ScrimDir; label: string }> = [
  { key: "bottom", label: "Bottom" },
  { key: "top", label: "Top" },
  { key: "left", label: "Left" },
  { key: "right", label: "Right" },
];

// —— 9. VaGradientBorder: static / running switching ——
type BorderVariant = "static" | "running";
const borderVariant = ref<BorderVariant>("static");
const borderVariants: Array<{ key: BorderVariant; label: string }> = [
  { key: "static", label: "Static border" },
  { key: "running", label: "Running halo" },
];

// —— 6. Illustration trio: voice orb state / agent team / model wheel ——
type OrbState = "idle" | "listening" | "speaking";

const orbState = ref<OrbState>("listening");

const orbStates: Array<{ key: OrbState; label: string }> = [
  { key: "idle", label: "Idle" },
  { key: "listening", label: "Listening" },
  { key: "speaking", label: "Speaking" },
];

const orbStateLabel = computed(
  () => orbStates.find((s) => s.key === orbState.value)?.label ?? "Idle",
);

const teamAgents = ref([
  { id: "planner", name: "Planner" },
  { id: "coder", name: "Coder" },
  { id: "tester", name: "Tester" },
  { id: "reviewer", name: "Reviewer" },
  { id: "ops", name: "Ops" },
]);

const wheelModels = ref([
  { id: "glm", name: "GLM" },
  { id: "deepseek", name: "DeepSeek" },
  { id: "qwen", name: "Qwen" },
  { id: "kimi", name: "Kimi" },
  { id: "doubao", name: "Doubao" },
  { id: "hunyuan", name: "Hunyuan" },
]);

// Shared style for the demo control chips (selected state follows the brand accent)
function chipStyle(active: boolean) {
  return {
    padding: "5px 14px",
    fontSize: "13px",
    borderRadius: "8px",
    cursor: "pointer",
    border: `1px solid ${active ? "var(--va-accent)" : "var(--va-color-border, #e2e8f0)"}`,
    color: active ? "var(--va-accent)" : "var(--vp-c-text-1)",
    background: "var(--va-color-surface, #ffffff)",
    fontWeight: active ? 600 : 400,
  };
}
</script>

# Effects & illustration components

> Lightweight motion and pure CSS / SVG illustrations: character-by-character text reveal, blurred content crossfade, gradient text and a floor glow, a slowly drifting grid backdrop, a pointer-driven 3D tilt card, a spotlight / scrim / gradient-border trio of light primitives, and three ready-to-use decorative illustrations — adding texture to a zero-dependency product UI. All motion respects `prefers-reduced-motion` and degrades automatically.

---

## 1. VaTextReveal — Character-by-character text reveal

An IntersectionObserver-based entrance motion: text is split by word or character and emerges staggered from a slight blur and offset, triggered automatically when scrolled into the viewport. With `once` set to `false`, leaving and re-entering the viewport replays it.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Character-by-character reveal (plays on viewport entry; click to replay)</div>
  <VaTextReveal
    :key="revealKey"
    text="Let every agent response emerge slowly out of stillness"
    by="char"
    :stagger="90"
    :delay="120"
    :duration="520"
    as="h3"
    :once="false"
    style="font-size:26px;line-height:1.6;"
  />
  <div style="margin-top:16px;">
    <button type="button" :style="chipStyle(false)" @click="replayReveal">Replay</button>
  </div>
</div>

### Code example

```vue
<script setup lang="ts">
import { VaTextReveal } from "@vuagent/ui";
</script>

<template>
  <VaTextReveal
    text="Let every agent response emerge slowly out of stillness"
    by="char"
    :stagger="90"
    :delay="120"
    :duration="520"
    as="h3"
    :once="false"
  />
</template>
```

---

## 2. VaBlurCrossfade — Blurred crossfade transition

When the content key `target` changes, the old content blurs out while the new content blurs in with a slight rise — great for lightweight state switches like task phases or tab panels; duration, blur radius and offset are all adjustable.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Task phase transitions (click the buttons and watch the blurred crossfade)</div>
  <div style="display:flex;gap:8px;margin-bottom:16px;">
    <button
      v-for="p in phases"
      :key="p"
      type="button"
      :style="chipStyle(phase === p)"
      @click="phase = p"
    >{{ phaseMeta[p].label }}</button>
  </div>
  <VaBlurCrossfade :target="phase" :duration="360" :blur="10" :rise="10">
    <div style="padding:16px 20px;border:1px solid var(--va-color-border, #e2e8f0);border-radius:10px;background:var(--va-color-surface-soft, #f8fafc);">
      <strong>Current phase: {{ phaseMeta[phase].label }}</strong>
      <p style="margin:6px 0 0;font-size:13px;line-height:1.7;color:var(--vp-c-text-2);">{{ phaseMeta[phase].hint }}</p>
    </div>
  </VaBlurCrossfade>
</div>

### Code example

```vue
<script setup lang="ts">
import { ref } from "vue";
import { VaBlurCrossfade } from "@vuagent/ui";

const phase = ref<"queued" | "running" | "done">("running");
</script>

<template>
  <VaBlurCrossfade :target="phase" :duration="360" :blur="10" :rise="10">
    <p>Current phase: {{ phase }}</p>
  </VaBlurCrossfade>
</template>
```

---

## 3. VaGradientFloor / VaGradientText — Gradient text & gradient floor glow

A pair of purely decorative components: `VaGradientFloor` lays a two-tone glow at the bottom of its host and breathes slowly (the host must provide a `relative` positioned container); `VaGradientText` renders gradient text via `background-clip`, and with `animated` on, the gradient flows slowly.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Breathing floor glow + gradient text (flow currently: {{ gradientAnimated ? "on" : "paused" }})</div>
  <div style="position:relative;overflow:hidden;border-radius:10px;padding:48px 24px 72px;text-align:center;">
    <VaGradientFloor :height="280" :position="0.5" :opacity="0.6" breathing />
    <div style="position:relative;font-size:30px;font-weight:700;line-height:1.4;">
      <VaGradientText text="Lightweight motion that adds texture to product UIs" :angle="120" :animated="gradientAnimated" />
    </div>
    <p style="position:relative;margin:10px 0 0;font-size:13px;color:var(--vp-c-text-2);">A two-tone glow breathes slowly at the bottom of the page while the gradient text drifts along 120°.</p>
  </div>
  <div style="margin-top:16px;">
    <button type="button" :style="chipStyle(gradientAnimated)" @click="toggleGradientFlow">{{ gradientAnimated ? "Pause flow" : "Resume flow" }}</button>
  </div>
</div>

### Code example

```vue
<script setup lang="ts">
import { VaGradientFloor, VaGradientText } from "@vuagent/ui";
</script>

<template>
  <!-- Floor is an absolutely positioned decoration layer: the host container needs position:relative and ideally overflow:hidden -->
  <div style="position:relative;overflow:hidden;padding:48px 24px;text-align:center;">
    <VaGradientFloor :height="280" :position="0.5" :opacity="0.6" breathing />
    <VaGradientText text="Lightweight motion that adds texture to product UIs" :angle="120" animated />
  </div>
</template>
```

---

## 4. VaGridBackground — Grid background

A slowly drifting fine grid backdrop with naturally fading edges, ideal as a background layer for hero sections or empty states; business content goes in the default slot and always sits above the grid. Five drift directions are supported; set `speed` to `0` to freeze it completely.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Grid backdrop drifting · current direction: {{ gridDirLabel }}</div>
  <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px;">
    <button
      v-for="d in gridDirs"
      :key="d.key"
      type="button"
      :style="chipStyle(gridDirection === d.key)"
      @click="gridDirection = d.key"
    >{{ d.label }}</button>
  </div>
  <VaGridBackground :size="44" :speed="1.2" :direction="gridDirection" :fade="80">
    <div style="padding:56px 24px;text-align:center;">
      <div style="font-size:20px;font-weight:700;">Give every interface room to breathe</div>
      <p style="margin:8px 0 0;font-size:13px;color:var(--vp-c-text-2);">A slowly drifting grid backdrop · fading edges · content sits above the default slot</p>
    </div>
  </VaGridBackground>
</div>

### Code example

```vue
<script setup lang="ts">
import { VaGridBackground } from "@vuagent/ui";
</script>

<template>
  <VaGridBackground :size="44" :speed="1.2" direction="diagonal" :fade="80">
    <div style="padding:56px 24px;text-align:center;">Hero copy goes in the default slot</div>
  </VaGridBackground>
</template>
```

---

## 5. VaTiltCard — 3D tilt card

A pointer-driven 3D tilt card: on hover it computes `rotateX / rotateY` from the pointer position, with an optional tracking glare highlight and slight zoom for a sense of depth; it degrades to a static card under `reduced-motion` and on touch devices.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">3D tilt card (hover and move over the card to see the tilt and glare)</div>
  <div style="display:flex;justify-content:center;padding:16px 0 8px;">
    <VaTiltCard :max-tilt="14" :perspective="800" glare :glare-opacity="0.22" zoom style="width:340px;">
      <div style="padding:24px;border:1px solid var(--va-color-border, #e2e8f0);border-radius:16px;background:var(--va-color-surface-soft, #f8fafc);">
        <div style="font-size:12px;font-weight:600;letter-spacing:1px;color:var(--va-accent);">AGENT · AUTONOMOUS</div>
        <div style="margin-top:10px;font-size:18px;font-weight:700;">Deep code inspection task</div>
        <p style="margin:8px 0 0;font-size:13px;line-height:1.7;color:var(--vp-c-text-2);">As the pointer crosses the card, rotateX / rotateY update in real time and the glare sweeps across the surface.</p>
        <div style="margin-top:14px;font-size:12px;color:var(--vp-c-text-2);">Max tilt 14° · perspective 800px · glare 0.22 · hover zoom 1.02</div>
      </div>
    </VaTiltCard>
  </div>
</div>

### Code example

```vue
<script setup lang="ts">
import { VaTiltCard } from "@vuagent/ui";
</script>

<template>
  <VaTiltCard :max-tilt="14" :perspective="800" glare :glare-opacity="0.22" zoom>
    <div style="padding:24px;border-radius:16px;">Card content goes in the default slot</div>
  </VaTiltCard>
</template>
```

---

## 6. VaVoiceOrb / VaAgentTeam / VaModelWheel — Illustration trio

Three pure CSS / SVG illustrations: `VaVoiceOrb` is a voice orb that renders the idle / listening / speaking states with ripples and sound bars; `VaAgentTeam` arranges an agent roster into a ring of floating badges; `VaModelWheel` slowly spins model badges around a center. All are purely decorative and degrade to static under reduced-motion.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Voice orb state switching · current: {{ orbStateLabel }} (click the buttons)</div>
  <div style="display:flex;gap:8px;margin-bottom:24px;">
    <button
      v-for="s in orbStates"
      :key="s.key"
      type="button"
      :style="chipStyle(orbState === s.key)"
      @click="orbState = s.key"
    >{{ s.label }}</button>
  </div>
  <div style="display:flex;flex-wrap:wrap;gap:32px;align-items:center;justify-content:space-around;">
    <VaVoiceOrb :state="orbState" :size="112" />
    <VaAgentTeam :agents="teamAgents" :size="180" floating />
    <VaModelWheel :models="wheelModels" :size="200" spinning center-label="Multi-model routing" />
  </div>
</div>

### Code example

```vue
<script setup lang="ts">
import { ref } from "vue";
import { VaVoiceOrb, VaAgentTeam, VaModelWheel } from "@vuagent/ui";

const orbState = ref<"idle" | "listening" | "speaking">("listening");

const teamAgents = ref([
  { id: "planner", name: "Planner" },
  { id: "coder", name: "Coder" },
  { id: "tester", name: "Tester" },
]);

const wheelModels = ref([
  { id: "glm", name: "GLM" },
  { id: "deepseek", name: "DeepSeek" },
  { id: "qwen", name: "Qwen" },
]);
</script>

<template>
  <VaVoiceOrb :state="orbState" :size="112" />
  <VaAgentTeam :agents="teamAgents" :size="180" floating />
  <VaModelWheel :models="wheelModels" :size="200" spinning center-label="Multi-model routing" />
</template>
```

---

## 7. VaSpotlightCard — Spotlight card

The static sibling of VaTiltCard: an accent glowing border (`--va-glow-accent`) + stage-level deep shadow + a hover pointer spotlight (reusing `useSpotlight`). The glow is a static style, not an animation — under `reduced-motion` the glow and shadow stay and only the spotlight is disabled; touch devices (`hover: none`) don't get the spotlight either. Dark-stage integration: the host can swap the card face to the `--va-stage-raised` elevated surface.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Spotlight card (hover to light the spotlight) · current: glow {{ spotGlow ? "on" : "off" }} / spot {{ spotSpot ? "on" : "off" }} / elevation e{{ spotElevation }}</div>
  <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px;">
    <button type="button" :style="chipStyle(spotGlow)" @click="spotGlow = !spotGlow">Glow border</button>
    <button type="button" :style="chipStyle(spotSpot)" @click="spotSpot = !spotSpot">Pointer spot</button>
    <button
      v-for="n in spotElevations"
      :key="n"
      type="button"
      :style="chipStyle(spotElevation === n)"
      @click="spotElevation = n"
    >Elevation e{{ n }}</button>
  </div>
  <div style="display:flex;flex-wrap:wrap;gap:24px;">
    <VaSpotlightCard :glow="spotGlow" :spot="spotSpot" :elevation="spotElevation" style="width:320px;">
      <div style="padding:22px;">
        <div style="font-size:12px;font-weight:600;letter-spacing:1px;color:var(--va-accent);">AGENT · AUTONOMOUS</div>
        <div style="margin-top:10px;font-size:17px;font-weight:700;">Deep code inspection task</div>
        <p style="margin:8px 0 0;font-size:13px;line-height:1.7;color:var(--vp-c-text-2);">Default card face (--va-card) + accent glow border + deep stage shadow, with the spotlight sweeping along the pointer.</p>
      </div>
    </VaSpotlightCard>
    <div data-theme="dark" style="flex:1;min-width:300px;border-radius:16px;background:var(--va-stage);padding:20px;">
      <div style="font-size:12px;color:var(--va-muted);margin-bottom:12px;">Dark stage surface (data-theme="dark" subtree)</div>
      <VaSpotlightCard :glow="spotGlow" :spot="spotSpot" :elevation="spotElevation" style="--va-spot-card-bg: var(--va-stage-raised);width:100%;">
        <div style="padding:22px;">
          <div style="font-size:17px;font-weight:700;color:var(--va-ink);">Stage Raised elevated surface</div>
          <p style="margin:8px 0 0;font-size:13px;line-height:1.7;color:var(--va-muted);">The host hooks into the stage surface pair via --va-spot-card-bg; in dark mode the glow switches to a warm orange derivation.</p>
        </div>
      </VaSpotlightCard>
    </div>
  </div>
</div>

### Code example

```vue
<script setup lang="ts">
import { VaSpotlightCard } from "@vuagent/ui";
</script>

<template>
  <!-- Default: glow + spot + stage elevation e4 -->
  <VaSpotlightCard>
    <div style="padding:22px;">Card content goes in the default slot</div>
  </VaSpotlightCard>

  <!-- Dark-stage integration: swap the card face to the stage elevated surface (not enforced by the component; the host decides) -->
  <VaSpotlightCard style="--va-spot-card-bg: var(--va-stage-raised);">
    <div style="padding:22px;">…</div>
  </VaSpotlightCard>
</template>
```

---

## 8. VaScrimEdge — Edge gradient scrim

A direction-configurable gradient mask primitive: linear fade in one of `bottom / top / left / right`, layered over cards or media covers to keep text readable (the host container needs `position:relative`). The color defaults to the `--va-scrim` mask color and adapts to light/dark themes; thickness and gradient stops are adjustable. Pure CSS, no animation.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Text protection on media covers · current direction: {{ scrimDirs.find(d => d.key === scrimDirection)?.label }}</div>
  <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px;">
    <button
      v-for="d in scrimDirs"
      :key="d.key"
      type="button"
      :style="chipStyle(scrimDirection === d.key)"
      @click="scrimDirection = d.key"
    >{{ d.label }}</button>
  </div>
  <div style="position:relative;border-radius:12px;overflow:hidden;height:180px;background:linear-gradient(120deg, var(--va-grad-accent-from), var(--va-grad-accent-to));">
    <div style="position:absolute;top:16px;left:16px;font-size:13px;color:rgba(255,255,255,0.85);">Media cover / card backdrop</div>
    <div style="position:absolute;bottom:16px;left:16px;right:16px;">
      <div style="font-size:18px;font-weight:700;color:#fff;">An edge-fading mask primitive</div>
      <p style="margin:6px 0 0;font-size:13px;color:rgba(255,255,255,0.85);">The scrim only covers the attached edge (currently 72px), so text layered above it always stays readable.</p>
    </div>
    <VaScrimEdge :direction="scrimDirection" :height="96" />
  </div>
</div>

### Code example

```vue
<script setup lang="ts">
import { VaScrimEdge } from "@vuagent/ui";
</script>

<template>
  <!-- The parent container needs position:relative (the component is an absolutely positioned overlay) -->
  <div style="position:relative;">
    <img src="cover.jpg" alt="" />
    <div style="position:absolute;bottom:16px;left:16px;color:#fff;">Title text</div>
    <VaScrimEdge direction="bottom" :height="96" />
    <!-- Custom color and gradient stops: <VaScrimEdge direction="top" scrim-color="#000" :height="64" :stops="[20, 100]" /> -->
  </div>
</template>
```

---

## 9. VaGradientBorder — Gradient border

A gradient border primitive: `static` is a two-tone gradient border (the padding-box/border-box double-background technique); the `running` state is a slowly rotating conic halo — the Agent Ops "running" semantic, with the period defaulting to `--va-dur-loop`. The slot carries the content while the component only paints the border layer; under `reduced-motion` the halo freezes into a static gradient.

### Live preview

<div class="demo-preview vp-raw">
  <div class="demo-title">Gradient border · current: {{ borderVariants.find(v => v.key === borderVariant)?.label }}</div>
  <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px;">
    <button
      v-for="v in borderVariants"
      :key="v.key"
      type="button"
      :style="chipStyle(borderVariant === v.key)"
      @click="borderVariant = v.key"
    >{{ v.label }}</button>
  </div>
  <div style="display:flex;flex-wrap:wrap;gap:24px;align-items:stretch;">
    <VaGradientBorder :variant="borderVariant" :width="1.5" style="flex:1;min-width:280px;">
      <div style="padding:18px;">
        <div style="font-size:12px;font-weight:600;letter-spacing:1px;color:var(--va-accent);">PIPELINE-42</div>
        <div style="margin-top:8px;font-size:15px;font-weight:700;">Release pipeline · full regression</div>
        <p style="margin:6px 0 0;font-size:13px;line-height:1.7;color:var(--vp-c-text-2);">{{ borderVariant === "running" ? "Slowly rotating halo = the Agent is executing (period follows --va-dur-loop)" : "Static two-tone border = idle/done state (accent → info gradient)" }}</p>
      </div>
    </VaGradientBorder>
    <VaGradientBorder variant="static" :width="1.5" from="var(--va-grad-info-from)" to="var(--va-grad-info-to)" style="flex:1;min-width:280px;">
      <div style="padding:18px;">
        <div style="font-size:12px;font-weight:600;letter-spacing:1px;color:var(--va-info);">Cool-toned variant</div>
        <div style="margin-top:8px;font-size:15px;font-weight:700;">Data channel · info → success</div>
        <p style="margin:6px 0 0;font-size:13px;line-height:1.7;color:var(--vp-c-text-2);">from / to draw from the --va-grad-info family endpoints, for secondary emphasis scenarios.</p>
      </div>
    </VaGradientBorder>
  </div>
</div>

### Code example

```vue
<script setup lang="ts">
import { VaGradientBorder } from "@vuagent/ui";
</script>

<template>
  <!-- Static two-tone border -->
  <VaGradientBorder variant="static" :width="1.5">
    <div style="padding:18px;">Content goes in the default slot; the component only paints the border layer</div>
  </VaGradientBorder>

  <!-- Agent Ops "running": a slowly rotating conic halo, frozen automatically under reduced-motion -->
  <VaGradientBorder variant="running" :speed="2200">
    <div style="padding:18px;">A running task card</div>
  </VaGradientBorder>
</template>
```

---
