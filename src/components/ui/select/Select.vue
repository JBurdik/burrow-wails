<script setup lang="ts">
import { ChevronDown } from "lucide-vue-next";
import { SelectContent, SelectIcon, SelectItem, SelectItemText, SelectPortal, SelectRoot, SelectTrigger, SelectValue, SelectViewport } from "reka-ui";
import { computed } from "vue";
import { cn } from "@/lib/utils";

const props = defineProps<{ options: { value: string; label: string }[]; placeholder?: string; class?: string; ariaLabel?: string; title?: string; triggerStyle?: Record<string, string> }>();
const model = defineModel<string | undefined>();

// reka-ui's SelectItem throws on value "" (it means "no selection" there), and
// in dev Vue rethrows it — the mount aborted before the parent's handlers were
// attached (Project Config couldn't be closed). An "" option ("Default …") goes
// through a sentinel; a "" model without such an option still shows the placeholder.
const EMPTY = "__burrow_empty__";
const hasEmpty = computed(() => props.options.some((o) => o.value === ""));
const inner = computed({
  get: () => (model.value === "" && hasEmpty.value ? EMPTY : model.value),
  set: (v) => (model.value = v === EMPTY ? "" : v),
});
</script>

<template>
  <SelectRoot v-model="inner">
    <SelectTrigger
      :aria-label="ariaLabel"
      :title="title"
      :style="triggerStyle"
      :class="
        cn(
          'flex h-8 items-center justify-between gap-2 rounded-md border border-border bg-panel px-2.5 text-sm text-foreground focus:outline-none focus-visible:ring-1 focus-visible:ring-accent',
          $props.class,
        )
      "
    >
      <SelectValue :placeholder="placeholder" />
      <SelectIcon><ChevronDown class="h-3.5 w-3.5 text-muted-foreground" /></SelectIcon>
    </SelectTrigger>
    <SelectPortal>
      <SelectContent
        class="z-[1100] overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-md"
        position="popper"
        :side-offset="4"
      >
        <SelectViewport class="p-1">
          <SelectItem
            v-for="opt in options"
            :key="opt.value"
            :value="opt.value === '' ? EMPTY : opt.value"
            class="relative flex cursor-pointer select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-hover"
          >
            <SelectItemText>{{ opt.label }}</SelectItemText>
          </SelectItem>
        </SelectViewport>
      </SelectContent>
    </SelectPortal>
  </SelectRoot>
</template>
