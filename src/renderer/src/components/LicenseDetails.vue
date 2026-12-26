<script setup lang="ts">
import { LICENSE_INFO } from '../license'
import polyformLogo from '../assets/polyform-logo.png'
import UiIcon from './UiIcon.vue'

defineProps<{ busy: boolean }>()
defineEmits<{ open: [] }>()
</script>

<template>
  <section class="news-section" aria-label="许可概览">
    <div class="news-card">
      <div class="license-overview-top">
        <div class="license-overview-brand">
          <img class="license-brand-logo" :src="polyformLogo" width="1792" height="408" alt="PolyForm">
          <button type="button" class="button primary small" :disabled="busy" @click="$emit('open')"><UiIcon name="external" /><span>查看协议</span></button>
        </div>
        <div class="news-link-meta">
          <strong>WorkPack 采用 {{ LICENSE_INFO.name }} 许可协议</strong>
          <span>{{ LICENSE_INFO.url }}</span>
        </div>
      </div>
      <div class="license-notice-row">
        <p class="license-notice-code">{{ LICENSE_INFO.notice.requiredNotice }}</p>
        <p v-if="LICENSE_INFO.notice.commercialNote" class="license-notice-note">{{ LICENSE_INFO.notice.commercialNote }}</p>
        <p class="license-notice-note">{{ LICENSE_INFO.commercialNoteZh }}</p>
      </div>
    </div>
  </section>
  <div class="news-card license-document">
    <article v-for="(doc, docIndex) in [LICENSE_INFO.en, LICENSE_INFO.zh]" :key="docIndex" class="license-block">
      <div class="license-block-head">
        <h3>{{ doc.title }}</h3>
        <p v-if="doc.url" class="license-url">{{ doc.url }}</p>
      </div>
      <section v-for="(section, secIndex) in doc.sections" :key="secIndex" class="license-clause">
        <h4>{{ section.heading }}</h4>
        <template v-for="(block, blockIndex) in section.blocks" :key="blockIndex">
          <blockquote v-if="block.kind === 'quote'" class="license-quote">
            <template v-for="(run, runIndex) in block.runs" :key="runIndex">
              <strong v-if="run.kind === 'strongEm'"><em>{{ run.text }}</em></strong>
              <strong v-else-if="run.kind === 'strong'">{{ run.text }}</strong>
              <code v-else-if="run.kind === 'code'">{{ run.text }}</code>
              <template v-else>{{ run.text }}</template>
            </template>
          </blockquote>
          <p v-else>
            <template v-for="(run, runIndex) in block.runs" :key="runIndex">
              <strong v-if="run.kind === 'strongEm'"><em>{{ run.text }}</em></strong>
              <strong v-else-if="run.kind === 'strong'">{{ run.text }}</strong>
              <code v-else-if="run.kind === 'code'">{{ run.text }}</code>
              <template v-else>{{ run.text }}</template>
            </template>
          </p>
        </template>
      </section>
    </article>
  </div>
</template>
