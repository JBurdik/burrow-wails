<!-- The pixel critter running on a chat's working line (Settings → Plugins picks it). -->
<template>
  <span
    class="working-mascot"
    :class="{ reverse: mascot.reverse }"
    :style="{ backgroundImage: `url(${mascot.src})` }"
    aria-hidden="true"
  />
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useUIStore } from "@/stores/ui";
import { mascotById } from "@/lib/mascots";

const props = defineProps<{ id?: string }>();
const ui = useUIStore();
const mascot = computed(() => mascotById(props.id ?? ui.workingMascot));
</script>

<style scoped>
/* 8 frames of 40x20 in one 320x20 strip. */
.working-mascot { display: inline-block; width: 40px; height: 20px; flex-shrink: 0; background: 0 0 / 320px 20px no-repeat; image-rendering: pixelated; animation: working-mascot-run .8s steps(8) infinite; }
.working-mascot.reverse { animation-direction: reverse; }
@keyframes working-mascot-run { to { background-position: -320px 0; } }
@media (prefers-reduced-motion: reduce) { .working-mascot { animation: none; } }
</style>
