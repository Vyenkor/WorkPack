<script setup lang="ts">
import { computed } from 'vue'
import { highlightSearchText } from '../search-highlight'

const props = defineProps<{ text: string; terms: string[] }>()
const parts = computed(() => highlightSearchText(props.text, props.terms))
</script>

<template>
  <template v-for="(part, i) in parts" :key="i"><mark v-if="part.matched">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template>
</template>

<style scoped>
mark { background: transparent; color: var(--color-primary); }
</style>
