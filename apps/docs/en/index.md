---
layout: home
title: Vuagent — Agent Ops toolkit for the Vue ecosystem
description: Execution plans, dangerous-operation approvals, tool-call chains, context water level, background task inbox — turning agent state buried in text streams into interfaces users can see and control.
---

<script setup>
import { VaLocaleProvider, enUS } from "@vuagent/ui";
import LandingHero from "../.vitepress/theme/components/landing/LandingHero.vue";
import LandingArchitecture from "../.vitepress/theme/components/landing/LandingArchitecture.vue";
import LandingDemo from "../.vitepress/theme/components/landing/LandingDemo.vue";
import LandingHitl from "../.vitepress/theme/components/landing/LandingHitl.vue";
import LandingMatrix from "../.vitepress/theme/components/landing/LandingMatrix.vue";
import LandingSteps from "../.vitepress/theme/components/landing/LandingSteps.vue";
import LandingTrust from "../.vitepress/theme/components/landing/LandingTrust.vue";
</script>

<!-- Embedded VaXxx demo components (approval card / form) default to the ui zh catalog; mount an enUS provider so they follow English -->
<VaLocaleProvider :messages="enUS">
<div class="vp-raw landing-page">
<LandingHero />
<LandingArchitecture />
<LandingDemo />
<LandingHitl />
<LandingSteps />
<LandingMatrix />
<LandingTrust />
</div>
</VaLocaleProvider>
