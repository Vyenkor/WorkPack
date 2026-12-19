<script setup lang="ts">
import { outputStageLabels, outputStages, type OutputStage } from '../../../shared/model'

defineProps<{ busy: boolean; legend: string }>()
const stages = defineModel<OutputStage[]>({ required: true })
</script>

<template>
  <fieldset class="stage-options full-width" :disabled="busy">
    <legend>{{ legend }}</legend>
    <label v-for="stage in outputStages" :key="stage">
      <input v-model="stages" type="checkbox" :value="stage">{{ outputStageLabels[stage] }}
    </label>
  </fieldset>
</template>

<style scoped>
.stage-options { margin: 0; padding: 0; border: 0; min-width: 0; display: flex; flex-wrap: wrap; gap: var(--spacing-md); }
.stage-options legend { padding: 0; font-size: var(--font-label); color: var(--color-ink-secondary); }
.stage-options label { display: flex; align-items: center; gap: var(--spacing-xs); min-height: 34px; cursor: pointer; }
.stage-options input { margin: 0; }
</style>
