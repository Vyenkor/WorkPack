<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, shallowRef } from 'vue'

const dialog = ref<HTMLDialogElement | null>(null)
const request = shallowRef<{ action: string; message: string; resolve: (accepted: boolean) => void } | null>(null)

// Keep keyboard input in this WebContents across confirmations on Windows.
function ask(action: string, message: string): Promise<boolean> {
  if (request.value) return Promise.resolve(false)
  return new Promise(resolve => {
    request.value = { action, message, resolve }
    void nextTick(() => {
      if (request.value && dialog.value?.isConnected) dialog.value.showModal()
      else finish(false)
    })
  })
}
function finish(accepted: boolean) {
  const pending = request.value
  if (!pending) return
  dialog.value?.close()
  request.value = null
  pending.resolve(accepted)
}
onBeforeUnmount(() => finish(false))
defineExpose({ ask })
</script>

<template>
  <dialog v-if="request" ref="dialog" class="modal-card action-confirmation" role="alertdialog" aria-labelledby="confirm-title"
    aria-describedby="confirm-message" @keydown.stop @cancel.prevent="finish(false)">
    <h2 id="confirm-title">{{ request.action }}</h2>
    <p id="confirm-message">{{ request.message }}</p>
    <div class="modal-actions">
      <button type="button" class="button secondary" autofocus @click="finish(false)"><span>取消</span></button>
      <button type="button" class="button primary" :class="{ destructive: /^(删除|放弃)/.test(request.action) }"
        @click="finish(true)"><span>{{ request.action }}</span></button>
    </div>
  </dialog>
</template>

<style scoped>
dialog.action-confirmation { width: 440px; color: var(--color-ink); }
dialog.action-confirmation::backdrop { background: var(--color-overlay); top: var(--topbar-height); }
dialog[open] { animation: wp-fade-in var(--motion-duration-fast-2) var(--motion-ease-enter); }
p { margin: var(--spacing-md) 0; color: var(--color-ink-secondary); white-space: pre-line; overflow-wrap: anywhere; }
.button.primary.destructive { background: var(--color-danger); border-color: var(--color-danger); }
.button.primary.destructive:hover:not(:disabled) { filter: brightness(.92); }
</style>
